import { Link, createFileRoute } from '@tanstack/react-router'
import { memo, useEffect, useState } from 'react'
import { getPortfolio, getPerformance } from '../server/wallet'
import { Stat, Card, fmt, fmtUsd, fmtInr, Sign, Tabs, Status, fmtDate, Empty, fmtPx, fmtPct, cx, DemoTag } from '../components/ui'
import { LineChart } from '../components/Charts'
import { useLiveTickers, mergeLive, getMarketsClient, useMarketsSnapshot } from '../lib/live'
import { useWorkspace } from '../lib/workspace-store'
export const Route = createFileRoute('/_app/dashboard')({
  loader: async () => {
    const [p, perf, markets] = await Promise.all([
      getPortfolio(),
      getPerformance({ data: { period: '30D' } }),
      getMarketsClient({ nonBlocking: true }),
    ])
    return { p, perf, markets }
  },
  component: Dash,
})
type P = '24H' | '7D' | '30D' | '90D' | 'ALL'
const DashWatchRow = memo(function DashWatchRow({ symbol, base, price, change24h }: { symbol: string; base: string; price?: number; change24h?: number }) {
  return (
    <Link to="/trade" search={{ symbol }} className="flex items-center justify-between px-5 py-2.5 text-sm hover:bg-ink-800/40">
      <span className="font-medium">{base}<span className="text-ink-500">/USDT</span></span>
      <span className="text-right">
        <span className="num block">{price ? fmtPx(price) : '—'}</span>
        <span className={cx('num text-xs', (change24h ?? 0) >= 0 ? 'text-em-400' : 'text-rose-400')}>{price ? fmtPct(change24h ?? 0) : ''}</span>
      </span>
    </Link>
  )
})
function Dash() {
  const { p: initialP, perf: initial, markets: loadedRaw } = Route.useLoaderData(); const loaded = useMarketsSnapshot(loadedRaw); const { me } = Route.useRouteContext(); const ws = useWorkspace(); const [period, setPeriod] = useState<P>('30D'); const [perf, setPerf] = useState(initial)
  const activeRealBots = ws.ready ? ws.bots.filter((b) => b.status === 'running' && !b.isDemo) : null
  const botCapital = activeRealBots ? activeRealBots.reduce((a, b) => a + b.capital + b.pnl, 0) : initialP.botCapital
  const available = ws.userDoc ? ws.getBalance('USDT', 'live') : initialP.available
  const locked = ws.userDoc ? ws.userDoc.locked : initialP.locked
  const availableInr = ws.userDoc ? ws.getBalance('INR', 'live') : initialP.availableInr
  const lockedInr = ws.userDoc ? ws.userDoc.lockedInr : initialP.lockedInr
  const demoBalance = ws.userDoc ? ws.getBalance('USDT', 'demo') : initialP.demoBalance
  const p = {
    ...initialP,
    available,
    locked,
    availableInr,
    lockedInr,
    demoBalance,
    tier: ws.userDoc?.tier ?? initialP.tier,
    points: ws.userDoc?.loyaltyPoints ?? initialP.points,
    activeBots: activeRealBots ? activeRealBots.length : initialP.activeBots,
    botCapital,
    invested: initialP.positions.reduce((a, x) => a + x.value, 0) + botCapital,
    total: available + locked + initialP.positions.reduce((a, x) => a + x.value, 0) + botCapital + initialP.nftValue,
  }
  useEffect(() => {
    if (period === '30D') {
      setPerf(initial)
      return
    }
    getPerformance({ data: { period } }).then(setPerf).catch(() => {})
  }, [period, initial])
  const live = useLiveTickers([...loaded.slice(0, 7).map((m) => m.symbol), ...p.positions.map((x) => `${x.asset}USDT`)])
  const markets = mergeLive(loaded, live)
  const positions = p.positions.map((x) => { const px = live[`${x.asset}USDT`]?.price ?? x.price; return { ...x, price: px, value: x.qty * px, unrealized: (px - x.avgCost) * x.qty } })
  const unrealized = positions.reduce((a, x) => a + x.unrealized, 0); const posValue = positions.reduce((a, x) => a + x.value, 0); const total = p.total - p.positions.reduce((a, x) => a + x.value, 0) + posValue
  return <div className="space-y-5">
    {!me.emailVerified && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gold-500/25 bg-gold-900/40 px-4 py-3 text-sm text-gold-300"><span>Verify your email to unlock deposits and real trading. Your demo balance is active meanwhile.</span><Link to="/profile" className="btn btn-gold btn-sm">Verify now</Link></div>}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Stat accent="em" label="Total in USDT" value={fmtUsd(total)} sub={<>Tier <span className="text-gold-300">{p.tier}</span> · {p.points.toLocaleString()} points{p.availableInr + p.lockedInr > 0 ? <> · rupees not included</> : null}</>} className="rise" />
      <Stat label="Available USDT" value={fmt(p.available)} sub={<>{p.locked > 0 ? `${fmt(p.locked)} locked · ` : ''}INR balance <span className="text-gold-300">{fmtInr(p.availableInr, 2)}</span>{p.lockedInr > 0 ? ` (${fmtInr(p.lockedInr, 2)} locked)` : ''} · kept in rupees</>} className="rise d1" />
      <Stat label="Invested" value={fmtUsd(p.botCapital + posValue)} sub={`${positions.length} positions · ${p.activeBots} active bots`} className="rise d2" />
      <Stat label="Total P&L" value={<Sign n={p.realized + unrealized} suffix=" USDT" />} sub={<>Realized <Sign n={p.realized} /> · Unrealized <Sign n={unrealized} /></>} className="rise d3" />
    </div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5"><Stat label="Today's earnings" value={<Sign n={p.today} />} /><Stat label="Total deposits" value={`${fmt(p.totalDeposits)} USDT`} sub={p.totalDepositsInr > 0 ? `+ ${fmtInr(p.totalDepositsInr, 2)} in rupees` : undefined} /><Stat label="Total withdrawals" value={`${fmt(p.totalWithdrawals)} USDT`} sub={p.totalWithdrawalsInr > 0 ? `+ ${fmtInr(p.totalWithdrawalsInr, 2)} in rupees` : undefined} /><Stat label="Referral earnings" value={fmt(p.referralEarnings, 4)} accent="gold" /><Stat label="NFT holdings" value={`${p.nftCount} · ${fmt(p.nftValue, 0)} USDT`} /></div>
    <div className="grid gap-3 lg:grid-cols-3">
      <Card className="lg:col-span-2" title="Portfolio performance" right={<Tabs small value={period} onChange={setPeriod} tabs={(['24H', '7D', '30D', '90D', 'ALL'] as P[]).map((x) => ({ id: x, label: x }))} />}><LineChart points={perf} /><p className="mt-3 text-xs text-ink-500">Available USDT balance reconstructed from ledger snapshots. Real account only; demo activity is excluded.</p></Card>
      <Card title="Demo account" right={<DemoTag />}><div className="num text-2xl">{fmt(p.demoBalance)} <span className="text-sm text-ink-400">virtual USDT</span></div><p className="mt-2 text-xs text-ink-400">Practice with live prices. Nothing here is real money and it never mixes with your real ledger.</p><Link to="/trade" search={{ symbol: 'BTCUSDT', demo: true }} className="btn btn-ghost btn-sm mt-4">Open demo terminal</Link>
        <div className="mt-6 text-xs text-ink-400">Active investment plans</div>{p.activeBots ? <div className="mt-1 text-sm">{p.activeBots} bots · {fmt(p.botCapital)} USDT allocated</div> : <div className="mt-1 text-sm text-ink-300">None running. <Link to="/bots" className="text-em-300">Browse strategies</Link></div>}</Card>
    </div>
    <div className="grid gap-3 lg:grid-cols-3">
      <Card className="lg:col-span-2" title="Recent transactions" right={<Link to="/history" className="text-xs text-em-300">Full ledger</Link>} pad={false}>{p.recent.length ? <div className="overflow-x-auto"><table className="tbl"><thead><tr><th>Time</th><th>Type</th><th className="text-right">Amount</th><th className="text-right">Balance</th><th>Status</th></tr></thead><tbody>{p.recent.map((t) => <tr key={t.id}><td className="text-ink-400">{fmtDate(t.createdAt)}</td><td className="capitalize">{t.type.replace(/_/g, ' ')}</td><td className="text-right"><Sign n={t.amount} prefix={t.currency === 'INR' ? '₹' : ''} suffix={t.currency === 'INR' ? '' : ' USDT'} /></td><td className="num text-right text-ink-300">{t.currency === 'INR' ? fmtInr(t.balanceAfter, 2) : fmt(t.balanceAfter)}</td><td><Status s={t.status} /></td></tr>)}</tbody></table></div> : <Empty title="No transactions yet" body="Your first deposit will appear here after confirmation." action={<Link to="/deposit" search={{ rail: 'inr' }} className="btn btn-primary btn-sm">Deposit INR</Link>} />}</Card>
      <Card title="Live market" right={<span className="flex items-center gap-2"><span className="flex items-center gap-1.5 text-[11px] text-ink-500"><span className={cx('h-1.5 w-1.5 rounded-full', Object.keys(live).length ? 'animate-pulse bg-em-400' : 'bg-ink-600')} />live</span><Link to="/markets" className="text-xs text-em-300">All markets</Link></span>} pad={false}><div className="divide-y divide-ink-800">{markets.slice(0, 7).map((m) => <DashWatchRow key={m.symbol} symbol={m.symbol} base={m.base} price={m.ticker?.price} change24h={m.ticker?.change24h} />)}</div></Card>
    </div>
    {positions.length > 0 && <Card title="Portfolio allocation" pad={false}><div className="overflow-x-auto"><table className="tbl"><thead><tr><th>Asset</th><th className="text-right">Qty</th><th className="text-right">Avg cost</th><th className="text-right">Mark</th><th className="text-right">Value</th><th className="text-right">Unrealized</th></tr></thead><tbody>{positions.map((x) => <tr key={x.asset}><td className="font-medium">{x.asset}</td><td className="num text-right">{fmt(x.qty, 6)}</td><td className="num text-right">{fmtPx(x.avgCost)}</td><td className="num text-right">{fmtPx(x.price)}</td><td className="num text-right">{fmt(x.value)}</td><td className="text-right"><Sign n={x.unrealized} /></td></tr>)}</tbody></table></div></Card>}
  </div>
}
