import { Link, createFileRoute, redirect, useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import { useAuth } from '../lib/auth'
import { getUserDoc } from '../lib/firestore-core'
import { verifyTotp } from '../lib/totp'
import { Field, useAction, Modal, useToast, Tabs } from '../components/ui'

function safeInternalPath(raw?: string): string | null {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return null
  return raw
}

export const Route = createFileRoute('/_public/login')({
  validateSearch: z.object({
    redirect: z.string().optional(),
    next: z.string().optional(),
  }),
  beforeLoad: ({ context, search }) => {
    if (typeof window !== 'undefined' && context.me) {
      const target = safeInternalPath(search.redirect ?? search.next)
      if (target) throw redirect({ to: target as never })
      throw redirect({ to: context.me.role === 'admin' ? '/admin' : '/dashboard' })
    }
  },
  component: Login,
})

function Login() {
  const nav = useNavigate()
  const router = useRouter()
  const { redirect: redirectTo, next } = Route.useSearch()
  const { me } = Route.useRouteContext()
  const { run, busy } = useAction()
  const toast = useToast()
  const { signInEmailPassword, sendPasswordReset, sendPasswordlessLink, signInGoogle, logoutUser } = useAuth()

  const [mode, setMode] = useState<'password' | 'link'>('password')
  const [f, setF] = useState({ email: '', password: '', code: '' })
  const [need2fa, set2fa] = useState(false)
  const [linkSentTo, setLinkSentTo] = useState<string | null>(null)
  const [resetOpen, setResetOpen] = useState(false)
  const [resetEmail, setResetEmail] = useState('')

  useEffect(() => {
    if (!me) return
    const target = safeInternalPath(redirectTo ?? next)
    void nav({ to: (target ?? (me.role === 'admin' ? '/admin' : '/dashboard')) as never, replace: true })
  }, [me, nav, redirectTo, next])

  const finishRedirect = async (role: string) => {
    await router.invalidate()
    const target = safeInternalPath(redirectTo ?? next)
    nav({ to: (target ?? (role === 'admin' ? '/admin' : '/dashboard')) as never, replace: true })
  }

  const submitPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    const summary = await run(async () => {
      const s = await signInEmailPassword(f.email, f.password)
      if (s.twoFactorEnabled) {
        const doc = await getUserDoc(s.uid)
        if (!f.code) {
          await logoutUser()
          return { need2fa: true as const, summary: s }
        }
        if (!doc?.twoFactorSecret || !verifyTotp(doc.twoFactorSecret, f.code)) {
          await logoutUser()
          throw new Error('Invalid authenticator code')
        }
      }
      return { need2fa: false as const, summary: s }
    })
    if (!summary) return
    if (summary.need2fa) {
      set2fa(true)
      return
    }
    await finishRedirect(summary.summary.role)
  }

  const submitLink = async (e: React.FormEvent) => {
    e.preventDefault()
    const ok = await run(async () => {
      await sendPasswordlessLink(f.email)
      return true
    }, `Sign-in link sent to ${f.email.trim()}`)
    if (ok) setLinkSentTo(f.email.trim())
  }

  const handleGoogle = async () => {
    const summary = await run(() => signInGoogle())
    if (!summary) return
    await finishRedirect(summary.role)
  }

  return (
    <main className="mx-auto grid max-w-6xl gap-10 px-5 py-16 lg:grid-cols-2 lg:py-24">
      <div className="hidden lg:block">
        <div className="eyebrow">Welcome back</div>
        <h1 className="mt-3 font-serif text-5xl leading-tight">
          Your ledger is <em className="text-em-300">exactly</em> where you left it.
        </h1>
        <p className="mt-5 max-w-md text-sm text-ink-400">
          Authentication is powered by Firebase with persistent sessions, passwordless email links, and Google Sign-In.
        </p>
        <div className="card mt-10 p-5 text-xs text-ink-400">
          <div className="text-ink-200">New here?</div>
          <div className="mt-2">
            Every account starts with a 10,000 USDT demo wallet.{' '}
            <Link to="/register" className="text-em-300">
              Create an account
            </Link>{' '}
            to try the terminal before funding anything.
          </div>
        </div>
      </div>

      <div className="card mx-auto w-full max-w-md p-7">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Sign in</h2>
          <Tabs
            small
            value={mode}
            onChange={(m) => {
              setMode(m)
              set2fa(false)
              setLinkSentTo(null)
            }}
            tabs={[
              { id: 'password', label: 'Password' },
              { id: 'link', label: 'Email link' },
            ]}
          />
        </div>

        {mode === 'password' ? (
          <form onSubmit={submitPassword}>
            <div className="mt-6 space-y-4">
              <Field label="Email">
                <input
                  className="input"
                  type="email"
                  required
                  value={f.email}
                  onChange={(e) => setF({ ...f, email: e.target.value })}
                  autoComplete="email"
                />
              </Field>
              <Field label="Password">
                <input
                  className="input"
                  type="password"
                  required
                  value={f.password}
                  onChange={(e) => setF({ ...f, password: e.target.value })}
                  autoComplete="current-password"
                />
              </Field>
              {need2fa && (
                <Field label="Authenticator code" hint="Open your authenticator app">
                  <input
                    className="input num"
                    inputMode="numeric"
                    maxLength={6}
                    value={f.code}
                    onChange={(e) => setF({ ...f, code: e.target.value })}
                    autoFocus
                  />
                </Field>
              )}
            </div>
            <button className="btn btn-primary mt-6 w-full" disabled={busy}>
              {busy ? 'Signing in…' : need2fa ? 'Verify and sign in' : 'Sign in'}
            </button>
          </form>
        ) : (
          <form onSubmit={submitLink}>
            <div className="mt-6 space-y-4">
              <Field
                label="Email"
                hint="We will email you a one-click sign-in link (no password needed)."
              >
                <input
                  className="input"
                  type="email"
                  required
                  value={f.email}
                  onChange={(e) => setF({ ...f, email: e.target.value })}
                  autoComplete="email"
                />
              </Field>
              {linkSentTo && (
                <div className="rounded-xl border border-em-600/30 bg-em-900/30 p-3 text-xs text-em-300">
                  Sign-in link sent to <span className="font-medium text-ink-100">{linkSentTo}</span>. Open the link in
                  your inbox to sign in.
                </div>
              )}
            </div>
            <button className="btn btn-primary mt-6 w-full" disabled={busy}>
              {busy ? 'Sending link…' : 'Send sign-in link'}
            </button>
          </form>
        )}

        <div className="my-5 flex items-center gap-3 text-xs text-ink-500">
          <span className="h-px flex-1 bg-ink-800" />
          <span>or</span>
          <span className="h-px flex-1 bg-ink-800" />
        </div>

        <button type="button" className="btn btn-ghost w-full" disabled={busy} onClick={handleGoogle}>
          <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
            <path
              fill="#EA4335"
              d="M12 10.2v3.9h5.4c-.2 1.3-1.5 3.8-5.4 3.8-3.3 0-5.9-2.7-5.9-6s2.7-6 5.9-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.4 14.6 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12s4.3 9.5 9.5 9.5c5.5 0 9.1-3.9 9.1-9.3 0-.6-.1-1.1-.2-1.6H12z"
            />
          </svg>
          Continue with Google
        </button>

        <div className="mt-4 flex justify-between text-xs text-ink-400">
          <button
            type="button"
            onClick={() => {
              setResetEmail(f.email)
              setResetOpen(true)
            }}
            className="hover:text-ink-200"
          >
            Forgot password?
          </button>
          <Link to="/register" className="hover:text-ink-200">
            Create account
          </Link>
        </div>
      </div>

      <Modal open={resetOpen} onClose={() => setResetOpen(false)} title="Reset password">
        <div className="space-y-4">
          <Field label="Account email" hint="Firebase will email you a password reset link.">
            <input
              className="input"
              type="email"
              value={resetEmail}
              onChange={(e) => setResetEmail(e.target.value)}
            />
          </Field>
          <button
            className="btn btn-primary w-full"
            disabled={busy || !resetEmail.trim()}
            onClick={async () => {
              const ok = await run(async () => {
                await sendPasswordReset(resetEmail)
                return true
              })
              if (ok) {
                toast('ok', `Password reset email sent to ${resetEmail.trim()}`)
                setResetOpen(false)
              }
            }}
          >
            Send reset email
          </button>
        </div>
      </Modal>
    </main>
  )
}
