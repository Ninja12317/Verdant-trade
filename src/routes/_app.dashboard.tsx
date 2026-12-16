import { Link, createFileRoute } from '@tanstack/react-router'
import { memo, useEffect, useMemo, useState } from 'react'
import { getPortfolio, getPerformance } from '../server/wallet'
import { Stat, Card, fmt, fmtInr, Tabs, Status, fmtDate, Empty, fmtPct, cx, DemoTag } from '../components/ui'
import { LineChart } from '../components/Charts'
import { useLiveTickers, mergeLive, getMarketsClient, useMarketsSnapshot } from '../lib/live'
import { useWorkspace } from '../lib/workspace-store'
import { CurrencySwitcher, useDisplayCurrency } from '../lib/currency'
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
const DashWatchRow = memo(function DashWatchRow({
  symbol,
  base,
  priceText,
  hasPrice,
  change24h,
}: {
  symbol: string
  base: string
  priceText: string
  hasPrice: boolean
  change24h?: number
}) {
  return (
    <Link to="/trade" search={{ symbol }} className="flex items-center justify-between px-5 py-2.5 text-sm hover:bg-ink-800/40">
      <span className="font-medium">{base}<span className="text-ink-500">/USDT</span></span>
      <span className="text-right">
        <span className="num block">{priceText}</span>
        <span className={cx('num text-xs', (change24h ?? 0) >= 0 ? 'text-em-400' : 'text-rose-400')}>{hasPrice ? fmtPct(change24h ?? 0) : ''}</span>
      </span>
    </Link>
  )
})
function SignedDisplay({ amount, from = 'USDT' }: { amount: number; from?: 'USDT' | 'INR' }) {
  const cur = useDisplayCurrency()
  const cls = amount > 0 ? 'text-em-400' : amount < 0 ? 'text-rose-400' : 'text-ink-300'
  return <span className={cx('num', cls)}>{cur.format(amount, from, { signed: true })}</span>
}
function Dash() {
  const { p: initialP, perf: initial, markets: loadedRaw } = Route.useLoaderData(); const loaded = useMarketsSnapshot(loadedRaw); const { me } = Route.useRouteContext(); const ws = useWorkspace(); const cur = useDisplayCurrency(); const [period, setPeriod] = useState<P>('30D'); const [perf, setPerf] = useState(initial)
  const activeRealBots = ws.ready ? ws.bots.filter((b) => b.status === 'running' && !b.isDemo) : null
  const botCapital = activeRealBots ? activeRealBots.reduce((a, b) => a + b.capital + b.pnl, 0) : initialP.botCapital
  const available = ws.userDoc ? ws.getBalance('USDT', 'live') : initialP.available
  const locked = ws.userDoc ? ws.userDoc.locked : initialP.locked
  const availableInr = ws.userDoc ? ws.getBalance('INR', 'live') : initialP.availableInr
  const lockedInr = ws.userDoc ? ws.userDoc.lockedInr : initialP.lockedInr
  const demoBalance = ws.userDoc ? ws.getBalance('USDT', 'demo') : initialP.demoBalance
  const basePositions = useMemo(() => {
    if (!ws.ready) return initialP.positions
    const pxMap = new Map(initialP.positions.map((x) => [x.asset, x.price]))
    return ws.holdings
      .filter((h) => !h.isDemo && h.qty > 0)
      .map((h) => {
        const px = pxMap.get(h.asset) ?? h.avgCost
        return {
          asset: h.asset,
          qty: h.qty,
          avgCost: h.avgCost,
          price: px,
          value: h.qty * px,
          unrealized: (px - h.avgCost) * h.qty,
        }
      })
  }, [ws.ready, ws.holdings, initialP.positions])
  const liveRecent = useMemo(() => {
    if (ws.ready) {
      const realTx = ws.transactions.filter((t) => !t.isDemo).slice(0, 12)
      if (realTx.length > 0 || ws.userDoc) return realTx
    }
    return initialP.recent
  }, [ws.ready, ws.transactions, ws.userDoc, initialP.recent])
  const totalDepositsInr = ws.ready
    ? Math.max(initialP.totalDepositsInr, ws.inrDeposits.filter((d) => d.status === 'confirmed').reduce((a, d) => a + d.amountInr, 0))
    : initialP.totalDepositsInr
  const totalDeposits = ws.ready
    ? Math.max(initialP.totalDeposits, ws.deposits.filter((d) => d.status === 'confirmed').reduce((a, d) => a + d.credited, 0))
    : initialP.totalDeposits
  const totalWithdrawalsInr = ws.ready
    ? Math.max(initialP.totalWithdrawalsInr, ws.inrWithdrawals.filter((w) => w.status === 'completed').reduce((a, w) => a + w.amountInr, 0))
    : initialP.totalWithdrawalsInr
  const totalWithdrawals = ws.ready
    ? Math.max(initialP.totalWithdrawals, ws.withdrawals.filter((w) => w.status === 'completed').reduce((a, w) => a + w.amount, 0))
    : initialP.totalWithdrawals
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
    positions: basePositions,
    recent: liveRecent,
    totalDeposits,
    totalDepositsInr,
    totalWithdrawals,
    totalWithdrawalsInr,
    invested: basePositions.reduce((a, x) => a + x.value, 0) + botCapital,
    total: available + locked + basePositions.reduce((a, x) => a + x.value, 0) + botCapital + initialP.nftValue,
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
  const unrealized = positions.reduce((a, x) => a + x.unrealized, 0); const posValue = positions.reduce((a, x) => a + x.value, 0)
  const inrAsUsdt = (p.availableInr + p.lockedInr) / cur.inrRate
  const availableInrAsUsdt = p.availableInr / cur.inrRate
  const totalCryptoUsdt = p.available + p.locked + posValue + p.botCapital + p.nftValue
  const combinedTotalUsdt = totalCryptoUsdt + inrAsUsdt
  const combinedAvailUsdt = p.available + availableInrAsUsdt
  const combinedLockedUsdt = p.locked + p.lockedInr / cur.inrRate
  const totalDepositsCombinedUsdt = p.totalDeposits + p.totalDepositsInr / cur.inrRate
  const totalWithdrawalsCombinedUsdt = p.totalWithdrawals + p.totalWithdrawalsInr / cur.inrRate
  const chartPoints = useMemo(() => perf.map((pt) => ({ ...pt, v: +cur.convert(pt.v, 'USDT').toFixed(2) })), [perf, cur])
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ink-800 bg-ink-950/70 px-4 py-3">
      <div>
        <div className="text-sm font-medium text-ink-100">Portfolio summary <span className="ml-1.5 text-xs font-normal text-ink-400">· Real-time synced</span></div>
        <div className="text-xs text-ink-500">1 USDT = {fmtInr(cur.inrRate, 2)} {cur.inrLive ? '· live quote' : '· reference rate'}</div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-ink-400">Display currency</span>
        <CurrencySwitcher />
      </div>
    </div>
    {!me.emailVerified && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gold-500/25 bg-gold-900/40 px-4 py-3 text-sm text-gold-300"><span>Verify your email to unlock deposits and real trading. Your demo balance is active meanwhile.</span><Link to="/profile" className="btn btn-gold btn-sm">Verify now</Link></div>}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Stat accent="em" label={`Total balance (${cur.currency})`} value={cur.format(combinedTotalUsdt, 'USDT')} sub={<>Tier <span className="text-gold-300">{p.tier}</span> · {p.points.toLocaleString()} pts · INR {fmtInr(p.availableInr + p.lockedInr, 2)}</>} className="rise" />
      <Stat label={`Available (${cur.currency})`} value={cur.format(combinedAvailUsdt, 'USDT')} sub={<>USDT {fmt(p.available)} · INR <span className="text-gold-300">{fmtInr(p.availableInr, 2)}</span>{combinedLockedUsdt > 0 ? ` · ${cur.format(combinedLockedUsdt, 'USDT')} locked` : ''}</>} className="rise d1" />
      <Stat label="Invested" value={cur.format(p.botCapital + posValue, 'USDT')} sub={`${positions.length} positions · ${p.activeBots} active bots`} className="rise d2" />
      <Stat label={`Total P&L (${cur.currency})`} value={<SignedDisplay amount={p.realized + unrealized} />} sub={<>Realized <SignedDisplay amount={p.realized} /> · Unrealized <SignedDisplay amount={unrealized} /></>} className="rise d3" />
    </div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <Stat label="Today's earnings" value={<SignedDisplay amount={p.today} />} />
      <Stat label="Total deposits" value={cur.format(totalDepositsCombinedUsdt, 'USDT')} sub={p.totalDepositsInr > 0 || p.totalDeposits > 0 ? `${fmtInr(p.totalDepositsInr, 0)} · ${fmt(p.totalDeposits, 2)} USDT` : undefined} />
      <Stat label="Total withdrawals" value={cur.format(totalWithdrawalsCombinedUsdt, 'USDT')} sub={p.totalWithdrawalsInr > 0 || p.totalWithdrawals > 0 ? `${fmtInr(p.totalWithdrawalsInr, 0)} · ${fmt(p.totalWithdrawals, 2)} USDT` : undefined} />
      <Stat label="Referral earnings" value={cur.format(p.referralEarnings, 'USDT')} accent="gold" />
      <Stat label="NFT holdings" value={`${p.nftCount} · ${cur.format(p.nftValue, 'USDT')}`} />
    </div>
    <div className="grid gap-3 lg:grid-cols-3">
      <Card className="lg:col-span-2" title={`Portfolio performance (${cur.currency})`} right={<Tabs small value={period} onChange={setPeriod} tabs={(['24H', '7D', '30D', '90D', 'ALL'] as P[]).map((x) => ({ id: x, label: x }))} />}><LineChart points={chartPoints} /><p className="mt-3 text-xs text-ink-500">Available equity reconstructed from ledger snapshots and converted at 1 USDT = {fmtInr(cur.inrRate, 2)}. Real account only; demo activity is excluded.</p></Card>
      <Card title="Demo account" right={<DemoTag />}><div className="num text-2xl">{cur.format(p.demoBalance, 'USDT')}</div><div className="mt-1 text-xs text-ink-500">{fmt(p.demoBalance)} virtual USDT</div><p className="mt-2 text-xs text-ink-400">Practice with live prices. Nothing here is real money and it never mixes with your real ledger.</p><Link to="/trade" search={{ symbol: 'BTCUSDT', demo: true }} className="btn btn-ghost btn-sm mt-4">Open demo terminal</Link>
        <div className="mt-6 text-xs text-ink-400">Active investment plans</div>{p.activeBots ? <div className="mt-1 text-sm">{p.activeBots} bots · {cur.format(p.botCapital, 'USDT')} allocated</div> : <div className="mt-1 text-sm text-ink-300">None running. <Link to="/bots" className="text-em-300">Browse strategies</Link></div>}</Card>
    </div>
    <div className="grid gap-3 lg:grid-cols-3">
      <Card className="lg:col-span-2" title="Recent transactions" right={<Link to="/history" className="text-xs text-em-300">Full ledger</Link>} pad={false}>{p.recent.length ? <div className="overflow-x-auto"><table className="tbl"><thead><tr><th>Time</th><th>Type</th><th className="text-right">Amount</th><th className="text-right">Balance</th><th>Status</th></tr></thead><tbody>{p.recent.map((t) => { const unit = t.currency === 'INR' ? 'INR' : 'USDT'; return <tr key={t.id}><td className="text-ink-400">{fmtDate(t.createdAt)}</td><td className="capitalize">{t.type.replace(/_/g, ' ')}</td><td className="text-right"><SignedDisplay amount={t.amount} from={unit} /></td><td className="num text-right text-ink-300">{cur.format(t.balanceAfter, unit)}</td><td><Status s={t.status} /></td></tr> })}</tbody></table></div> : <Empty title="No transactions yet" body="Your first deposit will appear here after confirmation." action={<Link to="/deposit" search={{ rail: 'inr' }} className="btn btn-primary btn-sm">Deposit INR</Link>} />}</Card>
      <Card title="Live market" right={<span className="flex items-center gap-2"><span className="flex items-center gap-1.5 text-[11px] text-ink-500"><span className={cx('h-1.5 w-1.5 rounded-full', Object.keys(live).length ? 'animate-pulse bg-em-400' : 'bg-ink-600')} />live</span><Link to="/markets" className="text-xs text-em-300">All markets</Link></span>} pad={false}><div className="divide-y divide-ink-800">{markets.slice(0, 7).map((m) => <DashWatchRow key={m.symbol} symbol={m.symbol} base={m.base} priceText={m.ticker?.price ? cur.formatPrice(m.ticker.price) : '—'} hasPrice={Boolean(m.ticker?.price)} change24h={m.ticker?.change24h} />)}</div></Card>
    </div>
    {positions.length > 0 && <Card title={`Portfolio allocation (${cur.currency})`} pad={false}><div className="overflow-x-auto"><table className="tbl"><thead><tr><th>Asset</th><th className="text-right">Qty</th><th className="text-right">Avg cost</th><th className="text-right">Mark</th><th className="text-right">Value</th><th className="text-right">Unrealized</th></tr></thead><tbody>{positions.map((x) => <tr key={x.asset}><td className="font-medium">{x.asset}</td><td className="num text-right">{fmt(x.qty, 6)}</td><td className="num text-right">{cur.formatPrice(x.avgCost)}</td><td className="num text-right">{cur.formatPrice(x.price)}</td><td className="num text-right">{cur.format(x.value, 'USDT')}</td><td className="text-right"><SignedDisplay amount={x.unrealized} /></td></tr>)}</tbody></table></div></Card>}
  </div>
}
