import express from 'express'
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { PrismaClient } from '@prisma/client'
import { hashPassword, verifyPassword } from './auth.js'
import { sendWelcomeEmail } from './mail.js'

const db = new PrismaClient()
const app = express()
const secret = process.env.SESSION_SECRET || randomBytes(32)
const sessionMs = 8 * 60 * 60 * 1000
const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: process.env.COOKIE_SECURE === 'true', path: '/' }
const dayMs = 86_400_000
const localOffset = 5 * 60 * 60 * 1000
const loanDays = 14
const finePerDay = 100
const active = ['RESERVED', 'ISSUED']
const related = { copy: { include: { book: true, branch: true } }, user: { select: { name: true, cardNumber: true } } }
const dummyHash = hashPassword(randomBytes(32).toString('hex'))

app.disable('x-powered-by')
app.use(express.json({ limit: '8kb' }))
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})

function sign(value) {
  return createHmac('sha256', secret).update(value).digest('hex')
}

function dayNumber(date) {
  return Math.floor((date.getTime() + localOffset) / dayMs)
}

function lateDays(dueAt, now) {
  return dueAt ? Math.max(0, dayNumber(now) - dayNumber(dueAt)) : 0
}

function summarize(loan, now = new Date()) {
  const days = lateDays(loan.dueAt, loan.returnedAt || now)
  return { ...loan, lateDays: days, fine: loan.status === 'ISSUED' ? days * finePerDay : loan.fine }
}

function publicUser({ id, name, role, cardNumber }) {
  return { id, name, role, cardNumber }
}

function fail(status, message) {
  throw Object.assign(new Error(message), { status })
}

function field(value, max = 100) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function route(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res)).catch(next)
}

async function requireUser(req, role) {
  const token = req.headers.cookie?.match(/(?:^|;\s*)library_session=([^;]+)/)?.[1]
  const [id, expires, signature] = token?.split('.') || []
  if (!id || !/^\d+$/.test(expires) || Number(expires) <= Date.now() || !/^[a-f0-9]{64}$/.test(signature)) {
    fail(401, 'Жүйеге кіріңіз.')
  }
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(sign(id + '.' + expires)))) {
    fail(401, 'Жүйеге кіріңіз.')
  }
  const user = await db.user.findUnique({ where: { id } })
  if (!user) fail(401, 'Жүйеге кіріңіз.')
  if (role && user.role !== role) fail(403, 'Бұл әрекетке рұқсатыңыз жоқ.')
  return user
}

app.post('/api/register', route(async (req, res) => {
  const name = field(req.body?.name)
  const email = field(req.body?.email, 254).toLowerCase()
  const password = req.body?.password
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof password !== 'string' || password.length < 8 || password.length > 200) {
    fail(400, 'Аты-жөніңізді, жарамды пошта мен 8–200 таңбалы құпиясөзді енгізіңіз.')
  }
  const account = await db.user.create({
    data: {
      name, email, role: 'READER', passwordHash: hashPassword(password),
      cardNumber: 'KZ-' + randomBytes(5).toString('hex').toUpperCase()
    }
  }).catch(error => {
    if (error.code === 'P2002' && error.meta?.target?.includes('email')) fail(409, 'Бұл пошта тіркелген.')
    throw error
  })
  const emailStatus = await sendWelcomeEmail(account)
  createSession(res, account, 201, { emailStatus })
}))

function createSession(res, user, status = 200, extra = {}) {
  const value = user.id + '.' + (Date.now() + sessionMs)
  res.cookie('library_session', value + '.' + sign(value), { ...cookieOptions, maxAge: sessionMs })
    .status(status).json({ ...publicUser(user), ...extra })
}

app.post('/api/login', route(async (req, res) => {
  const email = field(req.body?.email, 254).toLowerCase()
  const password = req.body?.password
  if (!email || typeof password !== 'string' || password.length > 200) fail(400, 'Пошта мен құпиясөзді енгізіңіз.')
  const user = await db.user.findUnique({ where: { email } })
  if (!verifyPassword(password, user?.passwordHash || dummyHash) || !user) fail(401, 'Пошта немесе құпиясөз қате.')
  createSession(res, user)
}))

app.post('/api/logout', (_req, res) => res.clearCookie('library_session', cookieOptions).sendStatus(204))
app.get('/api/me', route(async (req, res) => res.json(publicUser(await requireUser(req)))))

app.get('/api/catalog', route(async (req, res) => {
  const query = field(req.query.q)
  const branchId = field(req.query.branch)
  const search = query ? {
    OR: ['title', 'author', 'isbn'].map(key => ({ [key]: { contains: query, mode: 'insensitive' } }))
  } : {}
  const [branches, books] = await Promise.all([
    db.branch.findMany({ orderBy: { name: 'asc' } }),
    db.book.findMany({
      where: { ...search, ...(branchId && { copies: { some: { branchId } } }) },
      include: { copies: {
        where: branchId ? { branchId } : {},
        select: { branchId: true, loans: { where: { status: { in: active } }, select: { id: true } } }
      } },
      orderBy: { title: 'asc' }
    })
  ])
  res.json({ branches, books: books.map(({ copies, ...book }) => ({
    ...book,
    branches: branches.flatMap(branch => {
      const stock = copies.filter(copy => copy.branchId === branch.id)
      return stock.length ? [{ ...branch, total: stock.length, available: stock.filter(copy => !copy.loans.length).length }] : []
    })
  })) })
}))

app.post('/api/inventory/:type', route(async (req, res) => {
  await requireUser(req, 'LIBRARIAN')
  const { type } = req.params
  const value = key => field(req.body?.[key], 180)
  let record
  try {
    if (type === 'branches') {
      const name = value('name')
      const address = value('address')
      if (!name || !address) fail(400, 'Филиал атауы мен мекенжайын енгізіңіз.')
      record = await db.branch.create({ data: { name, address } })
    } else if (type === 'books') {
      const data = { title: value('title'), author: value('author'), category: value('category'), isbn: value('isbn') }
      if (Object.values(data).some(item => !item)) fail(400, 'Кітаптың барлық өрісін толтырыңыз.')
      record = await db.book.create({ data })
    } else if (type === 'copies') {
      const data = { bookId: value('bookId'), branchId: value('branchId'), inventory: value('inventory').toUpperCase() }
      if (Object.values(data).some(item => !item)) fail(400, 'Кітапты, филиалды және дана нөмірін көрсетіңіз.')
      record = await db.bookCopy.create({ data })
    } else {
      fail(404, 'Бөлім табылмады.')
    }
  } catch (error) {
    if (error.code === 'P2002') fail(409, 'Бұл ISBN немесе инвентарлық нөмір бұрын тіркелген.')
    if (error.code === 'P2003') fail(400, 'Таңдалған кітап немесе филиал табылмады.')
    throw error
  }
  res.status(201).json(record)
}))

app.get('/api/readers', route(async (req, res) => {
  await requireUser(req, 'LIBRARIAN')
  const query = field(req.query.q)
  const readers = await db.user.findMany({
    where: {
      role: 'READER',
      ...(query && {
        OR: ['name', 'email', 'cardNumber'].map(key => ({
          [key]: { contains: query, mode: 'insensitive' }
        }))
      })
    },
    select: { id: true, name: true, email: true, cardNumber: true, _count: { select: { loans: true } } },
    orderBy: [{ name: 'asc' }, { id: 'asc' }]
  })
  res.json(readers)
}))

app.get('/api/loans', route(async (req, res) => {
  const user = await requireUser(req)
  const cardNumber = field(req.query.card).toUpperCase()
  const where = user.role === 'READER' ? { userId: user.id } : cardNumber ? { user: { cardNumber } } : {}
  const loans = await db.loan.findMany({ where, include: related, orderBy: { reservedAt: 'desc' } })
  const now = new Date()
  res.json(loans.map(loan => summarize(loan, now)))
}))

app.post('/api/loans', route(async (req, res) => {
  const user = await requireUser(req, 'READER')
  const bookId = field(req.body?.bookId)
  const branchId = field(req.body?.branchId)
  if (!bookId || !branchId) fail(400, 'Кітап пен филиалды таңдаңыз.')
  const reservation = await db.$transaction(async tx => {
    const copy = await tx.bookCopy.findFirst({
      where: { bookId, branchId, loans: { none: { status: { in: active } } } },
      orderBy: { inventory: 'asc' }
    })
    if (!copy) fail(409, 'Бұл филиалда бос дана жоқ.')
    return tx.loan.create({ data: { copyId: copy.id, userId: user.id } })
  })
  res.status(201).json(reservation)
}))

app.post('/api/loans/:id/:action', route(async (req, res) => {
  const { id, action } = req.params
  if (!['issue', 'return', 'cancel'].includes(action)) fail(404, 'Әрекет табылмады.')
  const user = await requireUser(req, action === 'cancel' ? 'READER' : 'LIBRARIAN')
  const now = new Date()
  const loan = await db.$transaction(async tx => {
    const current = await tx.loan.findUnique({ where: { id }, include: related })
    if (!current || (action === 'cancel' && current.userId !== user.id)) fail(404, 'Жазба табылмады.')
    const expected = action === 'return' ? 'ISSUED' : 'RESERVED'
    if (current.status !== expected) fail(409, 'Бұл жазбаның күйі өзгерген.')
    let data
    if (action === 'issue') {
      const cardNumber = field(req.body?.cardNumber).toUpperCase()
      if (!cardNumber || cardNumber !== current.user.cardNumber) fail(400, 'Оқырман билетінің нөмірі броньмен сәйкес келмейді.')
      // Keep the book due through the end of the fourteenth local calendar day.
      const dueAt = new Date((dayNumber(now) + loanDays + 1) * dayMs - localOffset - 1)
      data = { status: 'ISSUED', issuedAt: now, dueAt }
    } else if (action === 'return') {
      data = { status: 'RETURNED', returnedAt: now, fine: lateDays(current.dueAt, now) * finePerDay }
    } else {
      data = { status: 'CANCELLED' }
    }
    const updated = await tx.loan.updateMany({ where: { id, status: expected }, data })
    if (updated.count !== 1) fail(409, 'Бұл жазба басқа сұраумен өзгертілді.')
    return { ...current, ...data }
  })
  res.json(summarize(loan, now))
}))

app.use('/api', (_req, res) => res.status(404).json({ message: 'Сұрау жолы табылмады.' }))
app.use(express.static(fileURLToPath(new URL('./dist', import.meta.url))))
app.use((error, _req, res, _next) => {
  if (error.code === 'P2002') return res.status(409).json({ message: 'Дана жаңа ғана брондалды. Басқа дананы таңдаңыз немесе қайта көріңіз.' })
  if (error.status >= 400 && error.status < 500) {
    return res.status(error.status).json({ message: error.type ? 'Сұрау деректері жарамсыз.' : error.message })
  }
  console.error(error)
  res.status(500).json({ message: 'Сервер қатесі. Қайталап көріңіз.' })
})

const port = process.env.PORT || 3000
app.listen(port, '0.0.0.0', () => console.log('Қала кітапханасы · ' + port))
