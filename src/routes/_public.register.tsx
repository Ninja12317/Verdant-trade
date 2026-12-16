import { Link, createFileRoute, redirect, useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import { useAuth } from '../lib/auth'
import { Field, useAction, useToast } from '../components/ui'

export const Route = createFileRoute('/_public/register')({
  validateSearch: z.object({ ref: z.string().optional() }),
  beforeLoad: ({ context }) => {
    if (typeof window !== 'undefined' && context.me) {
      throw redirect({ to: '/dashboard' })
    }
  },
  component: Register,
})

function Register() {
  const nav = useNavigate()
  const router = useRouter()
  const { ref } = Route.useSearch()
  const { me } = Route.useRouteContext()
  const { run, busy } = useAction()
  const toast = useToast()
  const { signUpEmailPassword, signInGoogle } = useAuth()

  useEffect(() => {
    if (me) void nav({ to: '/dashboard', replace: true })
  }, [me, nav])

  const [f, setF] = useState({ name: '', email: '', password: '', referral: ref ?? '', accept: false })
  const strength = [/.{8,}/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(f.password)).length

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!f.accept) return toast('err', 'Please accept the terms')
    const r = await run(() =>
      signUpEmailPassword({
        name: f.name,
        email: f.email,
        password: f.password,
        referral: f.referral || undefined,
      }),
    )
    if (!r) return
    toast(
      r.verificationSent ? 'ok' : 'info',
      r.verificationSent
        ? `Verification link sent to ${f.email}`
        : 'Account created. Use "Resend verification email" on your profile.',
    )
    await router.invalidate()
    nav({ to: '/profile' })
  }

  const handleGoogle = async () => {
    if (!f.accept) return toast('err', 'Please accept the terms')
    const summary = await run(() => signInGoogle(f.referral || undefined))
    if (!summary) return
    await router.invalidate()
    nav({ to: '/dashboard' })
  }

  return (
    <main className="mx-auto grid max-w-6xl gap-10 px-5 py-16 lg:grid-cols-2 lg:py-24">
      <div className="hidden lg:block">
        <div className="eyebrow">Create account</div>
        <h1 className="mt-3 font-serif text-5xl leading-tight">
          Start with <em className="text-em-300">10,000 demo USDT.</em> Fund real when ready.
        </h1>
        <ul className="mt-6 space-y-2 text-sm text-ink-300">
          <li>· Demo and real balances are kept strictly separate.</li>
          <li>· Email verification unlocks deposits and real trading.</li>
          <li>· KYC approval unlocks withdrawals.</li>
          <li>· Referral codes are optional and cannot be your own.</li>
        </ul>
      </div>

      <form onSubmit={submit} className="card mx-auto w-full max-w-md p-7">
        <h2 className="text-lg font-semibold">Register</h2>
        <div className="mt-6 space-y-4">
          <Field label="Full name">
            <input
              className="input"
              required
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
            />
          </Field>
          <Field label="Email">
            <input
              className="input"
              type="email"
              required
              value={f.email}
              onChange={(e) => setF({ ...f, email: e.target.value })}
            />
          </Field>
          <Field label="Password" hint="8+ characters with upper case, number and symbol recommended">
            <input
              className="input"
              type="password"
              required
              minLength={8}
              value={f.password}
              onChange={(e) => setF({ ...f, password: e.target.value })}
            />
            <div className="mt-2 flex gap-1">
              {[0, 1, 2, 3].map((i) => (
                <span
                  key={i}
                  className={`h-1 flex-1 rounded ${i < strength ? (strength > 2 ? 'bg-em-500' : 'bg-gold-400') : 'bg-ink-700'}`}
                />
              ))}
            </div>
          </Field>
          <Field label="Referral code (optional)">
            <input
              className="input num uppercase"
              value={f.referral}
              onChange={(e) => setF({ ...f, referral: e.target.value.toUpperCase() })}
            />
          </Field>
          <label className="flex items-start gap-2 text-xs text-ink-400">
            <input
              type="checkbox"
              className="mt-0.5 accent-em-500"
              checked={f.accept}
              onChange={(e) => setF({ ...f, accept: e.target.checked })}
            />
            I understand digital assets are volatile, that automated strategies carry risk, and I accept the terms and
            privacy policy.
          </label>
        </div>
        <button className="btn btn-primary mt-6 w-full" disabled={busy}>
          {busy ? 'Creating…' : 'Create account'}
        </button>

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

        <div className="mt-4 text-center text-xs text-ink-400">
          Already registered?{' '}
          <Link to="/login" className="text-ink-200">
            Sign in
          </Link>
        </div>
      </form>
    </main>
  )
}
