// Sends the sign-in email. Configure SMTP with environment variables:
//   SMTP_HOST, SMTP_PORT (465 or 587), SMTP_USER, SMTP_PASS,
//   MAIL_FROM (e.g. no-reply@pittaccounting.com), MAIL_FROM_NAME

let override = null

/** Tests replace the mailer so no real email is sent. */
export function setMailer(fn) {
  override = fn
}

export async function sendLoginCodeEmail(to, code) {
  return deliver({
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
  })
}

/**
 * A test message to the instructor's own address, so they can see how fast email really is: how long our server took to
 * hand it over, and the time it was sent, to compare with the time it lands in the inbox.
 */
export async function sendTestEmail(to) {
  const sentAt = new Date()
  const stamp = sentAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' })
  const result = await deliver({
    to,
    subject: `Pitt Accounting test email, sent ${stamp}`,
    text: `This is a test of the sign-in email. It was handed to the mail service at ${stamp}.\n\nNote when it reaches your inbox: a sign-in code should arrive in a few seconds.`,
  })
  const info = result && typeof result === 'object' ? result : {}
  return {
    sentAt: sentAt.toISOString(),
    acceptedMs: info.ms ?? 0, // how long the mail service took to take it from us
    response: info.response || (process.env.SMTP_HOST ? '' : 'No SMTP_HOST is set (development: nothing was really sent)'),
    host: process.env.SMTP_HOST || null,
    port: process.env.SMTP_HOST ? Number(process.env.SMTP_PORT || 587) : null,
    from: process.env.MAIL_FROM || process.env.SMTP_USER || null,
  }
}

// Hands a message to the mail service and notes how long that took. (What happens after that, getting it through the
// service's queue and the school's mail filters, is outside our server, which is why this time is logged separately.)
async function deliver(message) {
  if (override) return override(message)

  if (!process.env.SMTP_HOST) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('SMTP_HOST is not set, so sign-in emails cannot be sent.')
    }
    console.log(`[dev] email to ${message.to}: ${message.text.split('\n')[0]}`)
    return undefined
  }

  const nodemailer = (await import('nodemailer')).default
  const port = Number(process.env.SMTP_PORT || 587)
  globalThis.__classMailer ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    pool: true,
    maxConnections: 5,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  })
  const from = process.env.MAIL_FROM || process.env.SMTP_USER
  const name = process.env.MAIL_FROM_NAME || 'Pitt Accounting'
  const started = performance.now()
  const info = await globalThis.__classMailer.sendMail({
    from: `"${name}" <${from}>`,
    // an automatic message, which is what mail systems expect a sign-in code to be
    headers: { 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'All' },
    ...message,
  })
  const ms = Math.round(performance.now() - started)
  // The address itself is not logged, only where it went.
  console.log(`[mail] "${message.subject}" to @${String(message.to).split('@')[1]} accepted by ${process.env.SMTP_HOST} in ${ms} ms`)
  return { ...info, ms }
}
