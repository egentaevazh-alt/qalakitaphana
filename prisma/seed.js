import { PrismaClient } from '@prisma/client'
import { hashPassword } from '../auth.js'

const db = new PrismaClient()
const books = [
  ['Абай жолы', 'Мұхтар Әуезов', 'Роман', '9786010000001'],
  ['Қара сөздер', 'Абай Құнанбайұлы', 'Философия', '9786010000002'],
  ['Көшпенділер', 'Ілияс Есенберлин', 'Тарихи роман', '9786010000003'],
  ['Ұшқан ұя', 'Бауыржан Момышұлы', 'Повесть', '9786010000004'],
  ['Ақбілек', 'Жүсіпбек Аймауытов', 'Роман', '9786010000005'],
  ['Менің атым Қожа', 'Бердібек Соқпақбаев', 'Балалар әдебиеті', '9786010000006']
]
const branches = [
  ['central', 'Орталық филиал', 'Абай даңғылы, 12'],
  ['esil', 'Есіл филиалы', 'Қабанбай батыр даңғылы, 20'],
  ['saryarka', 'Сарыарқа филиалы', 'Бейбітшілік көшесі, 35']
]

try {
  for (const [email, name, role, cardNumber, password] of [
    ['reader@qala.kz', 'Айдана Әли', 'READER', 'KZ-1001', process.env.READER_PASSWORD || 'Reader2026!'],
    ['staff@qala.kz', 'Дана Нұрлан', 'LIBRARIAN', null, process.env.STAFF_PASSWORD || 'Staff2026!']
  ]) {
    await db.user.upsert({ where: { email }, update: {}, create: {
      email, name, role, cardNumber, passwordHash: hashPassword(password)
    } })
  }

  for (const [id, name, address] of branches) {
    await db.branch.upsert({ where: { id }, update: {}, create: { id, name, address } })
  }

  for (const [index, [title, author, category, isbn]] of books.entries()) {
    const book = await db.book.upsert({ where: { isbn }, update: {}, create: { title, author, category, isbn } })
    for (const [copyIndex, branchId] of [branches[index % 3][0], branches[(index + 1) % 3][0]].entries()) {
      const inventory = 'BK-' + (index + 1) + '0' + (copyIndex + 1)
      await db.bookCopy.upsert({ where: { inventory }, update: {}, create: { inventory, bookId: book.id, branchId } })
    }
  }
} finally {
  await db.$disconnect()
}
