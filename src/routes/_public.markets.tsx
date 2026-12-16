import { Link, createFileRoute } from '@tanstack/react-router'
import { memo, useEffect, useMemo, useState } from 'react'
import { getMarkets } from '../server/market'
import { fmt, fmtPct, fmtPx, cx } from '../components/ui'
import { useLiveTickers, mergeLive, getMarketsClient } from '../lib/live'

export const Route = createFileRoute('/_public/markets')({
  loader: () => getMarketsClient(),
  component: Markets,
})

const MarketRow = memo(function MarketRow({
  symbol,
  base,
  price,
  change24h,
  high,
  low,
  quoteVolume,
}: {
  symbol: string
  base: string
  price?: number
  change24h?: number
  high?: number
  low?: number
  quoteVolume?: number
}) {
  return (
    <tr>
      <td>
        <div className="flex items-center gap-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-ink-800 text-xs font-semibold text-em-300">
            {base.slice(0, 3)}
          </span>
          <span className="font-medium">
            {base}
            <span className="text-ink-500">/USDT</span>
          </span>
        </div>
      </td>
      <td className="num text-right">{price ? fmtPx(price) : '—'}</td>
      <td className={cx('num text-right', (change24h ?? 0) >= 0 ? 'text-em-400' : 'text-rose-400')}>
        {price ? fmtPct(change24h ?? 0) : '—'}
      </td>
      <td className="num hidden text-right text-ink-300 md:table-cell">{high ? fmtPx(high) : '—'}</td>
      <td className="num hidden text-right text-ink-300 md:table-cell">{low ? fmtPx(low) : '—'}</td>
      <td className="num hidden text-right text-ink-300 md:table-cell">{quoteVolume ? `${fmt(quoteVolume / 1e6, 1)}M` : '—'}</td>
      <td className="text-right">
        <Link to="/trade" search={{ symbol }} className="btn btn-ghost btn-sm">
          Trade
        </Link>
      </td>
    </tr>
  )
})

function Markets() {
  const initial = Route.useLoaderData()
  const { me } = Route.useRouteContext()
  const [rows, setRows] = useState(initial)
  const [q, setQ] = useState('')
  useEffect(() => {
    setRows(initial)
  }, [initial])
  const live = useLiveTickers(rows.map((r) => r.symbol))
  const streaming = Object.keys(live).length > 0
  useEffect(() => {
    const i = setInterval(() => getMarkets().then(setRows).catch(() => {}), 30000)
    return () => clearInterval(i)
  }, [])
  const list = useMemo(
    () => mergeLive(rows, live).filter((r) => r.base.toLowerCase().includes(q.toLowerCase())),
    [rows, live, q],
  )
  const Wrap = me ? 'div' : 'main'
  return (
    <Wrap className={me ? 'mx-auto max-w-7xl' : 'mx-auto max-w-7xl px-5 py-10'}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="eyebrow">Markets</div>
          <h1 className="mt-2 font-serif text-4xl">USDT spot pairs</h1>
          <p className="mt-2 flex items-center gap-2 text-sm text-ink-400">
            <span className={cx('h-1.5 w-1.5 rounded-full', streaming ? 'animate-pulse bg-em-400' : 'bg-ink-600')} />
            {streaming ? 'Streaming live public market feed.' : 'Connecting to live public market feed…'}
          </p>
        </div>
        <input
          className="input w-full sm:max-w-xs"
          placeholder="Search asset"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <div className="card mt-8 overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th>Pair</th>
              <th className="text-right">Last price</th>
              <th className="text-right">24h change</th>
              <th className="hidden text-right md:table-cell">24h high</th>
              <th className="hidden text-right md:table-cell">24h low</th>
              <th className="hidden text-right md:table-cell">24h volume</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {list.map((m) => (
              <MarketRow
                key={m.symbol}
                symbol={m.symbol}
                base={m.base}
                price={m.ticker?.price}
                change24h={m.ticker?.change24h}
                high={m.ticker?.high}
                low={m.ticker?.low}
                quoteVolume={m.ticker?.quoteVolume}
              />
            ))}
          </tbody>
        </table>
        {!list.length && <div className="p-8 text-center text-sm text-ink-500">No pairs match.</div>}
      </div>
    </Wrap>
  )
}
