import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { confirm2fa, disable2fa, listSessions, revokeOtherSessions, setup2fa, updateProfile } from '../server/auth'
import { useAuth } from '../lib/auth'
import { useTheme } from '../lib/theme'
import { Card, Field, useAction, Modal, fmtDate, Status, Copy, Tabs, useToast } from '../components/ui'

export const Route = createFileRoute('/_app/profile')({
  loader: () => listSessions(),
  component: Profile,
})

function Profile() {
  const sessions = Route.useLoaderData()
  const { me } = Route.useRouteContext()
  const router = useRouter()
  const { run, busy } = useAction()
  const toast = useToast()
  const { theme, setTheme, isLight } = useTheme()
  const { resendVerificationEmail, reloadEmailVerification, changeUserPassword } = useAuth()

  const [name, setName] = useState(me.name)
  const [pw, setPw] = useState({ current: '', password: '' })
  const [tfa, setTfa] = useState<{ secret: string; uri: string; qr?: string } | null>(null)
  const [tcode, setTcode] = useState('')
  const [disable, setDisable] = useState(false)

  useEffect(() => {
    if (!tfa || tfa.qr) return
    const color = isLight ? { dark: '#0c1410', light: '#ffffff' } : { dark: '#e9edeb', light: '#0d100f' }
    import('qrcode')
      .then((q) => q.toDataURL(tfa.uri, { margin: 1, width: 180, color }))
      .then((qr) => setTfa({ ...tfa, qr }))
  }, [tfa, isLight])

  const inv = () => router.invalidate()

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Card title="Account">
        <div className="space-y-4">
          <Field label="Display name">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <div className="text-sm text-ink-400">
            Email <span className="text-ink-100">{me.email}</span>{' '}
            {me.emailVerified ? (
              <span className="pill bg-em-900 text-em-300">verified</span>
            ) : (
              <span className="pill bg-gold-900 text-gold-300">unverified</span>
            )}
          </div>
          <div className="flex items-center gap-3 text-sm text-ink-400">
            KYC <Status s={me.kycStatus} />
            {me.kycStatus !== 'approved' && (
              <Link to="/kyc" className="text-xs text-em-300">
                Verify identity
              </Link>
            )}
          </div>
          <div className="text-sm text-ink-400">
            Referral code <span className="num text-ink-100">{me.referralCode}</span>
          </div>
          <div className="flex items-center justify-between gap-3 pt-1 text-sm text-ink-400">
            <span>Appearance</span>
            <Tabs
              small
              value={theme}
              onChange={(v) => setTheme(v)}
              tabs={[
                { id: 'dark', label: 'Dark' },
                { id: 'light', label: 'Light' },
              ]}
            />
          </div>
          <button
            className="btn btn-ghost btn-sm"
            disabled={busy || name === me.name}
            onClick={() => run(() => updateProfile({ data: { name } }), 'Profile updated').then(inv)}
          >
            Save
          </button>
        </div>
      </Card>

      {!me.emailVerified && (
        <Card title="Verify email">
          <p className="text-sm text-ink-400">
            We sent a Firebase verification link to <span className="text-ink-100">{me.email}</span>. Click the link in
            your inbox (check spam if needed), then refresh your status below.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              className="btn btn-primary"
              disabled={busy}
              onClick={async () => {
                const verified = await run(() => reloadEmailVerification())
                if (verified) toast('ok', 'Email verified')
                else if (verified === false) toast('info', 'Still unverified — click the link in your email first')
              }}
            >
              I've verified — refresh status
            </button>
            <button
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => run(() => resendVerificationEmail(), `Verification email sent to ${me.email}`)}
            >
              Resend verification email
            </button>
          </div>
        </Card>
      )}

      <Card title="Two-factor authentication" right={<Status s={me.twoFactorEnabled ? 'active' : 'none'} />}>
        {me.twoFactorEnabled ? (
          <div>
            <p className="text-sm text-ink-400">
              Authenticator codes are required at login and for withdrawals.
            </p>
            <button className="btn btn-danger btn-sm mt-3" onClick={() => setDisable(true)}>
              Disable 2FA
            </button>
          </div>
        ) : (
          <div>
            <p className="text-sm text-ink-400">
              Protect your account with a time-based one-time password app (Google Authenticator, 1Password, Authy).
            </p>
            <button
              className="btn btn-primary btn-sm mt-3"
              disabled={busy}
              onClick={async () => {
                const r = await run(() => setup2fa())
                if (r) setTfa(r)
              }}
            >
              Enable 2FA
            </button>
          </div>
        )}
      </Card>

      <Card title="Change password">
        <div className="space-y-3">
          <Field label="Current password">
            <input
              className="input"
              type="password"
              value={pw.current}
              onChange={(e) => setPw({ ...pw, current: e.target.value })}
            />
          </Field>
          <Field label="New password">
            <input
              className="input"
              type="password"
              value={pw.password}
              onChange={(e) => setPw({ ...pw, password: e.target.value })}
            />
          </Field>
          <button
            className="btn btn-ghost btn-sm"
            disabled={busy || pw.password.length < 8}
            onClick={() =>
              run(() => changeUserPassword(pw.current, pw.password), 'Password changed').then((ok) => {
                if (ok !== undefined) setPw({ current: '', password: '' })
              })
            }
          >
            Update password
          </button>
        </div>
      </Card>

      <Card
        className="lg:col-span-2"
        title="Active sessions"
        right={
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => run(() => revokeOtherSessions(), 'Other sessions signed out').then(inv)}
          >
            Sign out other devices
          </button>
        }
        pad={false}
      >
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>Started</th>
                <th>IP</th>
                <th>Device</th>
                <th>Expires</th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td className="text-ink-400">{fmtDate(s.createdAt)}</td>
                  <td className="num">{s.ip ?? '—'}</td>
                  <td className="max-w-xs truncate text-xs text-ink-400">{s.userAgent ?? '—'}</td>
                  <td className="text-ink-400">{fmtDate(s.expiresAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={!!tfa} onClose={() => setTfa(null)} title="Set up authenticator">
        <div className="flex flex-col items-center gap-3">
          {tfa?.qr && <img src={tfa.qr} alt="2FA QR code" className="rounded-xl" />}
          <div className="num break-all text-center text-xs text-ink-400">{tfa?.secret}</div>
          {tfa && <Copy text={tfa.secret} />}
          <Field label="Code from app">
            <input className="input num" maxLength={6} value={tcode} onChange={(e) => setTcode(e.target.value)} />
          </Field>
          <button
            className="btn btn-primary w-full"
            disabled={busy || tcode.length !== 6}
            onClick={async () => {
              const r = await run(() => confirm2fa({ data: { code: tcode } }), '2FA enabled')
              if (r) {
                setTfa(null)
                setTcode('')
                inv()
              }
            }}
          >
            Confirm
          </button>
        </div>
      </Modal>

      <Modal open={disable} onClose={() => setDisable(false)} title="Disable 2FA">
        <Field label="Current authenticator code">
          <input className="input num" maxLength={6} value={tcode} onChange={(e) => setTcode(e.target.value)} />
        </Field>
        <button
          className="btn btn-danger mt-4 w-full"
          disabled={busy || tcode.length !== 6}
          onClick={async () => {
            const r = await run(() => disable2fa({ data: { code: tcode } }), '2FA disabled')
            if (r) {
              setDisable(false)
              setTcode('')
              inv()
            }
          }}
        >
          Disable
        </button>
      </Modal>
    </div>
  )
}
