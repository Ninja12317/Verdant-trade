import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { memo, useEffect, useMemo, useState } from 'react'
import { z } from 'zod'
import { getKlines, getDepth, getRecentTrades } from '../server/market'
import { getTradingState, placeOrder, cancelOrder } from '../server/trading'
import { TIERS } from '../lib/catalog'
import { useWorkspace } from '../lib/workspace-store'
import { CandleChart, type Candle } from '../components/Charts'
import { fmt, fmtPx, fmtPct, cx, Tabs, Status, useAction, Empty, DemoTag, fmtDate, RiskNote } from '../components/ui'
import { useLiveTickers, useLiveKline, mergeLive, getMarketsClient, useMarketsSnapshot } from '../lib/live'
import { useVerdantPageContext } from '../components/VerdantAI'

export const Route = createFileRoute('/_public/trade')({
  validateSearch: z.object({ symbol: z.string().regex(/^[A-Z]{5,12}$/).optional().catch(undefined), demo: z.boolean().optional() }),
  loaderDeps: ({ search }) => ({ symbol: search.symbol ?? 'BTCUSDT' }),
  loader: async ({ deps }) => {
    const [markets, klines] = await Promise.all([
      getMarketsClient(),
      getKlines({ data: { symbol: deps.symbol, interval: '1h', limit: 300 } }).catch(() => [] as Candle[]),
    ])
    return { markets, klines }
  },
  component: Trade,
})
type TState = Awaited<ReturnType<typeof getTradingState>>

const OrderBookPanel = memo(function OrderBookPanel({
  depth,
  recent,
  px,
}: {
  depth: { bids: [number, number][]; asks: [number, number][] } | null
  recent: Array<{ price: number; qty: number; time: number; sell: boolean }>
  px: number
}) {
  const maxAsk = useMemo(() => (depth ? Math.max(1e-9, ...depth.asks.map((a) => a[1])) : 1), [depth])
  const maxBid = useMemo(() => (depth ? Math.max(1e-9, ...depth.bids.map((a) => a[1])) : 1), [depth])
  return (
    <div className="card p-0 lg:col-span-3 xl:col-span-2">
      <div className="border-b border-ink-700 px-3 py-2 text-xs text-ink-400">Order book</div>
      <div className="num px-3 py-2 text-xs">
        {depth ? (
          <>
            {[...depth.asks]
              .reverse()
              .slice(0, 10)
              .map(([p, q], i) => (
                <div key={i} className="relative flex justify-between py-0.5 text-rose-400">
                  <span
                    className="absolute inset-y-0 right-0 rounded-l bg-rose-900/55"
                    style={{ width: `${Math.min(100, (q * 100) / maxAsk)}%` }}
                  />
                  <span className="relative">{fmtPx(p)}</span>
                  <span className="relative text-ink-300">{fmt(q, 4)}</span>
                </div>
              ))}
            <div className="my-1 border-y border-ink-700 py-1.5 text-center text-sm text-ink-100">{fmtPx(px)}</div>
            {depth.bids.slice(0, 10).map(([p, q], i) => (
              <div key={i} className="relative flex justify-between py-0.5 text-em-400">
                <span
                  className="absolute inset-y-0 right-0 rounded-l bg-em-900/60"
                  style={{ width: `${Math.min(100, (q * 100) / maxBid)}%` }}
                />
                <span className="relative">{fmtPx(p)}</span>
                <span className="relative text-ink-300">{fmt(q, 4)}</span>
              </div>
            ))}
          </>
        ) : (
          <div className="py-10 text-center text-ink-500">Loading…</div>
        )}
      </div>
      <div className="border-t border-ink-700 px-3 py-2 text-xs text-ink-400">Recent trades</div>
      <div className="num max-h-48 overflow-y-auto px-3 pb-2 text-xs">
        {recent.map((t, i) => (
          <div key={i} className="flex justify-between py-0.5">
            <span className={t.sell ? 'text-rose-400' : 'text-em-400'}>{fmtPx(t.price)}</span>
            <span className="text-ink-300">{fmt(t.qty, 4)}</span>
            <span className="text-ink-500">{new Date(t.time).toLocaleTimeString('en-GB')}</span>
          </div>
        ))}
      </div>
    </div>
  )
})

function Trade() {
  const { markets: loadedRaw, klines: initialK } = Route.useLoaderData(); const loaded = useMarketsSnapshot(loadedRaw); const { symbol: symQ, demo: demoQ } = Route.useSearch(); const symbol = symQ ?? 'BTCUSDT'; const { me } = Route.useRouteContext(); const router = useRouter()
  const ws = useWorkspace()
  useEffect(() => {
    if (me && demoQ !== undefined && (demoQ ? 'demo' : 'live') !== ws.tradingMode) {
      ws.setTradingMode(demoQ ? 'demo' : 'live')
    }
  }, [me, demoQ])
  const demo = demoQ ?? ws.isDemo
  const [interval, setIv] = useState<'1m' | '5m' | '15m' | '1h' | '4h' | '1d'>('1h'); const [klines, setK] = useState(initialK)
  const liveMap = useLiveTickers(loaded.map((x) => x.symbol)); const markets = useMemo(() => mergeLive(loaded, liveMap), [loaded, liveMap]); const liveK = useLiveKline(symbol, interval)
  const [depth, setDepth] = useState<{ bids: [number, number][]; asks: [number, number][] } | null>(null); const [recent, setRecent] = useState<Array<{ price: number; qty: number; time: number; sell: boolean }>>([])
  const [state, setState] = useState<TState | null>(null); const { run, busy } = useAction()
  const [side, setSide] = useState<'buy' | 'sell'>('buy'); const [type, setType] = useState<'market' | 'limit'>('market'); const [qty, setQty] = useState(''); const [price, setPrice] = useState(''); const [tab, setTab] = useState<'open' | 'history' | 'trades' | 'positions'>('open')
  const m = markets.find((x) => x.symbol === symbol); const base = m?.base ?? symbol.replace('USDT', '')
  useEffect(() => { setK(initialK) }, [initialK])
  useEffect(() => { if (interval === '1h') return; getKlines({ data: { symbol, interval, limit: 300 } }).then(setK).catch(() => {}) }, [interval, symbol])
  useEffect(() => { // order book + tape refresh (prices themselves stream over WebSocket)
    const tick = () => { getDepth({ data: { symbol } }).then(setDepth).catch(() => {}); getRecentTrades({ data: { symbol } }).then(setRecent).catch(() => {}) }
    tick(); const poll = setInterval(tick, 2500)
    return () => clearInterval(poll)
  }, [symbol])
  // When a streamed candle closes, pull the fresh history so the next bar starts from server truth.
  useEffect(() => { if (liveK?.closed) getKlines({ data: { symbol, interval, limit: 300 } }).then(setK).catch(() => {}) }, [liveK?.closed, liveK?.time])
  useEffect(() => { if (me && !ws.ready) getTradingState({ data: { symbol, demo } }).then(setState).catch(() => {}) }, [symbol, demo, me?.id, ws.ready])
  const px = m?.ticker?.price ?? 0; const effPx = type === 'limit' && +price ? +price : px
  const activeTier = ws.userDoc?.tier ?? me?.tier
  const tierDisc = TIERS.find((t) => t.name === activeTier)?.feeDiscount ?? 0
  const feeRateVal = m ? m.takerFee * (1 - tierDisc / 100) : (state?.feeRate ?? 0.1)
  const quoteAvail = ws.userDoc ? ws.getBalance('USDT', demo) : (state?.quote ?? 0)
  const baseAvail = ws.userDoc ? ws.getBalance(base, demo) : (state?.base?.qty ?? 0)
  const notional = (+qty || 0) * effPx; const fee = notional * (feeRateVal / 100)
  const setPctQty = (p: number) => {
    const raw = side === 'buy'
      ? (effPx ? (quoteAvail * p) / (effPx * (1 + feeRateVal / 100)) : 0)
      : baseAvail * p
    const floored = Math.floor(Math.max(0, raw) * 1e6) / 1e6
    setQty(floored > 0 ? floored.toFixed(6) : '')
  }
  const submit = async () => { const r = await run(() => placeOrder({ data: { symbol, side, type, qty: +qty, price: type === 'limit' ? +price : undefined, demo } }), undefined); if (r) setQty('') }
  const candles = useMemo(() => klines, [klines])
  const openOrders = ws.ready ? ws.orders.filter((o) => o.isDemo === demo && o.status === 'open') : (state?.open ?? [])
  const orderHistory = ws.ready ? ws.orders.filter((o) => o.isDemo === demo && o.status !== 'open').slice(0, 30) : (state?.history ?? [])
  const tradeHistory = ws.ready ? ws.trades.filter((t) => t.isDemo === demo).slice(0, 30) : (state?.trades ?? [])
  const pos = ws.ready ? ws.holdings.filter((h) => h.isDemo === demo && h.qty > 0) : (state?.holdings ?? [])
  const lastCandle = candles[candles.length - 1]
  const firstCandle = candles[0]
  const candleSummary = lastCandle && firstCandle
    ? {
        interval,
        close: lastCandle.close,
        high: Math.max(...candles.map((c) => c.high)),
        low: Math.min(...candles.map((c) => c.low)),
        changePct: firstCandle.open ? ((lastCandle.close - firstCandle.open) / firstCandle.open) * 100 : 0,
      }
    : undefined
  useVerdantPageContext({
    activeSymbol: symbol,
    tradeDraft: {
      symbol,
      demo,
      side,
      type,
      qty,
      limitPrice: price,
      marketPrice: px,
      feeRate: feeRateVal,
      quoteAvailable: quoteAvail,
      baseAvailable: baseAvail,
      candleSummary,
    },
  })
  const Wrap = me ? 'div' : 'main'
  return <Wrap className={me ? 'mx-auto max-w-[1600px]' : 'mx-auto max-w-[1600px] px-3 py-4 lg:px-5'}>
    <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-ink-700 bg-ink-850/80 px-3 py-2.5 sm:px-4"><select className="input h-9 w-auto" value={symbol} onChange={(e) => router.navigate({ to: '/trade', search: { symbol: e.target.value, demo: demoQ } })}>{markets.map((x) => <option key={x.symbol} value={x.symbol}>{x.base}/USDT</option>)}</select><div className="num text-xl font-medium">{px ? fmtPx(px) : '—'}</div><div className={cx('num text-sm', (m?.ticker?.change24h ?? 0) >= 0 ? 'text-em-400' : 'text-rose-400')}>{fmtPct(m?.ticker?.change24h ?? 0)}</div><div className="hidden gap-5 text-xs text-ink-400 md:flex"><span>H <span className="num text-ink-200">{m?.ticker ? fmtPx(m.ticker.high) : '—'}</span></span><span>L <span className="num text-ink-200">{m?.ticker ? fmtPx(m.ticker.low) : '—'}</span></span><span>Vol <span className="num text-ink-200">{m?.ticker ? `${fmt(m.ticker.quoteVolume / 1e6, 1)}M` : '—'}</span></span></div><div className="ml-auto flex items-center gap-2">{me && <Tabs small tabs={[{ id: 'real', label: 'Real' }, { id: 'demo', label: 'Demo' }]} value={demo ? 'demo' : 'real'} onChange={(v) => { ws.setTradingMode(v === 'demo' ? 'demo' : 'live'); void router.navigate({ to: '/trade', search: { symbol, demo: v === 'demo' }, replace: true }) }} />}{demo && <DemoTag label="Virtual balance" />}</div></div>
    <div className="grid gap-3 lg:grid-cols-12">
      <div className="card overflow-hidden lg:col-span-6 xl:col-span-7"><div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-700 px-3 py-2"><Tabs small value={interval} onChange={setIv} tabs={['1m', '5m', '15m', '1h', '4h', '1d'].map((i) => ({ id: i as typeof interval, label: i }))} /><span className="flex items-center gap-1.5 text-xs text-ink-500"><span className={cx('h-1.5 w-1.5 rounded-full', liveK ? 'animate-pulse bg-em-400' : 'bg-ink-600')} />{liveK ? 'Live market feed' : 'Connecting…'}</span></div>{candles.length ? <CandleChart data={candles} live={liveK} /> : <div className="grid h-[340px] place-items-center text-sm text-ink-500 sm:h-[420px]">Chart data unavailable</div>}</div>
      <OrderBookPanel depth={depth} recent={recent} px={px} />
      <div className="card p-4 lg:col-span-3"><div className="grid grid-cols-2 gap-1 rounded-lg bg-ink-900 p-1 text-sm"><button onClick={() => setSide('buy')} className={cx('rounded-md py-1.5 font-medium', side === 'buy' ? 'bg-em-500 text-[var(--color-btn-primary-fg)]' : 'text-ink-400')}>Buy</button><button onClick={() => setSide('sell')} className={cx('rounded-md py-1.5 font-medium', side === 'sell' ? 'bg-rose-500 text-white' : 'text-ink-400')}>Sell</button></div><div className="mt-3"><Tabs small value={type} onChange={setType} tabs={[{ id: 'market', label: 'Market' }, { id: 'limit', label: 'Limit' }]} /></div>
        {!me ? <div className="mt-6 text-center text-sm text-ink-400">Sign in to place orders.<div className="mt-3 flex justify-center gap-2"><Link to="/login" className="btn btn-ghost btn-sm">Sign in</Link><Link to="/register" className="btn btn-primary btn-sm">Register</Link></div></div> : <>
          <div className="mt-4 space-y-3 text-sm">{type === 'limit' && <label className="block"><span className="label">Limit price (USDT)</span><input className="input num" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={fmtPx(px)} /></label>}<label className="block"><span className="label">Amount ({base})</span><input className="input num" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="0.00" /></label><div className="grid grid-cols-4 gap-1">{[0.25, 0.5, 0.75, 1].map((p) => <button key={p} className="rounded-md border border-ink-700 py-1 text-xs text-ink-300 hover:border-ink-500" onClick={() => setPctQty(p)}>{p * 100}%</button>)}</div>
            <div className="space-y-1 rounded-lg bg-ink-900 p-3 text-xs text-ink-400"><div className="flex justify-between"><span>Available</span><span className="num text-ink-200">{side === 'buy' ? `${fmt(quoteAvail)} USDT` : `${fmt(baseAvail, 6)} ${base}`}</span></div><div className="flex justify-between"><span>Order value</span><span className="num text-ink-200">{fmt(notional)} USDT</span></div><div className="flex justify-between"><span>Fee ({fmt(feeRateVal, 3)}%)</span><span className="num text-ink-200">{fmt(fee, 4)} USDT</span></div><div className="flex justify-between border-t border-ink-700 pt-1"><span>{side === 'buy' ? 'Total cost' : 'You receive'}</span><span className="num text-ink-100">{fmt(side === 'buy' ? notional + fee : notional - fee)} USDT</span></div></div></div>
          <button disabled={busy || !+qty} onClick={submit} className={cx('btn mt-4 w-full', side === 'buy' ? 'btn-primary' : 'btn-danger')}>{busy ? 'Submitting…' : `${side === 'buy' ? 'Buy' : 'Sell'} ${base}`}</button>
          {!demo && !me.emailVerified && <p className="mt-2 text-xs text-gold-300">Verify your email to trade real funds.</p>}</>}
      </div>
    </div>
    {me && <div className="card mt-3 p-0"><div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-700 px-3 py-2 sm:px-4"><Tabs small value={tab} onChange={setTab} tabs={[{ id: 'open', label: `Open orders (${openOrders.length})` }, { id: 'history', label: 'Order history' }, { id: 'trades', label: 'Trade history' }, { id: 'positions', label: 'Positions' }]} />{demo && <DemoTag />}</div><div className="overflow-x-auto">
      {tab === 'open' && (openOrders.length ? <table className="tbl"><thead><tr><th>Time</th><th>Pair</th><th>Side</th><th>Type</th><th className="text-right">Price</th><th className="text-right">Amount</th><th className="text-right">Reserved</th><th></th></tr></thead><tbody>{openOrders.map((o) => <tr key={o.id}><td className="text-ink-400">{fmtDate(o.createdAt)}</td><td>{o.pair}</td><td className={o.side === 'buy' ? 'text-em-400' : 'text-rose-400'}>{o.side}</td><td>{o.type}</td><td className="num text-right">{fmtPx(o.price)}</td><td className="num text-right">{fmt(o.qty, 6)}</td><td className="num text-right">{fmt(o.quoteAmount)}</td><td className="text-right"><button className="btn btn-ghost btn-sm" onClick={() => run(() => cancelOrder({ data: { id: o.id } }), 'Order cancelled')}>Cancel</button></td></tr>)}</tbody></table> : <Empty title="No open orders" body="Limit orders rest here until the market reaches your price." />)}
      {tab === 'history' && (orderHistory.length ? <table className="tbl"><thead><tr><th>Time</th><th>Pair</th><th>Side</th><th>Type</th><th className="text-right">Price</th><th className="text-right">Filled</th><th className="text-right">Fee</th><th>Status</th></tr></thead><tbody>{orderHistory.map((o) => <tr key={o.id}><td className="text-ink-400">{fmtDate(o.updatedAt)}</td><td>{o.pair}</td><td className={o.side === 'buy' ? 'text-em-400' : 'text-rose-400'}>{o.side}</td><td>{o.type}</td><td className="num text-right">{fmtPx(o.price)}</td><td className="num text-right">{fmt(o.filledQty, 6)}</td><td className="num text-right">{fmt(o.fee, 4)}</td><td><Status s={o.status} /></td></tr>)}</tbody></table> : <Empty title="No orders yet" />)}
      {tab === 'trades' && (tradeHistory.length ? <table className="tbl"><thead><tr><th>Time</th><th>Pair</th><th>Side</th><th className="text-right">Price</th><th className="text-right">Qty</th><th className="text-right">Fee</th><th className="text-right">Realized P&L</th></tr></thead><tbody>{tradeHistory.map((t) => <tr key={t.id}><td className="text-ink-400">{fmtDate(t.createdAt)}</td><td>{t.pair}</td><td className={t.side === 'buy' ? 'text-em-400' : 'text-rose-400'}>{t.side}</td><td className="num text-right">{fmtPx(t.price)}</td><td className="num text-right">{fmt(t.qty, 6)}</td><td className="num text-right">{fmt(t.fee, 4)}</td><td className={cx('num text-right', t.realizedPnl >= 0 ? 'text-em-400' : 'text-rose-400')}>{t.side === 'sell' ? fmt(t.realizedPnl) : '—'}</td></tr>)}</tbody></table> : <Empty title="No executions yet" />)}
      {tab === 'positions' && (pos.length ? <table className="tbl"><thead><tr><th>Asset</th><th className="text-right">Quantity</th><th className="text-right">Avg cost</th><th className="text-right">Mark</th><th className="text-right">Unrealized P&L</th><th className="text-right">Allocation</th></tr></thead><tbody>{pos.map((h) => { const mk = markets.find((x) => x.base === h.asset)?.ticker?.price ?? h.avgCost; const tot = pos.reduce((a, x) => a + x.qty * (markets.find((y) => y.base === x.asset)?.ticker?.price ?? x.avgCost), 0); return <tr key={h.id}><td className="font-medium">{h.asset}</td><td className="num text-right">{fmt(h.qty, 6)}</td><td className="num text-right">{fmtPx(h.avgCost)}</td><td className="num text-right">{fmtPx(mk)}</td><td className={cx('num text-right', (mk - h.avgCost) >= 0 ? 'text-em-400' : 'text-rose-400')}>{fmt((mk - h.avgCost) * h.qty)} ({fmtPct(((mk - h.avgCost) / h.avgCost) * 100)})</td><td className="num text-right">{fmt(tot ? (h.qty * mk / tot) * 100 : 0, 1)}%</td></tr> })}</tbody></table> : <Empty title="No positions" body="Filled buys appear here with mark-to-market P&L." />)}
    </div></div>}
    <div className="mt-3"><RiskNote>Orders execute against live market reference prices inside the platform&apos;s internal ledger with instant settlement across Demo and Real accounts.</RiskNote></div>
  </Wrap>
}
