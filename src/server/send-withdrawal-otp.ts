import fs from 'node:fs'
import path from 'node:path'
import nodemailer from 'nodemailer'

function readEnvValue(key: string): string {
  const fromProcess = process.env[key]?.trim()
  if (fromProcess) return fromProcess
  try {
    for (const filename of ['.env.local', '.env']) {
      const p = path.resolve(process.cwd(), filename)
      if (!fs.existsSync(p)) continue
      const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/)
      for (const line of lines) {
        if (/^\s*#/.test(line)) continue
        const re = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=\\s*(.+?)\\s*$`)
        const m = line.match(re)
        if (m) {
          const val = m[1].replace(/^['"]|['"]$/g, '').trim()
          if (val) return val
        }
      }
    }
  } catch {}
  return ''
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@')
  if (!domain) return email
  const head = local.slice(0, 2)
  return `${head}***@${domain}`
}

async function verifyFirebaseUserFromRequest(
  request: Request,
): Promise<{ uid: string; email: string; name: string } | null> {
  const header = request.headers.get('authorization') || ''
  const m = header.match(/^Bearer\s+(.+)$/i)
  const idToken = m?.[1]?.trim()
  if (!idToken || idToken.length > 4096) return null

  const firebaseKey = readEnvValue('VITE_FIREBASE_API_KEY') || 'AIzaSyB-9OBtbd2liTZcDqbtSNv1sm1U34J47rc'
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(8_000),
      },
    )
    if (!res.ok) return null
    const data = (await res.json()) as {
      users?: Array<{ localId?: string; email?: string; displayName?: string }>
    }
    const u = data.users?.[0]
    if (!u?.localId || !u.email) return null
    return {
      uid: u.localId,
      email: u.email.trim(),
      name: u.displayName?.trim() || 'Trader',
    }
  } catch {
    return null
  }
}

export async function handleSendWithdrawalOtpPost(request: Request): Promise<Response> {
  const user = await verifyFirebaseUserFromRequest(request)
  if (!user) {
    return Response.json({ error: 'Authentication required' }, { status: 401 })
  }

  let body: { code?: unknown; amountLabel?: unknown; currency?: unknown; destination?: unknown }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return Response.json({ error: 'Invalid request body' }, { status: 400 })
  }

  const code = typeof body.code === 'string' ? body.code.trim() : ''
  if (!/^\d{6}$/.test(code)) {
    return Response.json({ error: 'Invalid verification code format' }, { status: 400 })
  }

  const amountLabel =
    typeof body.amountLabel === 'string' && body.amountLabel.trim()
      ? body.amountLabel.trim().slice(0, 64)
      : 'Withdrawal request'
  const currency =
    typeof body.currency === 'string' && body.currency.trim()
      ? body.currency.trim().slice(0, 16)
      : ''
  const destination =
    typeof body.destination === 'string' && body.destination.trim()
      ? body.destination.trim().slice(0, 96)
      : ''

  const smtpUser = readEnvValue('SMTP_USER')
  const smtpPass = readEnvValue('SMTP_PASS').replace(/\s+/g, '')

  if (!smtpUser || !smtpPass) {
    return Response.json({
      ok: true,
      sent: false,
      fallback: true,
      maskedEmail: maskEmail(user.email),
    })
  }

  const previewLine = [amountLabel, currency].filter(Boolean).join(' ')
  const safeName = escapeHtml(user.name)
  const safeCode = escapeHtml(code)
  const safePreview = escapeHtml(previewLine)
  const safeDest = escapeHtml(destination)

  const html = `
  <div style="margin:0;padding:24px;background:#080a09;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#e9edeb;">
    <div style="max-width:480px;margin:0 auto;background:#121615;border:1px solid #212826;border-radius:16px;padding:28px;">
      <div style="font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:#4ec28b;">Verdant Security</div>
      <h1 style="margin:8px 0 12px;font-size:20px;font-weight:600;color:#e9edeb;">Withdrawal Verification Code</h1>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.55;color:#98a39e;">
        Hello ${safeName}, use the 6-digit security code below to confirm your withdrawal request. This code expires in <strong>10 minutes</strong>.
      </p>
      <div style="margin:0 0 18px;padding:16px;text-align:center;background:#0d100f;border:1px solid #23875c;border-radius:12px;">
        <div style="font-family:'IBM Plex Mono',ui-monospace,monospace;font-size:30px;font-weight:700;letter-spacing:0.22em;color:#7fd9ab;">${safeCode}</div>
      </div>
      <div style="margin:0 0 18px;padding:12px 14px;background:#0d100f;border:1px solid #212826;border-radius:10px;font-size:13px;color:#c7cfcb;">
        <div><strong style="color:#98a39e;">Amount:</strong> ${safePreview}</div>
        ${safeDest ? `<div style="margin-top:4px;"><strong style="color:#98a39e;">Destination:</strong> ${safeDest}</div>` : ''}
      </div>
      <p style="margin:0;font-size:12px;line-height:1.5;color:#6b7772;">
        Never share this code with anyone, including support staff. If you did not initiate this request, secure your account immediately.
      </p>
    </div>
  </div>`

  const text = [
    `Verdant Security - Withdrawal Verification Code`,
    ``,
    `Hello ${user.name},`,
    `Your 6-digit withdrawal verification code is: ${code}`,
    `Expires in 10 minutes.`,
    `Amount: ${previewLine}`,
    destination ? `Destination: ${destination}` : '',
    ``,
    `Never share this code with anyone. If you did not request this withdrawal, review your account security immediately.`,
  ]
    .filter(Boolean)
    .join('\n')

  try {
    const transporter = nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
    })

    await transporter.sendMail({
      from: `Verdant Security <${smtpUser}>`,
      to: user.email,
      subject: `${code} is your Verdant withdrawal verification code`,
      text,
      html,
    })

    return Response.json({
      ok: true,
      sent: true,
      fallback: false,
      maskedEmail: maskEmail(user.email),
    })
  } catch {
    return Response.json({
      ok: true,
      sent: false,
      fallback: true,
      maskedEmail: maskEmail(user.email),
    })
  }
}
