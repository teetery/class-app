// Sends the sign-in email. Configure SMTP with environment variables:
//   SMTP_HOST, SMTP_PORT (465 or 587), SMTP_USER, SMTP_PASS,
//   MAIL_FROM (e.g. no-reply@pittaccounting.com), MAIL_FROM_NAME

let override = null

/** Tests replace the mailer so no real email is sent. */
export function setMailer(fn) {
  override = fn
}

export async function sendLoginCodeEmail(to, code) {
  const message = {
    to,
    subject: 'Your Pitt Accounting sign-in code',
    text:
      `Your sign-in code is ${code}\n\n` +
      `It works for 10 minutes. If you didn't ask for it, you can ignore this email.`,
    html: `<!doctype html><html><body style="margin:0;padding:24px;background:#f2f5fa;font-family:Arial,Helvetica,sans-serif;color:#0e1f45">
<div style="max-width:440px;margin:0 auto;background:#fff;border:1px solid #cdd5e5;border-radius:6px;padding:28px">
<p style="margin:0 0 4px;font-family:Georgia,serif;font-size:20px;font-weight:bold">Pitt Accounting</p>
<div style="height:0;border-bottom:4px double #ffb81c;width:140px;margin-bottom:20px"></div>
<p style="margin:0 0 12px;font-size:16px">Enter this code to sign in:</p>
<p style="margin:0 0 20px;font-family:'Courier New',monospace;font-size:34px;letter-spacing:6px;font-weight:bold">${code}</p>
<p style="margin:0;font-size:14px;color:#46547a">It works for 10 minutes. If you didn't ask for it, you can ignore this email.</p>
</div></body></html>`,
  }

  if (override) return override(message)

  if (!process.env.SMTP_HOST) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('SMTP_HOST is not set, so sign-in emails cannot be sent.')
    }
    console.log(`[dev] sign-in code for ${to}: ${code}`)
    return undefined
  }

  const nodemailer = (await import('nodemailer')).default
  const port = Number(process.env.SMTP_PORT || 587)
  globalThis.__classMailer ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    pool: true,
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      : undefined,
  })
  const from = process.env.MAIL_FROM || process.env.SMTP_USER
  const name = process.env.MAIL_FROM_NAME || 'Pitt Accounting'
  return globalThis.__classMailer.sendMail({ from: `"${name}" <${from}>`, ...message })
}
