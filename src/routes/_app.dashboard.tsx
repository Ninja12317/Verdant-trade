import { Link, createFileRoute } from '@tanstack/react-router'
import { memo, useEffect, useMemo, useState } from 'react'
import { ArrowDownToLine, ArrowLeftRight, ArrowUpFromLine, CandlestickChart, TrendingUp } from 'lucide-react'
import { getPortfolio, getPerformance } from '../server/wallet'
import { Card, fmt, fmtInr, Tabs, Status, fmtDate, Empty, fmtPct, cx, DemoTag } from '../components/ui'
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
    <Link to="/trade" search={{ symbol }} className="flex items-center justify-between px-4 py-2.5 text-sm hover:bg-ink-800/40 sm:px-5">
      <div className="flex items-center gap-2.5">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-ink-800 text-[11px] font-semibold text-em-300">
          {base.slice(0, 3)}
        </span>
        <span className="font-medium text-ink-100">
          {base}
          <span className="text-ink-500">/USDT</span>
        </span>
      </div>
      <span className="text-right">
        <span className="num block text-ink-100">{priceText}</span>
        <span className={cx('num text-xs', (change24h ?? 0) >= 0 ? 'text-em-400' : 'text-rose-400')}>
          {hasPrice ? fmtPct(change24h ?? 0) : ''}
        </span>
      </span>
    </Link>
  )
})

function SignedDisplay({ amount, from = 'USDT' }: { amount: number; from?: 'USDT' | 'INR' }) {
  const cur = useDisplayCurrency()
  const cls = amount > 0 ? 'text-em-400' : amount < 0 ? 'text-rose-400' : 'text-ink-300'
  return <span className={cx('num', cls)}>{cur.format(amount, from, { signed: true })}</span>
}

const QUICK_ACTIONS = [
  { label: 'Deposit', to: '/deposit' as const, search: { rail: 'inr' as const }, icon: ArrowDownToLine, primary: true },
  { label: 'Withdraw', to: '/withdraw' as const, search: { rail: 'inr' as const }, icon: ArrowUpFromLine, primary: false },
  { label: 'Convert', to: '/wallet' as const, search: {}, icon: ArrowLeftRight, primary: false },
  { label: 'Trade', to: '/trade' as const, search: { symbol: 'BTCUSDT' }, icon: CandlestickChart, primary: false },
]

function Dash() {
  const { p: initialP, perf: initial, markets: loadedRaw } = Route.useLoaderData()
  const loaded = useMarketsSnapshot(loadedRaw)
  const { me } = Route.useRouteContext()
  const ws = useWorkspace()
  const cur = useDisplayCurrency()
  const [period, setPeriod] = useState<P>('30D')
  const [perf, setPerf] = useState(initial)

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
      const realTx = ws.transactions.filter((t) => !t.isDemo).slice(0, 10)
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
  const positions = p.positions.map((x) => {
    const px = live[`${x.asset}USDT`]?.price ?? x.price
    return { ...x, price: px, value: x.qty * px, unrealized: (px - x.avgCost) * x.qty }
  })
  const unrealized = positions.reduce((a, x) => a + x.unrealized, 0)
  const posValue = positions.reduce((a, x) => a + x.value, 0)
  const inrAsUsdt = (p.availableInr + p.lockedInr) / cur.inrRate
  const availableInrAsUsdt = p.availableInr / cur.inrRate
  const totalCryptoUsdt = p.available + p.locked + posValue + p.botCapital + p.nftValue
  const combinedTotalUsdt = totalCryptoUsdt + inrAsUsdt
  const combinedAvailUsdt = p.available + availableInrAsUsdt
  const combinedLockedUsdt = p.locked + p.lockedInr / cur.inrRate
  const totalDepositsCombinedUsdt = p.totalDeposits + p.totalDepositsInr / cur.inrRate
  const totalWithdrawalsCombinedUsdt = p.totalWithdrawals + p.totalWithdrawalsInr / cur.inrRate
  const totalPnlUsdt = p.realized + unrealized
  const chartPoints = useMemo(() => perf.map((pt) => ({ ...pt, v: +cur.convert(pt.v, 'USDT').toFixed(2) })), [perf, cur])

  const compactMetrics = [
    {
      label: `Available (${cur.currency})`,
      value: cur.format(combinedAvailUsdt, 'USDT'),
      sub: `USDT ${fmt(p.available)} · ₹${fmt(p.availableInr, 0)}${combinedLockedUsdt > 0 ? ` · locked` : ''}`,
      accent: 'em' as const,
    },
    {
      label: 'Invested',
      value: cur.format(p.botCapital + posValue, 'USDT'),
      sub: `${positions.length} pos · ${p.activeBots} bots`,
    },
    {
      label: 'Total P&L',
      value: <SignedDisplay amount={totalPnlUsdt} />,
      sub: (
        <>
          Realized <SignedDisplay amount={p.realized} />
        </>
      ),
    },
    {
      label: "Today's PnL",
      value: <SignedDisplay amount={p.today} />,
      sub: `Unrealized ${cur.format(unrealized, 'USDT', { signed: true })}`,
    },
    {
      label: 'Total Deposits',
      value: cur.format(totalDepositsCombinedUsdt, 'USDT'),
      sub: p.totalDepositsInr > 0 || p.totalDeposits > 0 ? `${fmtInr(p.totalDepositsInr, 0)} · ${fmt(p.totalDeposits, 2)} USDT` : 'No deposits yet',
    },
    {
      label: 'Withdrawals',
      value: cur.format(totalWithdrawalsCombinedUsdt, 'USDT'),
      sub: p.totalWithdrawalsInr > 0 || p.totalWithdrawals > 0 ? `${fmtInr(p.totalWithdrawalsInr, 0)} · ${fmt(p.totalWithdrawals, 2)} USDT` : 'No payouts yet',
    },
    {
      label: 'Referrals',
      value: cur.format(p.referralEarnings, 'USDT'),
      sub: 'Verified commissions',
      accent: 'gold' as const,
    },
    {
      label: 'NFT Holdings',
      value: `${p.nftCount} · ${cur.format(p.nftValue, 'USDT')}`,
      sub: p.nftCount > 0 ? 'Collectibles est.' : 'No NFTs owned',
    },
  ]

  return (
    <div className="space-y-4 sm:space-y-5">
      {!me.emailVerified && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gold-500/25 bg-gold-900/40 px-3.5 py-2.5 text-xs text-gold-300 sm:px-4 sm:text-sm">
          <span>Verify your email to unlock deposits and real trading. Demo balance is active meanwhile.</span>
          <Link to="/profile" className="btn btn-gold btn-sm">
            Verify now
          </Link>
        </div>
      )}

      {/* 1) Hero Portfolio Card + 2) 1-Tap Quick Action Bar */}
      <section className="card relative overflow-hidden p-4 sm:p-5">
        <span className="absolute left-0 right-0 top-0 h-0.5 bg-em-500" />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs text-ink-400">
              <span>Total Balance ({cur.currency})</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-em-900/60 px-2 py-0.5 text-[10px] font-medium text-em-300">
                <span className="h-1.5 w-1.5 rounded-full bg-em-400 animate-pulse" />
                Live
              </span>
            </div>
            <div className="num mt-1 text-3xl font-semibold tracking-tight text-ink-100 sm:text-4xl">
              {cur.format(combinedTotalUsdt, 'USDT')}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <span
                className={cx(
                  'num inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-medium',
                  p.today >= 0 ? 'bg-em-900/60 text-em-300' : 'bg-rose-900/60 text-rose-400',
                )}
              >
                <TrendingUp size={12} />
                Today {cur.format(p.today, 'USDT', { signed: true })}
              </span>
              <span className="pill bg-gold-900 text-gold-300">
                {p.tier} · {p.points.toLocaleString()} pts
              </span>
              <span className="num text-[11px] text-ink-400">
                1 USDT = {fmtInr(cur.inrRate, 2)}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="hidden text-xs text-ink-400 sm:inline">Currency</span>
            <CurrencySwitcher compact />
          </div>
        </div>

        {/* 4-column Quick Action Bar */}
        <div className="mt-4 grid grid-cols-4 gap-2 border-t border-ink-800 pt-4">
          {QUICK_ACTIONS.map((a) => (
            <Link
              key={a.label}
              to={a.to}
              search={a.search}
              className="group flex flex-col items-center justify-center gap-1.5 rounded-xl border border-ink-800 bg-ink-900/75 px-2 py-2.5 text-center transition hover:border-em-500/40 hover:bg-ink-800"
            >
              <span
                className={cx(
                  'grid h-8 w-8 place-items-center rounded-lg transition',
                  a.primary ? 'bg-em-500 text-[var(--color-btn-primary-fg)]' : 'bg-ink-800 text-em-300',
                )}
              >
                <a.icon size={15} />
              </span>
              <span className="text-[11px] font-medium text-ink-200 sm:text-xs">{a.label}</span>
            </Link>
          ))}
        </div>
      </section>

      {/* 3) Compact 2-Column Bento Metric Grid */}
      <section className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {compactMetrics.map((m) => (
          <div key={m.label} className="card relative overflow-hidden p-3 sm:p-3.5">
            {m.accent && (
              <span
                className={cx(
                  'absolute left-0 top-2.5 bottom-2.5 w-0.5 rounded-full',
                  m.accent === 'em' ? 'bg-em-500' : 'bg-gold-400',
                )}
              />
            )}
            <div className="truncate text-[11px] text-ink-400 sm:text-xs">{m.label}</div>
            <div className="num mt-1 truncate text-base font-semibold text-ink-100 sm:text-lg">{m.value}</div>
            <div className="mt-0.5 truncate text-[11px] text-ink-400">{m.sub}</div>
          </div>
        ))}
      </section>

      {/* 4) Clear Hierarchy: Live Market & Positions High Above Fold on Mobile */}
      <div className="grid gap-4 lg:grid-cols-3">
        {/* Live market watchlist comes first on mobile */}
        <div className="order-1 lg:order-2">
          <Card
            title="Live market"
            right={
              <span className="flex items-center gap-2">
                <span className="flex items-center gap-1.5 text-[11px] text-ink-500">
                  <span className={cx('h-1.5 w-1.5 rounded-full', Object.keys(live).length ? 'animate-pulse bg-em-400' : 'bg-ink-600')} />
                  live
                </span>
                <Link to="/markets" className="text-xs text-em-300">
                  All
                </Link>
              </span>
            }
            pad={false}
          >
            <div className="divide-y divide-ink-800">
              {markets.slice(0, 6).map((m) => (
                <DashWatchRow
                  key={m.symbol}
                  symbol={m.symbol}
                  base={m.base}
                  priceText={m.ticker?.price ? cur.formatPrice(m.ticker.price) : '—'}
                  hasPrice={Boolean(m.ticker?.price)}
                  change24h={m.ticker?.change24h}
                />
              ))}
            </div>
          </Card>
        </div>

        {/* Performance chart + Demo summary */}
        <div className="order-3 space-y-4 lg:order-1 lg:col-span-2">
          <Card
            title={`Portfolio performance (${cur.currency})`}
            right={
              <Tabs
                small
                value={period}
                onChange={setPeriod}
                tabs={(['24H', '7D', '30D', '90D', 'ALL'] as P[]).map((x) => ({ id: x, label: x }))}
              />
            }
          >
            <LineChart points={chartPoints} />
            <p className="mt-3 text-xs text-ink-500">
              Available equity converted at 1 USDT = {fmtInr(cur.inrRate, 2)}. Real account only; demo activity is excluded.
            </p>
          </Card>
        </div>
      </div>

      {/* Positions & Recent Transactions + Demo Account */}
      {positions.length > 0 && (
        <Card title={`Portfolio allocation (${cur.currency})`} pad={false}>
          <div className="overflow-x-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th className="text-right">Qty</th>
                  <th className="hidden text-right sm:table-cell">Avg cost</th>
                  <th className="text-right">Mark</th>
                  <th className="text-right">Value</th>
                  <th className="text-right">Unrealized</th>
                </tr>
              </thead>
              <tbody>
                {positions.map((x) => (
                  <tr key={x.asset}>
                    <td className="font-medium">{x.asset}</td>
                    <td className="num text-right">{fmt(x.qty, 4)}</td>
                    <td className="num hidden text-right sm:table-cell">{cur.formatPrice(x.avgCost)}</td>
                    <td className="num text-right">{cur.formatPrice(x.price)}</td>
                    <td className="num text-right">{cur.format(x.value, 'USDT')}</td>
                    <td className="text-right">
                      <SignedDisplay amount={x.unrealized} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card
          className="lg:col-span-2"
          title="Recent activity"
          right={
            <Link to="/history" className="text-xs text-em-300">
              Full ledger
            </Link>
          }
          pad={false}
        >
          {p.recent.length ? (
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Type</th>
                    <th className="text-right">Amount</th>
                    <th className="hidden text-right sm:table-cell">Balance</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {p.recent.map((t) => {
                    const unit = t.currency === 'INR' ? 'INR' : 'USDT'
                    return (
                      <tr key={t.id}>
                        <td className="text-xs text-ink-400">{fmtDate(t.createdAt)}</td>
                        <td className="capitalize">{t.type.replace(/_/g, ' ')}</td>
                        <td className="text-right">
                          <SignedDisplay amount={t.amount} from={unit} />
                        </td>
                        <td className="num hidden text-right text-ink-300 sm:table-cell">
                          {cur.format(t.balanceAfter, unit)}
                        </td>
                        <td>
                          <Status s={t.status} />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty
              title="No transactions yet"
              body="Your first deposit will appear here after confirmation."
              action={
                <Link to="/deposit" search={{ rail: 'inr' }} className="btn btn-primary btn-sm">
                  Deposit INR
                </Link>
              }
            />
          )}
        </Card>

        <Card title="Demo account" right={<DemoTag />}>
          <div className="num text-2xl font-semibold text-ink-100">{cur.format(p.demoBalance, 'USDT')}</div>
          <div className="mt-1 text-xs text-ink-500">{fmt(p.demoBalance)} virtual USDT</div>
          <p className="mt-2 text-xs text-ink-400">
            Practice with live prices. Virtual funds never mix with your real ledger.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link to="/trade" search={{ symbol: 'BTCUSDT', demo: true }} className="btn btn-ghost btn-sm">
              Demo terminal
            </Link>
            <Link to="/bounties" className="btn btn-ghost btn-sm">
              Demo Arena
            </Link>
          </div>
          <div className="mt-5 text-xs text-ink-400">Active investment plans</div>
          {p.activeBots ? (
            <div className="mt-1 text-sm">
              {p.activeBots} bots · {cur.format(p.botCapital, 'USDT')} allocated
            </div>
          ) : (
            <div className="mt-1 text-sm text-ink-300">
              None running. <Link to="/bots" className="text-em-300">Browse strategies</Link>
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}
