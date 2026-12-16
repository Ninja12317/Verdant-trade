import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { useEffect, useState, type ReactNode } from 'react'
import {
  LayoutDashboard,
  Wallet,
  ArrowDownToLine,
  ArrowUpFromLine,
  History,
  CandlestickChart,
  Bot,
  Images,
  Gem,
  Gift,
  Users,
  ShieldCheck,
  UserCircle,
  LifeBuoy,
  Bell,
  LogOut,
  Menu,
  X,
  ShieldAlert,
  LineChart,
  Sun,
  Moon,
  Trophy,
} from 'lucide-react'
import { logout } from '../server/auth'
import { DemoTag } from './ui'
import { useWorkspace } from '../lib/workspace-store'
import { useTheme } from '../lib/theme'
import { CurrencySwitcher } from '../lib/currency'

export type Me = {
  id: string
  name: string
  email: string
  role: string
  emailVerified: boolean
  kycStatus: string
  unread: number
  isDemo: boolean
  tier: string
  twoFactorEnabled?: boolean
  referralCode?: string
  emailConfigured?: boolean
} | null

export const Logo = ({ small, to = '/' }: { small?: boolean; to?: '/' | '/dashboard' }) => (
  <Link to={to} className="flex shrink-0 items-center gap-2.5">
    <svg viewBox="0 0 32 32" className="h-7 w-7 shrink-0">
      <rect width="32" height="32" rx="8" fill="#121615" />
      <path d="M8 9l8 14 8-14" fill="none" stroke="#2fab74" strokeWidth="3" strokeLinejoin="round" />
      <circle cx="16" cy="9" r="2" fill="#d2b15a" />
    </svg>
    {!small && (
      <span className="font-semibold tracking-tight text-ink-100">
        Verdant<span className="text-ink-400"> Exchange</span>
      </span>
    )}
  </Link>
)

export function ThemeToggle({ className = '' }: { className?: string }) {
  const { isLight, mounted, toggleTheme } = useTheme()
  const label = !mounted ? 'Toggle theme' : isLight ? 'Switch to dark theme' : 'Switch to light theme'
  return (
    <button
      type="button"
      onClick={toggleTheme}
      title={label}
      aria-label={label}
      className={`rounded-lg p-2 text-ink-300 transition hover:bg-ink-800 hover:text-ink-100 ${className}`}
    >
      {mounted && isLight ? <Moon size={16} /> : <Sun size={16} />}
    </button>
  )
}

export function PublicNav({ me }: { me: Me }) {
  const [menuOpen, setMenuOpen] = useState(false)
  return (
    <header className="sticky top-0 z-40 glass">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 px-4 sm:px-5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="rounded-lg p-1.5 text-ink-300 hover:bg-ink-800 md:hidden"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
            aria-expanded={menuOpen}
          >
            {menuOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
          <Logo to="/" />
        </div>
        <nav className="hidden items-center gap-7 text-sm text-ink-300 md:flex">
          <Link to="/markets" className="hover:text-ink-100">Markets</Link>
          <Link to="/trade" search={{}} className="hover:text-ink-100">Trade</Link>
          <Link to="/nft" className="hover:text-ink-100">NFT</Link>
          <Link to="/about" className="hover:text-ink-100">About</Link>
          <Link to="/help" className="hover:text-ink-100">Help</Link>
        </nav>
        <div className="flex items-center gap-1.5 sm:gap-2">
          <ThemeToggle />
          {me ? (
            <Link to="/dashboard" className="btn btn-primary btn-sm">Dashboard</Link>
          ) : (
            <>
              <Link to="/login" className="btn btn-ghost btn-sm px-2.5 sm:px-3">Sign in</Link>
              <Link to="/register" className="btn btn-primary btn-sm px-2.5 sm:px-3">
                <span className="hidden sm:inline">Create account</span>
                <span className="sm:hidden">Join</span>
              </Link>
            </>
          )}
        </div>
      </div>
      {menuOpen && (
        <nav className="border-t border-ink-800 bg-ink-850 px-4 py-3 text-sm md:hidden">
          <div className="grid grid-cols-2 gap-1.5">
            <Link to="/markets" className="navlink" onClick={() => setMenuOpen(false)}>Markets</Link>
            <Link to="/trade" search={{}} className="navlink" onClick={() => setMenuOpen(false)}>Trade</Link>
            <Link to="/nft" className="navlink" onClick={() => setMenuOpen(false)}>NFT market</Link>
            <Link to="/about" className="navlink" onClick={() => setMenuOpen(false)}>About</Link>
            <Link to="/help" className="navlink" onClick={() => setMenuOpen(false)}>Help center</Link>
          </div>
        </nav>
      )}
    </header>
  )
}

export const Footer = () => (
  <footer className="mt-24 border-t border-ink-800">
    <div className="mx-auto grid max-w-7xl gap-8 px-5 py-12 text-sm text-ink-400 md:grid-cols-4">
      <div>
        <Logo to="/" />
        <p className="mt-3 text-xs leading-relaxed">
          Digital assets are volatile and you may lose your entire investment. Nothing on this platform is financial advice. Automated strategies and rewards never guarantee returns.
        </p>
      </div>
      <div>
        <div className="mb-2 text-ink-200">Products</div>
        <Link to="/markets" className="block py-0.5">Markets</Link>
        <Link to="/trade" search={{}} className="block py-0.5">Spot trading</Link>
        <Link to="/bots" className="block py-0.5">Trading bots</Link>
        <Link to="/nft" className="block py-0.5">NFT marketplace</Link>
      </div>
      <div>
        <div className="mb-2 text-ink-200">Company</div>
        <Link to="/about" className="block py-0.5">About</Link>
        <Link to="/help" className="block py-0.5">Help center</Link>
        <Link to="/rewards" className="block py-0.5">Rewards &amp; VIP</Link>
        <Link to="/referral" className="block py-0.5">Referral program</Link>
      </div>
      <div>
        <div className="mb-2 text-ink-200">Status</div>
        <p className="text-xs">Market data: Real-time public market feed. Settlement: INR rails &amp; USDT ledger.</p>
        <p className="mt-2 text-xs text-gold-300">Demonstration environment — sample accounts and simulated activity are labelled as such.</p>
      </div>
    </div>
  </footer>
)

const NAV: Array<{ to: string; label: string; icon: typeof LayoutDashboard; live?: boolean }> = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/wallet', label: 'Wallet', icon: Wallet },
  { to: '/deposit', label: 'Deposit', icon: ArrowDownToLine },
  { to: '/withdraw', label: 'Withdraw', icon: ArrowUpFromLine },
  { to: '/history', label: 'Transactions', icon: History },
  { to: '/trade', label: 'Trade', icon: CandlestickChart },
  { to: '/markets', label: 'Markets', icon: LineChart },
  { to: '/bots', label: 'Trading bots', icon: Bot },
  { to: '/bounties', label: 'Bounty Rewards', icon: Trophy, live: true },
  { to: '/nft', label: 'NFT market', icon: Images },
  { to: '/my-nfts', label: 'My NFTs', icon: Gem },
  { to: '/rewards', label: 'Rewards & VIP', icon: Gift },
  { to: '/referral', label: 'Referrals', icon: Users },
  { to: '/kyc', label: 'Verification', icon: ShieldCheck },
  { to: '/profile', label: 'Profile & security', icon: UserCircle },
  { to: '/help', label: 'Help center', icon: LifeBuoy },
]

export function AppShell({
  me,
  children,
  title,
  actions,
}: {
  me: NonNullable<Me>
  children: ReactNode
  title?: string
  actions?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const nav = useNavigate()
  const router = useRouter()
  const ws = useWorkspace()
  const unreadCount = ws.ready ? ws.unread : me.unread
  const tierLabel = ws.userDoc?.tier ?? me.tier
  const showDemoTag = ws.ready ? ws.isDemo : me.isDemo
  const out = async () => {
    await logout()
    await router.invalidate()
    nav({ to: '/', replace: true })
  }

  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', key)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener('keydown', key)
    }
  }, [open])

  const side = (
    <aside className="flex h-full w-64 flex-col border-r border-ink-800 bg-ink-850 p-4 lg:bg-ink-850/75">
      <div className="mb-6 px-2">
        <Logo to="/dashboard" />
      </div>
      <nav className="flex-1 space-y-0.5 overflow-y-auto">
        {NAV.map((n) => (
          <Link key={n.to} to={n.to} search={{}} className="navlink" onClick={() => setOpen(false)}>
            <n.icon size={16} />
            <span>{n.label}</span>
            {n.live && (
              <span className="ml-auto inline-flex items-center gap-1 rounded-full border border-em-500/30 bg-em-900 px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-em-300">
                <span className="h-1.5 w-1.5 rounded-full bg-em-400 animate-pulse" />
                LIVE
              </span>
            )}
          </Link>
        ))}
        {me.role === 'admin' && (
          <Link
            to="/admin"
            search={{}}
            className="navlink mt-3 border border-gold-500/25 text-gold-300"
            onClick={() => setOpen(false)}
          >
            <ShieldAlert size={16} />
            Admin panel
          </Link>
        )}
      </nav>
      <div className="mt-4 rounded-xl border border-ink-700 p-3 text-xs">
        <div className="truncate font-medium text-ink-100">{me.name}</div>
        <div className="truncate text-ink-400">{me.email}</div>
        <div className="mt-2 flex items-center gap-2">
          <span className="pill bg-ink-800 text-gold-300">{tierLabel}</span>
          {showDemoTag && <DemoTag />}
        </div>
      </div>
    </aside>
  )

  return (
    <div className="flex min-h-dvh">
      <div className="hidden lg:sticky lg:top-0 lg:block lg:h-dvh">{side}</div>
      {open && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true">
          <div className="drawer-enter h-dvh shadow-2xl">{side}</div>
          <div className="backdrop-scrim fade-enter flex-1" onClick={() => setOpen(false)} aria-label="Close menu" />
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 glass flex h-14 items-center justify-between gap-2 px-3 sm:px-4 lg:px-6">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              className="rounded-lg p-2 text-ink-300 hover:bg-ink-800 lg:hidden"
              onClick={() => setOpen(true)}
              aria-label="Open menu"
            >
              <Menu size={18} />
            </button>
            <h1 className="truncate text-sm font-semibold text-ink-100">{title}</h1>
          </div>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            {actions}
            <CurrencySwitcher compact />
            <ThemeToggle />
            {!me.emailVerified && (
              <Link to="/profile" className="pill hidden bg-gold-900 text-gold-300 sm:inline-flex">
                Verify email
              </Link>
            )}
            <Link
              to="/notifications"
              className="relative rounded-lg p-2 text-ink-300 hover:bg-ink-800 hover:text-ink-100"
              aria-label="Notifications"
            >
              <Bell size={17} />
              {unreadCount > 0 && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-em-400" />}
            </Link>
            <button
              onClick={out}
              className="rounded-lg p-2 text-ink-300 hover:bg-ink-800 hover:text-ink-100"
              aria-label="Sign out"
            >
              <LogOut size={17} />
            </button>
          </div>
        </header>
        <main className="min-w-0 flex-1 p-3 pb-24 sm:p-4 sm:pb-8 lg:p-6">{children}</main>
      </div>
    </div>
  )
}
