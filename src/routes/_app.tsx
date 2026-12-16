import { Outlet, createFileRoute, redirect, useRouterState } from '@tanstack/react-router'
import { AppShell } from '../components/Shell'

const TITLES: Record<string, string> = {
  '/dashboard': 'Overview',
  '/wallet': 'Wallet',
  '/deposit': 'Deposit USDT',
  '/withdraw': 'Withdraw USDT',
  '/history': 'Transaction ledger',
  '/bots': 'Automated strategies',
  '/bounties': 'Bounty Rewards',
  '/my-nfts': 'My collection',
  '/rewards': 'Rewards & membership',
  '/referral': 'Referral center',
  '/kyc': 'Identity verification',
  '/profile': 'Profile & security',
  '/notifications': 'Notifications',
}

export const Route = createFileRoute('/_app')({
  ssr: false,
  pendingComponent: () => (
    <div className="grid min-h-dvh place-items-center text-sm text-ink-400">Loading workspace…</div>
  ),
  beforeLoad: ({ context, location }) => {
    if (typeof window === 'undefined') return { me: context.me as NonNullable<typeof context.me> }
    if (!context.me) throw redirect({ to: '/login', search: { redirect: location.pathname } })
    return { me: context.me }
  },
  component: () => {
    const { me } = Route.useRouteContext()
    if (!me) {
      return <div className="grid min-h-dvh place-items-center text-sm text-ink-400">Loading workspace…</div>
    }
    const path = useRouterState({ select: (s) => s.location.pathname })
    return (
      <AppShell me={me} title={TITLES[path] ?? 'Verdant'}>
        <Outlet />
      </AppShell>
    )
  },
})
