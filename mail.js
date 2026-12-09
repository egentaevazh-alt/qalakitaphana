import nodemailer from 'nodemailer'

const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM } = process.env
const port = Number(SMTP_PORT || 587)
const transport = SMTP_HOST && SMTP_USER && SMTP_PASS && MAIL_FROM && nodemailer.createTransport({
  host: SMTP_HOST,
  port,
  secure: port === 465,
  requireTLS: port !== 465,
  auth: { user: SMTP_USER, pass: SMTP_PASS },
  connectionTimeout: 8000,
  greetingTimeout: 8000,
  socketTimeout: 10000
})

export async function sendWelcomeEmail(account) {
  if (!transport) return 'DISABLED'

  try {
    const result = await transport.sendMail({
      from: MAIL_FROM,
      to: { name: account.name, address: account.email },
      subject: 'Қала кітапханасына қош келдіңіз!',
      text: [
        `Сәлеметсіз бе, ${account.name}!`,
        'Қала кітапханасында тіркелуіңіз сәтті аяқталды.',
        `Оқырман билетіңіздің нөмірі: ${account.cardNumber}`,
        'Брондалған кітапты алу үшін филиалда осы нөмірді көрсетіңіз.'
      ].join('\n\n')
    })
    return result.accepted.length ? 'ACCEPTED' : 'FAILED'
  } catch (error) {
    console.error('Welcome email delivery failed:', error.code || error.name)
    return 'FAILED'
  }
}
