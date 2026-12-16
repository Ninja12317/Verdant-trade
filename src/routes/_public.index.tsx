import { Link, createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { memo, useEffect } from 'react'
import { ArrowRight, Lock, Activity, Layers, Bot, Images, Users } from 'lucide-react'
import { useScrollReveal } from '../components/useScrollReveal'
import { useLiveTickers, mergeLive, getMarketsClient, useMarketsSnapshot } from '../lib/live'
import { fmt, fmtPct, fmtPx, cx } from '../components/ui'

const HeroTickerRow = memo(function HeroTickerRow({
  symbol,
  base,
  price,
  change24h,
  quoteVolume,
}: {
  symbol: string
  base: string
  price?: number
  change24h?: number
  quoteVolume?: number
}) {
  return (
    <Link to="/trade" search={{ symbol }} className="flex items-center justify-between px-4 py-3 text-sm transition hover:bg-ink-800/60">
      <div className="flex items-center gap-3">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-ink-800 text-xs font-semibold text-em-300">
          {base.slice(0, 3)}
        </span>
        <div>
          <div className="font-medium">
            {base}
            <span className="text-ink-500">/USDT</span>
          </div>
          <div className="text-xs text-ink-500">Vol {fmt((quoteVolume ?? 0) / 1e6, 1)}M</div>
        </div>
      </div>
      <div className="text-right">
        <div className="num">{price ? fmtPx(price) : '—'}</div>
        <div className={cx('num text-xs', (change24h ?? 0) >= 0 ? 'text-em-400' : 'text-rose-400')}>
          {price ? fmtPct(change24h ?? 0) : ''}
        </div>
      </div>
    </Link>
  )
})

export const Route = createFileRoute('/_public/')({
  beforeLoad: ({ context }) => {
    if (typeof window !== 'undefined' && context.me) {
      throw redirect({ to: '/dashboard' })
    }
  },
  loader: () => getMarketsClient(),
  component: Landing,
})
function Landing() {
  const revealRef = useScrollReveal<HTMLElement>()
  const markets = useMarketsSnapshot(Route.useLoaderData()); const { me } = Route.useRouteContext()
  const nav = useNavigate()
  useEffect(() => {
    if (me) void nav({ to: '/dashboard', replace: true })
  }, [me, nav])
  const live = useLiveTickers(markets.slice(0, 6).map((m) => m.symbol)); const top = mergeLive(markets.slice(0, 6), live)
  return <main ref={revealRef} className="landing">
    <section className="relative overflow-hidden"><div className="grid-bg absolute inset-0" /><div className="relative mx-auto grid max-w-7xl gap-12 px-5 pb-20 pt-16 lg:grid-cols-12 lg:pt-28">
      <div className="lg:col-span-7"><div className="eyebrow rise">USDT-settled · Spot · Automation · NFT</div><h1 className="rise d1 mt-4 font-serif text-5xl leading-[1.05] tracking-tight text-ink-100 md:text-7xl">Trade with the discipline <br /><em className="text-em-300">of a ledger,</em> not a feed.</h1><p className="rise d2 mt-6 max-w-xl text-base leading-relaxed text-ink-300">Every balance on Verdant is derived from an immutable transaction ledger. Deposits credit only after on-chain confirmation, withdrawals pass a staged review, and automated strategies are marked to real market prices.</p><div className="rise d3 mt-8 flex flex-wrap gap-3"><Link to={me ? '/dashboard' : '/register'} className="btn btn-primary">{me ? 'Open dashboard' : 'Create your account'}<ArrowRight size={16} /></Link><Link to="/trade" className="btn btn-ghost">Explore the terminal</Link></div><div className="rise d4 mt-10 flex flex-wrap gap-x-8 gap-y-3 text-xs text-ink-400"><span className="flex items-center gap-2"><Lock size={13} className="text-em-400" />Session auth + authenticator 2FA</span><span className="flex items-center gap-2"><Activity size={13} className="text-em-400" />Live market data feeds</span><span className="flex items-center gap-2"><Layers size={13} className="text-em-400" />TRC20 · ERC20 · BEP20</span></div></div>
      <div className="rise d2 lg:col-span-5"><div className="card overflow-hidden"><div className="flex items-center justify-between border-b border-ink-700 px-4 py-3 text-xs text-ink-400"><span>Live market overview</span><span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-em-400" />streaming</span></div>{top.length ? top.map((m) => <HeroTickerRow key={m.symbol} symbol={m.symbol} base={m.base} price={m.ticker?.price} change24h={m.ticker?.change24h} quoteVolume={m.ticker?.quoteVolume} />) : <div className="p-6 text-sm text-ink-500">Market feed unavailable right now.</div>}</div></div>
    </div></section>
    <section className="mx-auto max-w-7xl px-5 py-10"><div className="grid gap-5 md:grid-cols-12">
      <div data-reveal className="card p-7 md:col-span-7"><div className="eyebrow">Transaction engine</div><h2 className="mt-3 font-serif text-3xl">One ledger. Every movement.</h2><p className="mt-3 max-w-lg text-sm leading-relaxed text-ink-300">Deposits, trades, bot P&amp;L, NFT purchases, referral commissions and withdrawals are all rows in the same table with idempotency keys and balance snapshots. The frontend can request a movement; it can never set a balance.</p><div className="mt-6 grid grid-cols-3 gap-3 text-xs"><div className="rounded-xl border border-ink-700 p-3"><div className="text-ink-400">Idempotent</div><div className="mt-1 font-medium">Duplicate hashes rejected</div></div><div className="rounded-xl border border-ink-700 p-3"><div className="text-ink-400">Atomic</div><div className="mt-1 font-medium">Row-locked updates</div></div><div className="rounded-xl border border-ink-700 p-3"><div className="text-ink-400">Audited</div><div className="mt-1 font-medium">Every admin action logged</div></div></div></div>
      <div data-reveal className="card p-7 md:col-span-5"><div className="eyebrow text-gold-400">Withdrawal lifecycle</div><ol className="mt-4 space-y-2 text-sm">{['Pending', 'Under review', 'Approved', 'Processing', 'Completed on-chain'].map((s, i) => <li key={s} className="flex items-center gap-3"><span className={cx('num grid h-6 w-6 place-items-center rounded-full border text-[11px]', i === 4 ? 'border-em-500 text-em-300' : 'border-ink-600 text-ink-400')}>{i + 1}</span>{s}</li>)}</ol><p className="mt-4 text-xs text-ink-400">A withdrawal is never shown as complete until the blockchain transaction hash is recorded.</p></div>
      {[{ i: Bot, t: 'Automated strategies', b: 'Grid, DCA, trend and AI-assisted bots marked to live prices. Risk disclosed on every card.', to: '/bots' }, { i: Images, t: 'Curated NFT market', b: 'Three collections with rarity attributes, USDT settlement and resale listings.', to: '/nft' }, { i: Users, t: 'Two-level referrals', b: 'Commissions from verified deposits and trading fees only. Self-referral blocked.', to: '/referral' }].map((f, k) => <Link data-reveal to={f.to} key={f.t} className={cx('card group p-6 transition hover:border-ink-500', k === 0 ? 'md:col-span-5' : k === 1 ? 'md:col-span-4' : 'md:col-span-3')}><f.i size={18} className="text-em-400" /><h3 className="mt-4 font-medium">{f.t}</h3><p className="mt-2 text-sm text-ink-400">{f.b}</p><span className="mt-4 inline-flex items-center gap-1 text-xs text-em-300 feature-link transition">Open <ArrowRight size={12} /></span></Link>)}
    </div></section>
    <section className="mx-auto max-w-7xl px-5 py-10"><div data-reveal className="rounded-2xl border border-gold-500/20 bg-gold-900/20 p-6 text-sm text-gold-300/90"><strong className="font-semibold">Demonstration notice.</strong> This deployment includes clearly labelled demo accounts, simulated bots and sample transactions for evaluation. Real-money features depend on configured blockchain and wallet credentials; see the Help center for integration status.</div></section>
  </main>
}
