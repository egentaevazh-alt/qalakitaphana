import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'

const statusLabel = { RESERVED: 'Брондалды', ISSUED: 'Берілді', RETURNED: 'Қайтарылды', CANCELLED: 'Күші жойылды' }
const coverColors = {
  'Абай жолы': 'forest', 'Қара сөздер': 'wine', 'Көшпенділер': 'ochre',
  'Ұшқан ұя': 'blue', 'Ақбілек': 'rose', 'Менің атым Қожа': 'olive'
}
const dateFormat = new Intl.DateTimeFormat('kk-KZ', { dateStyle: 'medium', timeZone: 'Asia/Almaty' })

async function api(path, body, signal) {
  const options = body === undefined ? { signal } : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal
  }
  const response = await fetch('/api' + path, options)
  if (response.status === 204) return null
  const data = await response.json()
  if (!response.ok) throw Object.assign(new Error(data.message), { status: response.status })
  return data
}

function Inventory({ catalog, busy, onSave }) {
  const groups = [
    { type: 'books', title: 'Кітап қосу', fields: [
      ['title', 'Кітап атауы'], ['author', 'Авторы'], ['category', 'Санаты'], ['isbn', 'ISBN']
    ] },
    { type: 'branches', title: 'Филиал қосу', fields: [['name', 'Атауы'], ['address', 'Мекенжайы']] },
    { type: 'copies', title: 'Дана тіркеу', fields: [['inventory', 'Инвентарлық нөмірі']] }
  ]

  return <section>
    <h1>Кітапхана қоры</h1>
    <div className="inventory-grid">
      {groups.map(({ type, title, fields }) => <form key={type} className="panel inventory-form" onSubmit={event => {
        event.preventDefault()
        onSave(type, event.currentTarget)
      }}>
        <h2>{title}</h2>
        {type === 'copies' && <>
          <label>Кітап<select name="bookId" required defaultValue="">
            <option value="" disabled>Кітапты таңдаңыз</option>
            {catalog.books.map(book => <option key={book.id} value={book.id}>{book.title} · {book.isbn}</option>)}
          </select></label>
          <label>Филиал<select name="branchId" required defaultValue="">
            <option value="" disabled>Филиалды таңдаңыз</option>
            {catalog.branches.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select></label>
        </>}
        {fields.map(([name, label]) => <label key={name}>{label}<input name={name} maxLength={180} required /></label>)}
        <button className="primary" disabled={busy}>Сақтау</button>
      </form>)}
    </div>
  </section>
}

function App() {
  const [user, setUser] = useState(null)
  const [page, setPage] = useState('catalog')
  const [query, setQuery] = useState('')
  const [branch, setBranch] = useState('')
  const [catalog, setCatalog] = useState({ books: [], branches: [] })
  const [loans, setLoans] = useState([])
  const [readers, setReaders] = useState([])
  const [readerQuery, setReaderQuery] = useState('')
  const [inventory, setInventory] = useState({ books: [], branches: [] })
  const [loanFilter, setLoanFilter] = useState('ALL')
  const [cardInput, setCardInput] = useState('')
  const [card, setCard] = useState('')
  const [version, setVersion] = useState(0)
  const [notice, setNotice] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [selection, setSelection] = useState(null)
  const dialog = useRef(null)

  useEffect(() => {
    if (selection) dialog.current?.showModal()
  }, [selection])

  useEffect(() => {
    const controller = new AbortController()
    api('/me', undefined, controller.signal).then(setUser).catch(error => {
      if (error.name !== 'AbortError' && error.status !== 401) setNotice({ error: true, text: error.message })
    })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (['login', 'register'].includes(page) || (['loans', 'readers', 'inventory'].includes(page) && !user)) return
    const controller = new AbortController()
    setLoading(true)
    setLoadError('')
    const timeout = setTimeout(async () => {
      try {
        if (page === 'catalog') {
          setCatalog(await api('/catalog?' + new URLSearchParams({ q: query, branch }), undefined, controller.signal))
        } else if (page === 'readers') {
          setReaders(await api('/readers?' + new URLSearchParams({ q: readerQuery }), undefined, controller.signal))
        } else if (page === 'inventory') {
          setInventory(await api('/catalog', undefined, controller.signal))
        } else {
          setLoans(await api('/loans?' + new URLSearchParams({ card }), undefined, controller.signal))
        }
      } catch (error) {
        if (error.name !== 'AbortError') setLoadError(error.message)
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }, ['catalog', 'readers'].includes(page) ? 140 : 0)
    return () => {
      clearTimeout(timeout)
      controller.abort()
    }
  }, [page, query, branch, card, user, version, readerQuery])

  function navigate(next) {
    setNotice(null)
    setSelection(null)
    setPage(next)
  }

  async function perform(action) {
    setBusy(true)
    setNotice(null)
    try {
      const message = await action()
      setVersion(value => value + 1)
      if (message) setNotice({ text: message })
    } catch (error) {
      if (error.status === 401 && !['login', 'register'].includes(page)) {
        setUser(null)
        navigate('login')
      }
      if (error.status === 409) setVersion(value => value + 1)
      setNotice({ error: true, text: error.message })
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (page !== 'loans' || !user) return
    const timer = setInterval(() => setVersion(value => value + 1), 60_000)
    return () => clearInterval(timer)
  }, [page, user])

  function saveInventory(type, form) {
    const values = Object.fromEntries(new FormData(form))
    perform(async () => {
      await api('/inventory/' + type, values)
      form.reset()
      return 'Деректер сақталды.'
    })
  }

  function login(event) {
    event.preventDefault()
    const credentials = Object.fromEntries(new FormData(event.currentTarget))
    perform(async () => {
      const account = await api(page === 'register' ? '/register' : '/login', credentials)
      setUser(account)
      navigate(account.role === 'LIBRARIAN' ? 'loans' : 'catalog')
      if (page === 'register') {
        const messages = {
          ACCEPTED: 'Тіркелдіңіз. Пошта сервері құттықтау хатын қабылдады.',
          FAILED: 'Тіркелдіңіз. Құттықтау хатын жіберу сәтсіз болды.',
          DISABLED: 'Тіркелдіңіз. Бұл жүйеде пошта жіберу әлі бапталмаған.'
        }
        return messages[account.emailStatus]
      }
      return 'Жүйеге кірдіңіз.'
    })
  }

  function reserve() {
    perform(async () => {
      await api('/loans', { bookId: selection.book.id, branchId: selection.branch.id })
      setSelection(null)
      return 'Кітап брондалды. Алу үшін филиалда оқырман билетіңізді көрсетіңіз.'
    })
  }

  function updateLoan(loan, action) {
    const messages = { issue: 'Кітап оқырманға берілді.', return: 'Кітаптың қайтарылғаны тіркелді.', cancel: 'Бронь жойылды.' }
    perform(async () => {
      await api('/loans/' + loan.id + '/' + action, action === 'issue' ? { cardNumber: card } : {})
      return messages[action]
    })
  }

  const isStaff = user?.role === 'LIBRARIAN'
  const visibleLoans = loans.filter(loan =>
    loanFilter === 'ALL' || (loanFilter === 'LATE'
      ? loan.status === 'ISSUED' && loan.lateDays > 0
      : loan.status === loanFilter))
  const loansTitle = isStaff ? 'Кітап беру және қайтару' : 'Менің кітаптарым'

  return <>
    <header className="site-header">
      <div className="header-inner">
        <button className="brand" onClick={() => navigate('catalog')}>
          <span className="brand-mark" aria-hidden="true">Қ</span> Қала кітапханасы
        </button>
        <nav aria-label="Негізгі мәзір">
          <button className={page === 'catalog' ? 'current' : ''} onClick={() => navigate('catalog')}>Каталог</button>
          {user && <button className={page === 'loans' ? 'current' : ''} onClick={() => navigate('loans')}>
            {isStaff ? 'Кітапханашы бөлімі' : loansTitle}
          </button>}
          {isStaff && <button className={page === 'readers' ? 'current' : ''} onClick={() => navigate('readers')}>Оқырмандар</button>}
          {isStaff && <button className={page === 'inventory' ? 'current' : ''} onClick={() => navigate('inventory')}>Қорды басқару</button>}
        </nav>
        {user ? <button className="outline" disabled={busy} onClick={() => perform(async () => {
          await api('/logout', {})
          setUser(null)
          setLoans([])
          setReaders([])
          setReaderQuery('')
          setCard('')
          setLoanFilter('ALL')
          setCardInput('')
          navigate('catalog')
        })}>Шығу</button> : <button className="outline" onClick={() => navigate('login')}>Кіру</button>}
      </div>
    </header>

    <main>
      {page === 'catalog' && <section className="hero">
        <div className="hero-inner">
          <div>
            <h1>Қала кітапханасының<br />каталогы</h1>
            <p>Кітапты іздеңіз, қолжетімді филиалды таңдап, онлайн брондаңыз.</p>
          </div>
          <div className="shelf" aria-hidden="true"><i /><i /><i /><i /><i /></div>
        </div>
      </section>}

      <div className="container">
        {notice && <div className={'notice ' + (notice.error ? 'error' : '')} role={notice.error ? 'alert' : 'status'}>{notice.text}</div>}

        {['login', 'register'].includes(page) && <section className="login panel">
          <h1>{page === 'register' ? 'Оқырман болып тіркелу' : 'Жүйеге кіру'}</h1>
          <form key={page} onSubmit={login}>
            {page === 'register' && <label>Аты-жөніңіз<input name="name" autoComplete="name" maxLength={100} required /></label>}
            <label>Электрондық пошта<input name="email" type="email" autoComplete="username" required /></label>
            <label>Құпиясөз<input name="password" type="password" autoComplete={page === 'register' ? 'new-password' : 'current-password'}
              minLength={page === 'register' ? 8 : undefined} maxLength={200} required /></label>
            <button className="primary" disabled={busy}>{page === 'register' ? 'Тіркелу' : 'Кіру'}</button>
            <button className="outline" type="button" disabled={busy} onClick={() => navigate(page === 'register' ? 'login' : 'register')}>
              {page === 'register' ? 'Аккаунтым бар' : 'Жаңа оқырманды тіркеу'}
            </button>
          </form>
        </section>}

        {page === 'catalog' && <>
          <div className="filters">
            <label>Кітап іздеу<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Атауы, авторы немесе ISBN" /></label>
            <label>Филиал<select value={branch} onChange={event => setBranch(event.target.value)}>
              <option value="">Барлық филиалдар</option>
              {catalog.branches.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>
          </div>
          <div className="section-title"><h2>Кітаптар</h2>{!loading && !loadError && <span>{catalog.books.length} кітап</span>}</div>
          {loading ? <p role="status">Каталог жүктелуде…</p> : loadError ? <p role="alert">{loadError}</p> :
            !catalog.books.length ? <p className="panel">Іздеу бойынша кітап табылмады.</p> : <div className="books">
              {catalog.books.map(book => <article className="book panel" key={book.id}>
                <div className={'cover ' + (coverColors[book.title] || 'forest')} aria-hidden="true">
                  <span>{book.author}</span><strong>{book.title}</strong><span className="ornament">✦</span>
                </div>
                <div className="book-info">
                  <span className="tag">{book.category}</span>
                  <h3>{book.title}</h3>
                  <p className="author">{book.author}</p>
                  {!book.branches.length && <p className="muted">Филиалдарға дана әлі тіркелмеген.</p>}
                  <ul className="locations">
                    {book.branches.map(location => <li key={location.id}>
                      <div><strong>{location.name}</strong><small>{location.address}</small>
                        <small className={location.available ? 'available' : ''}>{location.available ? location.available + ' дана бос' : 'Бос дана жоқ'}</small>
                      </div>
                      {!isStaff && <button className="outline small" disabled={!location.available || busy}
                        aria-label={book.title + ' кітабын брондау · ' + location.name}
                        onClick={() => {
                          if (!user) {
                            navigate('login')
                            setNotice({ text: 'Кітапты брондау үшін оқырман ретінде кіріңіз.' })
                          } else {
                            setNotice(null)
                            setSelection({ book, branch: location })
                          }
                        }}>Брондау</button>}
                    </li>)}
                  </ul>
                </div>
              </article>)}
            </div>}
        </>}

        {page === 'readers' && isStaff && <section>
          <h1>Оқырмандар</h1>
          <label className="reader-search">Оқырман іздеу
            <input type="search" value={readerQuery} maxLength={100} onChange={event => setReaderQuery(event.target.value)}
              placeholder="Аты-жөні, поштасы немесе билет нөмірі" />
          </label>
          {loading ? <p role="status">Оқырмандар жүктелуде…</p> : loadError ? <p role="alert">{loadError}</p> :
            !readers.length ? <p className="panel">Оқырман табылмады.</p> : <div className="table-wrap panel">
              <table>
                <thead><tr><th>Аты-жөні</th><th>Электрондық пошта</th><th>Билет</th><th>Броньдар мен берілімдер</th></tr></thead>
                <tbody>{readers.map(reader => <tr key={reader.id}>
                  <td>{reader.name}</td><td>{reader.email}</td><td>{reader.cardNumber || '—'}</td>
                  <td>{reader.cardNumber ? <button className="outline small" onClick={() => {
                    setCard(reader.cardNumber)
                    setCardInput(reader.cardNumber)
                    setLoanFilter('ALL')
                    navigate('loans')
                  }}>Жазбалар ({reader._count.loans})</button> : reader._count.loans}</td>
                </tr>)}</tbody>
              </table>
            </div>}
        </section>}

        {page === 'inventory' && isStaff && (loadError
          ? <p role="alert">{loadError}</p>
          : <Inventory catalog={inventory} busy={busy || loading} onSave={saveInventory} />)}

        {page === 'loans' && user && <section className="loans">
          <h1>{loansTitle}</h1>
          {!isStaff && <p>Оқырман билеті <strong>{user.cardNumber}</strong></p>}
          <p className="muted">Қайтару мерзімі — 14 күн. Кешіккен әр күнге 100 ₸ есептеледі.</p>
          {isStaff && <form className="card-search panel" onSubmit={event => {
            event.preventDefault()
            setCard(cardInput.trim().toUpperCase())
            setVersion(value => value + 1)
            setNotice(null)
          }}>
            <label>Оқырман билетінің нөмірі<input value={cardInput} onChange={event => setCardInput(event.target.value)} placeholder="KZ-1001" /></label>
            <button className="primary">Іздеу</button>
            {card && <button type="button" className="outline" onClick={() => {
              setCard('')
              setCardInput('')
            }}>Барлық жазба</button>}
          </form>}
          <div className="loan-tools">
            <label>Жазба күйі<select value={loanFilter} onChange={event => setLoanFilter(event.target.value)}>
              <option value="ALL">Барлығы</option><option value="LATE">Кешіккендер</option>
              {Object.entries(statusLabel).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
            </select></label>
            <button className="outline" disabled={loading} onClick={() => setVersion(value => value + 1)}>Жаңарту</button>
          </div>
          {loading ? <p role="status">Жазбалар жүктелуде…</p> : loadError ? <p role="alert">{loadError}</p> :
            !visibleLoans.length ? <p className="panel">Жазба табылмады.</p> : <div className="table-wrap panel">
              <table>
                <thead><tr><th>Кітап</th>{isStaff && <th>Оқырман</th>}<th>Күйі</th><th>Қайтару мерзімі</th><th>Айыппұл</th><th>Әрекет</th></tr></thead>
                <tbody>{visibleLoans.map(loan => <tr key={loan.id}>
                  <td><strong>{loan.copy.book.title}</strong><small>{loan.copy.branch.name} · {loan.copy.inventory}</small></td>
                  {isStaff && <td>{loan.user.name}<small>{loan.user.cardNumber}</small></td>}
                  <td><span className={'pill ' + (loan.lateDays && loan.status === 'ISSUED' ? 'late' : '')}>
                    {loan.lateDays && loan.status === 'ISSUED' ? 'Кешікті' : statusLabel[loan.status]}
                  </span></td>
                  <td>{loan.dueAt ? dateFormat.format(new Date(loan.dueAt)) : '—'}</td>
                  <td>{loan.fine} ₸{loan.lateDays > 0 && <small>{loan.lateDays} күн</small>}</td>
                  <td>
                    {isStaff && loan.status === 'RESERVED' && <button className="primary small" disabled={busy || !card}
                      title={card ? undefined : 'Алдымен оқырман билеті бойынша іздеңіз'}
                      onClick={() => updateLoan(loan, 'issue')}>Беру</button>}
                    {isStaff && loan.status === 'ISSUED' && <button className="outline small" disabled={busy}
                      onClick={() => updateLoan(loan, 'return')}>Қайтару</button>}
                    {!isStaff && loan.status === 'RESERVED' && <button className="outline small" disabled={busy}
                      onClick={() => updateLoan(loan, 'cancel')}>Броньды жою</button>}
                  </td>
                </tr>)}</tbody>
              </table>
            </div>}
        </section>}
      </div>
    </main>

    {selection && <dialog ref={dialog} className="confirm" aria-labelledby="confirm-title" onCancel={event => {
      event.preventDefault()
      if (!busy) setSelection(null)
    }}>
      <h2 id="confirm-title">Брондауды растау</h2>
      <p><strong>{selection.book.title}</strong><br />{selection.branch.name} · {selection.branch.address}</p>
      <div className="dialog-actions">
        <button className="outline" disabled={busy} onClick={() => setSelection(null)}>Бас тарту</button>
        <button className="primary" disabled={busy} onClick={reserve}>Растау</button>
      </div>
      {notice?.error && <p className="error" role="alert">{notice.text}</p>}
    </dialog>}
  </>
}

createRoot(document.getElementById('root')).render(<App />)
