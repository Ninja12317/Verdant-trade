import { Link } from '@tanstack/react-router'
import { memo, useEffect, useRef, useState } from 'react'
import { CheckCircle2, Clock, Flame, Lock, ShieldCheck, Sparkles, Trophy, Users, Zap } from 'lucide-react'
import { cx, fmtInr } from './ui'
import { useDisplayCurrency } from '../lib/currency'
import { type BountyEligibility, inrToUsdtEntry } from '../lib/bounties'
import type { SimulatedActivityItem } from '../lib/bountySimulation'

export const CelebrationConfetti = memo(function CelebrationConfetti({ burstKey }: { burstKey: number }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    if (burstKey <= 0 || typeof window === 'undefined') return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const w = (canvas.width = window.innerWidth)
    const h = (canvas.height = window.innerHeight)
    const palette = ['#2fab74', '#4ec28b', '#7fd9ab', '#d2b15a', '#e6cf8a', '#ffffff']
    const pieces = Array.from({ length: 72 }, () => ({
      x: Math.random() * w,
      y: -20 - Math.random() * h * 0.25,
      vx: (Math.random() - 0.5) * 6,
      vy: 3 + Math.random() * 5,
      size: 5 + Math.random() * 6,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.22,
      color: palette[Math.floor(Math.random() * palette.length)],
      alpha: 1,
    }))

    let raf = 0
    const started = performance.now()
    const draw = (ts: number) => {
      const elapsed = ts - started
      ctx.clearRect(0, 0, w, h)
      for (const p of pieces) {
        p.x += p.vx
        p.y += p.vy
        p.vy += 0.08
        p.rot += p.vr
        p.alpha = elapsed > 2400 ? Math.max(0, 1 - (elapsed - 2400) / 1000) : 1
        ctx.save()
        ctx.globalAlpha = p.alpha
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)
        ctx.fillStyle = p.color
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.65)
        ctx.restore()
      }
      if (elapsed < 3400) {
        raf = requestAnimationFrame(draw)
      } else {
        ctx.clearRect(0, 0, w, h)
      }
    }
    raf = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(raf)
      ctx.clearRect(0, 0, w, h)
    }
  }, [burstKey])

  if (burstKey <= 0) return null
  return <canvas ref={canvasRef} className="pointer-events-none fixed inset-0 z-[70]" aria-hidden />
})

export function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  return [h, m, s].map((v) => String(v).padStart(2, '0')).join(':')
}

export const CountdownClock = memo(function CountdownClock({
  endsAtMs,
  onExpire,
  className,
}: {
  endsAtMs: number
  onExpire?: () => void
  className?: string
}) {
  const [remMs, setRemMs] = useState(() => Math.max(0, endsAtMs - Date.now()))
  const firedRef = useRef(false)

  useEffect(() => {
    firedRef.current = false
    const next = Math.max(0, endsAtMs - Date.now())
    setRemMs(next)
    if (next === 0) {
      if (!firedRef.current) {
        firedRef.current = true
        onExpire?.()
      }
      return
    }
    const id = window.setInterval(() => {
      const left = Math.max(0, endsAtMs - Date.now())
      setRemMs(left)
      if (left === 0 && !firedRef.current) {
        firedRef.current = true
        onExpire?.()
      }
    }, 1000)
    return () => window.clearInterval(id)
  }, [endsAtMs, onExpire])

  const urgent = remMs > 0 && remMs <= 20_000
  return (
    <span
      className={cx(
        'num inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold',
        remMs === 0
          ? 'border-em-500/40 bg-em-900 text-em-300'
          : urgent
            ? 'border-gold-500/40 bg-gold-900 text-gold-300'
            : 'border-ink-700 bg-ink-900 text-ink-100',
        className,
      )}
    >
      <Clock size={12} />
      {remMs === 0 ? '00:00:00 · Claimable' : formatCountdown(remMs)}
    </span>
  )
})

export const HeroStatsStrip = memo(function HeroStatsStrip({
  totalPoolInr,
  activeParticipants,
  payoutsTodayInr,
  userWinningsInr,
  userWinCount,
  isDemo,
}: {
  totalPoolInr: number
  activeParticipants: number
  payoutsTodayInr: number
  userWinningsInr: number
  userWinCount: number
  isDemo: boolean
}) {
  const cur = useDisplayCurrency()
  const usdtPool = inrToUsdtEntry(totalPoolInr, cur.inrRate)
  const usdtPayouts = inrToUsdtEntry(payoutsTodayInr, cur.inrRate)
  const usdtWin = inrToUsdtEntry(userWinningsInr, cur.inrRate)

  return (
    <div className="grid grid-cols-2 gap-2.5 xl:grid-cols-4">
      <div className="card relative overflow-hidden p-3.5 sm:p-4">
        <span className="absolute left-0 top-3 bottom-3 w-0.5 rounded-full bg-em-500" />
        <div className="flex items-center justify-between text-xs text-ink-400">
          <span>Total active prize pool</span>
          <Trophy size={14} className="text-em-400" />
        </div>
        <div className="num mt-1.5 text-xl font-semibold text-ink-100">{cur.format(totalPoolInr, 'INR')}</div>
        <div className="mt-1 text-xs text-ink-400">
          ≈ ${usdtPool.toFixed(2)} USD · {usdtPool.toFixed(2)} USDT
        </div>
      </div>

      <div className="card relative overflow-hidden p-4">
        <div className="flex items-center justify-between text-xs text-ink-400">
          <span>Active participants</span>
          <Users size={14} className="text-em-400" />
        </div>
        <div className="num mt-1.5 text-xl font-semibold text-ink-100">{activeParticipants.toLocaleString()}</div>
        <div className="mt-1 text-xs text-ink-400">Live across pool &amp; 2x doubling arenas</div>
      </div>

      <div className="card relative overflow-hidden p-4">
        <span className="absolute left-0 top-3 bottom-3 w-0.5 rounded-full bg-gold-400" />
        <div className="flex items-center justify-between text-xs text-ink-400">
          <span>Recent payouts today</span>
          <Flame size={14} className="text-gold-400" />
        </div>
        <div className="num mt-1.5 text-xl font-semibold text-gold-300">{cur.format(payoutsTodayInr, 'INR')}</div>
        <div className="mt-1 text-xs text-ink-400">≈ ${usdtPayouts.toFixed(2)} USD settled</div>
      </div>

      <div className="card relative overflow-hidden p-4">
        <span className="absolute left-0 top-3 bottom-3 w-0.5 rounded-full bg-em-500" />
        <div className="flex items-center justify-between text-xs text-ink-400">
          <span>Your bounty winnings {isDemo ? '(Demo)' : ''}</span>
          <Sparkles size={14} className="text-em-400" />
        </div>
        <div className="num mt-1.5 text-xl font-semibold text-em-300">{cur.format(userWinningsInr, 'INR')}</div>
        <div className="mt-1 text-xs text-ink-400">
          {userWinCount} payout{userWinCount === 1 ? '' : 's'} · {usdtWin.toFixed(2)} USDT eq.
        </div>
      </div>
    </div>
  )
})

export const LiveBountyTicker = memo(function LiveBountyTicker({
  items,
  simEnabled,
}: {
  items: SimulatedActivityItem[]
  simEnabled: boolean
}) {
  if (!items.length) return null
  const stream = [...items.slice(0, 10), ...items.slice(0, 10)]
  return (
    <div className="card flex items-center gap-3 overflow-hidden px-3 py-2.5">
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-em-500/30 bg-em-900 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-em-300">
        <span className="h-1.5 w-1.5 rounded-full bg-em-400 animate-pulse" />
        {simEnabled ? 'Live Feed' : 'Arena Log'}
      </span>
      <div className="min-w-0 flex-1 overflow-hidden">
        <div className="bounty-marquee-track gap-6">
          {stream.map((it, idx) => (
            <div key={`${it.id}_${idx}`} className="flex shrink-0 items-center gap-2 text-xs text-ink-300">
              <span className="font-medium text-ink-100">{it.handle}</span>
              <span className="text-ink-400">
                {it.action === 'won'
                  ? 'won'
                  : it.action === 'doubled'
                    ? 'doubled'
                    : 'entered'}
              </span>
              <span
                className={cx(
                  'num font-semibold',
                  it.action === 'won'
                    ? 'text-gold-300'
                    : it.action === 'doubled'
                      ? 'text-em-300'
                      : 'text-ink-200',
                )}
              >
                {fmtInr(it.amountInr)}
              </span>
              {it.action === 'doubled' && it.multiplier && (
                <span className="pill bg-gold-900 text-gold-300">{it.multiplier}x</span>
              )}
              <span className="text-ink-500">in {it.bountyTitle}</span>
              <span className="text-ink-600">·</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
})

export const EligibilityGateBanner = memo(function EligibilityGateBanner({
  eligibility,
}: {
  eligibility: BountyEligibility
}) {
  const pct = Math.round((eligibility.completedCount / eligibility.totalCount) * 100)
  return (
    <section className="card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div
            className={cx(
              'grid h-9 w-9 shrink-0 place-items-center rounded-xl border',
              eligibility.allMet
                ? 'border-em-500/40 bg-em-900 text-em-300'
                : 'border-gold-500/35 bg-gold-900 text-gold-300',
            )}
          >
            {eligibility.allMet ? <ShieldCheck size={17} /> : <Lock size={17} />}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink-100">
              <span>Bounty Participation &amp; Claim Eligibility</span>
              <span
                className={cx(
                  'pill',
                  eligibility.allMet ? 'bg-em-900 text-em-300' : 'bg-gold-900 text-gold-300',
                )}
              >
                {eligibility.completedCount}/{eligibility.totalCount} Completed
              </span>
            </div>
            <p className="text-xs text-ink-400">
              {eligibility.allMet
                ? 'All 4 requirements verified — Pool Bounty joins and 2x Doubling claims are unlocked.'
                : 'Satisfy all 4 exchange requirements below to unlock bounty participation and prize claims.'}
            </p>
          </div>
        </div>
        <div className="w-full sm:w-44">
          <div className="mb-1 flex justify-between text-[11px] text-ink-400">
            <span>Gate progress</span>
            <span className="num text-ink-200">{pct}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-ink-800">
            <div
              className={cx('h-full rounded-full transition-all duration-300', eligibility.allMet ? 'bg-em-500' : 'bg-gold-400')}
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      </div>

      <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
        {eligibility.criteria.map((c) => (
          <div
            key={c.key}
            className={cx(
              'flex flex-col justify-between gap-2.5 rounded-xl border p-3 text-xs transition',
              c.met
                ? 'border-em-500/30 bg-em-900/20'
                : 'border-ink-700 bg-ink-900/70',
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 font-medium text-ink-100">
                  {c.met ? (
                    <CheckCircle2 size={14} className="shrink-0 text-em-400" />
                  ) : (
                    <Zap size={14} className="shrink-0 text-gold-400" />
                  )}
                  <span className="truncate">{c.label}</span>
                </div>
                <div className="mt-1 text-[11px] leading-snug text-ink-400">{c.description}</div>
              </div>
              {!c.met && (
                <Link
                  to={c.actionTo}
                  search={{}}
                  className="btn btn-gold btn-sm h-7 shrink-0 px-2.5 text-[11px]"
                >
                  {c.actionLabel}
                </Link>
              )}
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className={cx('num font-medium', c.met ? 'text-em-300' : 'text-ink-300')}>
                  {c.progressText}
                </span>
                {c.demoPreview && (
                  <span className="pill bg-gold-900 text-gold-300 text-[10px]">Demo Preview</span>
                )}
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-ink-800">
                <div
                  className={cx('h-full rounded-full transition-all duration-300', c.met ? 'bg-em-500' : 'bg-gold-400')}
                  style={{ width: `${Math.max(4, c.progressPct)}%` }}
                />
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
})
