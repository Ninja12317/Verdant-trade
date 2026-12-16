import { Link, createFileRoute } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { ArrowLeftRight } from 'lucide-react'
import { getPortfolio, convertCurrency } from '../server/wallet'
import { convertQuote, type Currency } from '../lib/convert'
import { useLiveInrQuote } from '../lib/live'
import { useWorkspace } from '../lib/workspace-store'
import { CurrencySwitcher, useDisplayCurrency } from '../lib/currency'
import { Stat, Card, Field, fmt, fmtInr, DemoTag, RiskNote, useAction, cx } from '../components/ui'
export const Route = createFileRoute('/_app/wallet')({ loader: () => getPortfolio(), component: WalletPage })
type Portfolio = Awaited<ReturnType<typeof getPortfolio>>
function WalletSigned({ amount, from = 'USDT' }: { amount: number; from?: 'USDT' | 'INR' }) {
  const cur = useDisplayCurrency()
  const cls = amount > 0 ? 'text-em-400' : amount < 0 ? 'text-rose-400' : 'text-ink-300'
  return <span className={cx('num', cls)}>{cur.format(amount, from, { signed: true })}</span>
}
function WalletPage() {
  const initialP = Route.useLoaderData()
  const ws = useWorkspace()
  const cur = useDisplayCurrency()
  const activeRealBots = ws.ready ? ws.bots.filter((b) => b.status === 'running' && !b.isDemo) : null
  const botCapital = activeRealBots ? activeRealBots.reduce((a, b) => a + b.capital + b.pnl, 0) : initialP.botCapital
  const available = ws.userDoc ? ws.getBalance('USDT', 'live') : initialP.available
  const locked = ws.userDoc ? ws.userDoc.locked : initialP.locked
  const availableInr = ws.userDoc ? ws.getBalance('INR', 'live') : initialP.availableInr
  const lockedInr = ws.userDoc ? ws.userDoc.lockedInr : initialP.lockedInr
  const demoBalance = ws.userDoc ? ws.getBalance('USDT', 'demo') : initialP.demoBalance
  const livePositions = useMemo(() => {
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
  const posValue = livePositions.reduce((a, x) => a + x.value, 0)
  const p = {
    ...initialP,
    available,
    locked,
    availableInr,
    lockedInr,
    demoBalance,
    botCapital,
    positions: livePositions,
    invested: posValue + botCapital,
    total: available + locked + posValue + botCapital + initialP.nftValue,
  }
  const combinedTotalUsdt = p.total + (p.availableInr + p.lockedInr) / cur.inrRate
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-ink-800 bg-ink-950/70 px-4 py-2.5">
      <span className="text-xs text-ink-400">Live balances update instantaneously · Display currency</span>
      <CurrencySwitcher />
    </div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Stat accent="em" label="Available USDT" value={cur.format(p.available, 'USDT')} sub={`${fmt(p.available)} USDT${p.locked > 0 ? ` · ${fmt(p.locked)} locked` : ''}`} />
      <Stat accent="gold" label="Available INR" value={cur.format(p.availableInr, 'INR')} sub={`${fmtInr(p.availableInr, 2)}${p.lockedInr > 0 ? ` · ${fmtInr(p.lockedInr, 2)} locked` : ''}`} />
      <Stat label={`In positions & bots (${cur.currency})`} value={cur.format(p.invested, 'USDT')} />
      <Stat label={`Total portfolio (${cur.currency})`} value={cur.format(combinedTotalUsdt, 'USDT')} sub={`${fmt(p.total)} USDT crypto + ${fmtInr(p.availableInr + p.lockedInr, 2)} INR`} />
    </div>
    <div className="flex flex-wrap gap-2"><Link to="/deposit" search={{}} className="btn btn-primary">Deposit</Link><Link to="/withdraw" search={{}} className="btn btn-ghost">Withdraw</Link><Link to="/trade" search={{}} className="btn btn-ghost">Trade</Link><Link to="/history" search={{}} className="btn btn-ghost">Ledger</Link></div>
    <div className="grid gap-3 lg:grid-cols-2">
      <Card title={`Balances (${cur.currency})`} pad={false}><div className="overflow-x-auto"><table className="tbl"><thead><tr><th>Asset</th><th className="text-right">Available</th><th className="text-right">Locked</th><th className="text-right">Mark</th><th className="text-right">Value</th><th className="text-right">P&L</th></tr></thead><tbody>
        <tr><td className="font-medium">USDT</td><td className="num text-right">{fmt(p.available)}</td><td className="num text-right text-ink-400">{fmt(p.locked)}</td><td className="num text-right">{cur.formatPrice(1)}</td><td className="num text-right">{cur.format(p.available + p.locked, 'USDT')}</td><td className="text-right text-ink-500">—</td></tr>
        <tr><td className="font-medium">INR <span className="pill ml-1 bg-gold-900 text-gold-300">₹</span></td><td className="num text-right">{fmtInr(p.availableInr, 2)}</td><td className="num text-right text-ink-400">{fmtInr(p.lockedInr, 2)}</td><td className="num text-right text-ink-400">1 / {fmt(cur.inrRate, 2)}</td><td className="num text-right">{cur.format(p.availableInr + p.lockedInr, 'INR')}</td><td className="text-right text-ink-500">—</td></tr>
        {p.positions.map((x) => <tr key={x.asset}><td className="font-medium">{x.asset}</td><td className="num text-right">{fmt(x.qty, 6)}</td><td className="num text-right text-ink-400">—</td><td className="num text-right">{cur.formatPrice(x.price)}</td><td className="num text-right">{cur.format(x.value, 'USDT')}</td><td className="text-right"><WalletSigned amount={x.unrealized} /></td></tr>)}
      </tbody></table></div><p className="px-5 py-3 text-xs text-ink-500">USDT and INR are held in their own ledgers; values above convert to {cur.currency} at 1 USDT = {fmtInr(cur.inrRate, 2)}.</p></Card>
      <Convert p={p} />
    </div>
    <Card title="Demo wallet" right={<DemoTag />}><div className="num text-2xl">{cur.format(p.demoBalance, 'USDT')}</div><div className="mt-1 text-xs text-ink-500">{fmt(p.demoBalance)} virtual USDT</div><p className="mt-2 text-xs text-ink-400">Separate from real funds. Cannot be deposited to, withdrawn, or converted.</p></Card>
  </div>
}
function Convert({ p }: { p: Portfolio }) {
  const { run, busy } = useAction(); const { me } = Route.useRouteContext()
  const [from, setFrom] = useState<Currency>('INR'); const [amount, setAmount] = useState('')
  const liveQuote = useLiveInrQuote(p.convert.rate, p.convert.live)
  const c = { ...p.convert, rate: +liveQuote.rate.toFixed(4), live: liveQuote.live }
  const amt = +amount || 0; const q = convertQuote(from, amt, c.rate, c.feePct)
  const available = from === 'INR' ? p.availableInr : p.available; const min = from === 'INR' ? c.minInr : c.minUsdt
  const money = (cur: Currency, n: number) => (cur === 'INR' ? fmtInr(n, 2) : `${fmt(n, 4)} USDT`)
  const ok = amt >= min && amt <= available + 1e-8 && q.receive > 0 && me.emailVerified && c.enabled
  const submit = async () => { const r = await run(() => convertCurrency({ data: { from, amount: amt } }), 'Conversion completed'); if (r) setAmount('') }
  return <Card title={<span className="flex items-center gap-2"><ArrowLeftRight size={15} className="text-em-300" />Convert INR ⇄ USDT</span>} right={<span className="flex items-center gap-1.5 text-xs text-ink-400"><span className={cx('h-1.5 w-1.5 rounded-full', c.live ? 'animate-pulse bg-em-400' : 'bg-gold-400')} />1 USDT = {fmtInr(c.rate, 2)}{c.live ? '' : ' (reference)'}</span>}>
    <div className="grid grid-cols-2 gap-2">{(['INR', 'USDT'] as Currency[]).map((cur) => <button key={cur} onClick={() => { setFrom(cur); setAmount('') }} className={cx('rounded-xl border p-3 text-left text-sm', from === cur ? 'border-em-600 bg-em-900/40' : 'border-ink-700 hover:border-ink-500')}><div className="font-medium">{cur === 'INR' ? '₹ INR → USDT' : 'USDT → ₹ INR'}</div><div className="mt-1 text-xs text-ink-400">Available {cur === 'INR' ? fmtInr(p.availableInr, 2) : `${fmt(p.available)} USDT`}</div></button>)}</div>
    <div className="mt-4"><Field label={`Amount to convert (${from})`} hint={`Minimum ${money(from, min)} · Fee ${c.feePct}% charged on the amount converted`}><div className="relative">{from === 'INR' && <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400">₹</span>}<input className={cx('input num', from === 'INR' && 'pl-7')} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} /><button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md border border-ink-700 px-2 py-0.5 text-xs text-ink-300 hover:border-ink-500" onClick={() => setAmount(String(from === 'INR' ? Math.floor(available * 100) / 100 : Math.floor(available * 1e4) / 1e4))}>Max</button></div></Field></div>
    <div className="mt-4 space-y-1 rounded-xl bg-ink-900 p-4 text-xs text-ink-400"><div className="flex justify-between"><span>You convert</span><span className="num text-ink-200">{money(from, q.amount)}</span></div><div className="flex justify-between"><span>Conversion fee ({c.feePct}%)</span><span className="num text-ink-200">− {money(from, q.fee)}</span></div><div className="flex justify-between"><span>Rate</span><span className="num text-ink-200">1 USDT = {fmtInr(c.rate, 2)}</span></div><div className="flex justify-between border-t border-ink-700 pt-1 text-sm"><span className="text-ink-300">You receive</span><span className="num text-em-300">{money(q.to, q.receive)}</span></div></div>
    {!me.emailVerified && <p className="mt-3 text-xs text-gold-300">Verify your email before converting.</p>}
    <button className="btn btn-primary mt-4 w-full" disabled={busy || !ok} onClick={submit}>{busy ? 'Converting…' : `Convert ${from} to ${q.to}`}</button>
    <RiskNote>Conversion is optional and immediate at the live USDT/INR market rate shown above. The {c.feePct}% fee is deducted from the amount you convert and both legs appear in your ledger. Converting is the only way value moves between your INR and USDT balances.</RiskNote>
  </Card>
}
