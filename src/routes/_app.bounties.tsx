import { Link, createFileRoute } from '@tanstack/react-router'
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { Award, Flame, Lock, Sparkles, Timer, Trophy, Users, Zap } from 'lucide-react'
import { useWorkspace } from '../lib/workspace-store'
import { useDisplayCurrency } from '../lib/currency'
import { getAvailableBalance } from '../lib/balance'
import type { Currency } from '../lib/firestore-core'
import {
  BOUNTY_ENTRY_PRESETS_INR,
  CANONICAL_BOUNTIES,
  MIN_BOUNTY_ENTRY_INR,
  buildSeedBountyDoc,
  claimDoublingBountyPrize,
  computeClaimableShareInr,
  evaluateBountyEligibility,
  inrToUsdtEntry,
  joinBountyRound,
  settlePoolBountyWinner,
  subscribeBounties,
  subscribeBountyEntries,
  usdtToInrEntry,
  type BountyDoc,
  type BountyEligibility,
  type BountyEntryDoc,
  type BountySeedSpec,
} from '../lib/bounties'
import {
  SIM_HANDLES,
  useBountySimulation,
  type SimulatedBountyOverlay,
} from '../lib/bountySimulation'
import {
  CelebrationConfetti,
  CountdownClock,
  EligibilityGateBanner,
  HeroStatsStrip,
  LiveBountyTicker,
} from '../components/BountyWidgets'
import { Card, DemoTag, Empty, Modal, RiskNote, Status, Tabs, cx, fmt, fmtDate, fmtInr, useToast } from '../components/ui'

export const Route = createFileRoute('/_app/bounties')({
  component: BountiesPage,
})

type DrawState = {
  spec: BountySeedSpec
  bounty: BountyDoc
  userEntry: BountyEntryDoc | null
  candidates: Array<{ uid: string | null; name: string; entry?: BountyEntryDoc }>
  rollingName: string
  settledWinner: { name: string; userWon: boolean; prizeInr: number } | null
}

function pickWeightedCandidate(entries: BountyEntryDoc[], fallbackName: string): {
  uid: string | null
  name: string
  entry?: BountyEntryDoc
} {
  if (!entries.length) {
    return { uid: null, name: fallbackName }
  }
  const total = entries.reduce((a, e) => a + Math.max(1, e.amountInr), 0)
  let r = Math.random() * total
  for (const e of entries) {
    r -= Math.max(1, e.amountInr)
    if (r <= 0) {
      return { uid: e.userId, name: e.userName, entry: e }
    }
  }
  const last = entries[entries.length - 1]
  return { uid: last.userId, name: last.userName, entry: last }
}

const BountyArenaCard = memo(function BountyArenaCard({
  spec,
  liveBounty,
  simOverlay,
  simEnabled,
  roundEntries,
  userJoinedEntry,
  eligibility,
  inrRate,
  isDemo,
  payCurrency,
  spendableInr,
  spendableUsdt,
  busyId,
  expiredByTimer,
  onTimerExpire,
  onJoin,
  onClaimDoubling,
}: {
  spec: BountySeedSpec
  liveBounty: BountyDoc
  simOverlay?: SimulatedBountyOverlay
  simEnabled: boolean
  roundEntries: BountyEntryDoc[]
  userJoinedEntry: BountyEntryDoc | null
  eligibility: BountyEligibility
  inrRate: number
  isDemo: boolean
  payCurrency: Currency
  spendableInr: number
  spendableUsdt: number
  busyId: string | null
  expiredByTimer: boolean
  onTimerExpire: (id: string) => void
  onJoin: (spec: BountySeedSpec, bounty: BountyDoc, amountInr: number) => void
  onClaimDoubling: (spec: BountySeedSpec, bounty: BountyDoc, entry: BountyEntryDoc) => void
}) {
  const cur = useDisplayCurrency()
  const [amountInput, setAmountInput] = useState('50')

  const amtInr = +amountInput || 0
  const amtUsdt = inrToUsdtEntry(Math.max(0, amtInr), inrRate)
  const effectiveCurrency: Currency = isDemo ? 'USDT' : payCurrency
  const spendableEquivInr = effectiveCurrency === 'INR' ? spendableInr : usdtToInrEntry(spendableUsdt, inrRate)
  const insufficient = amtInr > 0 && (effectiveCurrency === 'INR' ? amtInr > spendableInr + 1e-6 : amtUsdt > spendableUsdt + 1e-8)
  const validAmount = amtInr >= MIN_BOUNTY_ENTRY_INR && !insufficient
  const isBusy = busyId === spec.id

  // Real pool figures combine safely with optional ambient presentation
  const realPool = liveBounty.currentPoolInr
  const realCount = liveBounty.participantCount
  const displayPoolInr =
    realPool > 0
      ? realPool
      : simEnabled && simOverlay
        ? simOverlay.simPoolInr
        : 0
  const displayParticipants =
    realCount > 0
      ? realCount
      : simEnabled && simOverlay
        ? simOverlay.simParticipants
        : 0
  const displayMult =
    liveBounty.multiplier > 1
      ? liveBounty.multiplier
      : simEnabled && simOverlay
        ? simOverlay.simMultiplier
        : 1

  const poolPct =
    spec.kind === 'pool'
      ? Math.min(100, Math.round((displayPoolInr / Math.max(1, liveBounty.targetAmountInr)) * 100))
      : Math.min(100, Math.round((displayPoolInr / Math.max(1, liveBounty.maxCapInr)) * 100))

  const userStakeInr = roundEntries
    .filter((e) => e.userId === userJoinedEntry?.userId)
    .reduce((a, e) => a + e.amountInr, 0)
  const winningOddsPct =
    spec.kind === 'pool' && userStakeInr > 0 && realPool > 0
      ? Math.min(100, +((userStakeInr / realPool) * 100).toFixed(1))
      : null

  const activeEndsAtMs =
    realCount > 0 && liveBounty.endsAt
      ? Date.parse(liveBounty.endsAt)
      : simEnabled && simOverlay?.simEndsAtMs
        ? simOverlay.simEndsAtMs
        : liveBounty.endsAt
          ? Date.parse(liveBounty.endsAt)
          : Date.now() + (spec.durationSec ?? 180) * 1000

  const isTimerExpired = spec.kind === 'doubling' && (expiredByTimer || activeEndsAtMs <= Date.now())
  const canClaimDoubling = spec.kind === 'doubling' && Boolean(userJoinedEntry) && isTimerExpired
  const projectedShareInr = userJoinedEntry
    ? computeClaimableShareInr(
        {
          currentPoolInr: Math.max(realPool, userJoinedEntry.amountInr * Math.max(2, displayMult)),
          participantCount: Math.max(1, realCount),
          maxCapInr: liveBounty.maxCapInr,
        },
        userJoinedEntry,
      )
    : Math.min(liveBounty.maxCapInr, Math.max(amtInr * 2, MIN_BOUNTY_ENTRY_INR * 2))

  const handleExpire = useCallback(() => onTimerExpire(spec.id), [onTimerExpire, spec.id])

  const lockHint = !eligibility.allMet
    ? `Complete ${eligibility.totalCount - eligibility.completedCount} remaining eligibility step(s) above`
    : amtInr < MIN_BOUNTY_ENTRY_INR
      ? `Minimum entry is ₹${MIN_BOUNTY_ENTRY_INR}`
      : insufficient
        ? `Insufficient ${isDemo ? 'demo ' : effectiveCurrency + ' '}balance`
        : null

  return (
    <section
      className={cx(
        'card flex flex-col justify-between p-5 transition',
        spec.featured && (spec.kind === 'pool' ? 'border-em-500/35' : 'border-gold-500/35'),
      )}
    >
      <div>
        {/* Card header */}
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={cx(
                  'pill',
                  spec.kind === 'pool' ? 'bg-em-900 text-em-300' : 'bg-gold-900 text-gold-300',
                )}
              >
                {spec.kind === 'pool' ? 'Pool Bounty · Random Winner' : '2x Doubling · Timed'}
              </span>
              <span className="pill bg-ink-800 text-ink-300">
                Round #{realPool > 0 ? liveBounty.roundNumber : (simOverlay?.simRound ?? liveBounty.roundNumber)}
              </span>
              {isDemo && <DemoTag />}
            </div>
            <h3 className="mt-2 text-base font-semibold text-ink-100">{spec.title}</h3>
            <p className="mt-0.5 text-xs text-ink-400">{spec.description}</p>
          </div>

          {spec.kind === 'pool' ? (
            <span className="num rounded-lg border border-em-500/30 bg-em-900/50 px-2.5 py-1 text-xs font-semibold text-em-300">
              {poolPct}% filled
            </span>
          ) : (
            <div className="flex flex-col items-end gap-1.5">
              <CountdownClock endsAtMs={activeEndsAtMs} onExpire={handleExpire} />
              <span
                key={`${spec.id}_${displayMult}`}
                className="bounty-pop num pill border border-gold-500/40 bg-gold-900 text-gold-300 text-xs font-semibold"
              >
                <Zap size={12} /> {displayMult}x Multiplier
              </span>
            </div>
          )}
        </div>

        {/* Live pool / escalation meter */}
        <div className="mt-4 rounded-xl border border-ink-800 bg-ink-900/75 p-3.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-ink-400">
                {spec.kind === 'pool' ? 'Current shared pool' : 'Current escalating pool'}
              </div>
              <div className="num mt-0.5 text-2xl font-semibold text-ink-100">
                {cur.format(displayPoolInr, 'INR')}
              </div>
              <div className="num text-[11px] text-ink-400">
                ≈ ${inrToUsdtEntry(displayPoolInr, inrRate).toFixed(2)} USD ·{' '}
                {spec.kind === 'pool'
                  ? `Target ${cur.format(liveBounty.targetAmountInr, 'INR')}`
                  : `Round Cap ${cur.format(liveBounty.maxCapInr, 'INR')}`}
              </div>
            </div>
            <div className="text-right">
              <div className="flex items-center justify-end gap-1 text-xs text-ink-300">
                <Users size={13} className="text-em-400" />
                <span className="num font-medium">{displayParticipants}</span>
                <span>participants</span>
              </div>
              {simEnabled && simOverlay?.lastJoinHandle && realCount === 0 && (
                <div className="mt-1 text-[11px] text-ink-500">
                  Latest: <span className="text-ink-300">{simOverlay.lastJoinHandle}</span>
                </div>
              )}
              {winningOddsPct !== null && (
                <div className="mt-1 text-[11px] font-medium text-em-300">
                  Your odds: {winningOddsPct}% ({cur.format(userStakeInr, 'INR')} staked)
                </div>
              )}
            </div>
          </div>

          <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-ink-800">
            <div
              className={cx(
                'h-full rounded-full transition-all duration-500',
                spec.kind === 'pool'
                  ? 'bg-em-500'
                  : 'bg-gold-400',
              )}
              style={{ width: `${Math.max(4, poolPct)}%` }}
            />
          </div>

          {spec.kind === 'doubling' && (
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-400">
              <span>Progression: 2x → 4x → 8x → 16x per join</span>
              <span className="num text-gold-300">
                Projected share: {cur.format(projectedShareInr, 'INR')}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Action Footer */}
      <div className="mt-4 space-y-3 border-t border-ink-800 pt-4">
        {canClaimDoubling && userJoinedEntry ? (
          <div className="rounded-xl border border-em-500/40 bg-em-900/35 p-3.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-em-300">Countdown Complete · Prize Ready</span>
              <span className="num font-semibold text-ink-100">
                Est. {cur.format(computeClaimableShareInr(liveBounty, userJoinedEntry), 'INR')}
              </span>
            </div>
            <button
              type="button"
              disabled={isBusy || !eligibility.allMet}
              onClick={() => onClaimDoubling(spec, liveBounty, userJoinedEntry)}
              className="btn btn-gold mt-3 w-full"
            >
              <Award size={16} />
              {isBusy ? 'Claiming prize…' : 'Claim & Withdraw Prize'}
            </button>
            {!eligibility.allMet && (
              <p className="mt-2 flex items-center gap-1.5 text-[11px] text-gold-300">
                <Lock size={12} /> Complete all 4 eligibility checks to claim.
              </p>
            )}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-ink-400">
                Entry amount (min {fmtInr(MIN_BOUNTY_ENTRY_INR)} ≈ ${inrToUsdtEntry(MIN_BOUNTY_ENTRY_INR, inrRate).toFixed(2)})
              </span>
              <span className="num text-ink-300">
                ≈ ${amtUsdt.toFixed(2)} USD / {amtUsdt.toFixed(4)} USDT
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {BOUNTY_ENTRY_PRESETS_INR.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setAmountInput(String(p))}
                  className={cx(
                    'num rounded-lg border px-2.5 py-1 text-xs font-medium transition',
                    amtInr === p
                      ? 'border-em-500 bg-em-900/50 text-em-300'
                      : 'border-ink-700 bg-ink-900 text-ink-300 hover:border-ink-500',
                  )}
                >
                  {fmtInr(p)}
                </button>
              ))}
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-ink-400">
                  ₹
                </span>
                <input
                  type="number"
                  min={MIN_BOUNTY_ENTRY_INR}
                  step="1"
                  inputMode="decimal"
                  aria-label={`Entry amount in INR for ${spec.title}`}
                  className="input num pl-7 pr-14 text-sm"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value.replace(/[^\d.]/g, ''))}
                />
                <button
                  type="button"
                  onClick={() => setAmountInput(String(Math.max(MIN_BOUNTY_ENTRY_INR, Math.floor(spendableEquivInr))))}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md border border-ink-700 px-2 py-0.5 text-[11px] text-ink-300 hover:border-ink-500"
                >
                  Max
                </button>
              </div>
              <button
                type="button"
                disabled={isBusy || !eligibility.allMet || !validAmount || liveBounty.status === 'drawing'}
                onClick={() => onJoin(spec, liveBounty, amtInr)}
                className={cx(
                  'btn sm:w-44',
                  spec.kind === 'pool' ? 'btn-primary' : 'btn-gold',
                )}
              >
                {!eligibility.allMet ? <Lock size={14} /> : <Sparkles size={14} />}
                {isBusy
                  ? 'Joining…'
                  : liveBounty.status === 'drawing'
                    ? 'Drawing…'
                    : spec.kind === 'pool'
                      ? 'Join Pool'
                      : 'Join 2x Bounty'}
              </button>
            </div>

            {lockHint && (
              <p className="flex items-center gap-1.5 text-[11px] text-gold-300">
                <Lock size={12} className="shrink-0" />
                <span>{lockHint}</span>
              </p>
            )}
          </>
        )}
      </div>
    </section>
  )
})

function BountiesPage() {
  const ws = useWorkspace()
  const cur = useDisplayCurrency()
  const toast = useToast()

  const simEnabled = Boolean(ws.settings?.bounties_simulation_enabled ?? true)
  const { sim, pushRealWinner } = useBountySimulation(simEnabled)

  useEffect(() => {
    const w = sim.latestAnnouncement
    if (!simEnabled || !w || w.isRealUser) return
    toast('info', `${w.handle} won ${fmtInr(w.prizeInr)} in ${w.bountyTitle}!`)
  }, [sim.latestAnnouncement?.id])

  const [firestoreBounties, setFirestoreBounties] = useState<Record<string, BountyDoc>>({})
  const [entriesByBounty, setEntriesByBounty] = useState<Record<string, BountyEntryDoc[]>>({})
  const [rulesNotice, setRulesNotice] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [payRailOverride, setPayRailOverride] = useState<Currency | null>(null)
  const [expiredMap, setExpiredMap] = useState<Record<string, number>>({})
  const [burstKey, setBurstKey] = useState(0)
  const [drawState, setDrawState] = useState<DrawState | null>(null)

  useEffect(() => {
    if (!ws.uid) return
    const unsubB = subscribeBounties(
      (docs) => {
        setRulesNotice(false)
        setFirestoreBounties(docs)
      },
      (err) => {
        if ((err as { code?: string }).code === 'permission-denied') {
          setRulesNotice(true)
        }
      },
    )
    const unsubE = subscribeBountyEntries(
      CANONICAL_BOUNTIES.map((x) => x.id),
      (map) => setEntriesByBounty(map),
      (err) => {
        if ((err as { code?: string }).code === 'permission-denied') {
          setRulesNotice(true)
        }
      },
    )
    return () => {
      unsubB()
      unsubE()
    }
  }, [ws.uid])

  const spendableInr = getAvailableBalance(ws.userDoc, 'live', 'INR')
  const spendableLiveUsdt = getAvailableBalance(ws.userDoc, 'live', 'USDT')
  const spendableDemoUsdt = getAvailableBalance(ws.userDoc, 'demo', 'USDT')

  const autoLivePayRail: Currency =
    spendableInr >= MIN_BOUNTY_ENTRY_INR || spendableLiveUsdt <= 0 ? 'INR' : 'USDT'
  const payCurrency: Currency = ws.isDemo ? 'USDT' : (payRailOverride ?? autoLivePayRail)
  const activeUsdtSpendable = ws.isDemo ? spendableDemoUsdt : spendableLiveUsdt

  const eligibility = useMemo(
    () =>
      evaluateBountyEligibility({
        user: ws.userDoc,
        isDemo: ws.isDemo,
        tradesCount: ws.trades.length,
        botsCount: ws.bots.length,
        confirmedDepositsCount: ws.confirmedDepositsCount,
      }),
    [ws.userDoc, ws.isDemo, ws.trades.length, ws.bots.length, ws.confirmedDepositsCount],
  )

  const resolvedBounties = useMemo(() => {
    const out: Record<string, BountyDoc> = {}
    for (const spec of CANONICAL_BOUNTIES) {
      out[spec.id] = firestoreBounties[spec.id] ?? buildSeedBountyDoc(spec)
    }
    return out
  }, [firestoreBounties])

  const { userWinningsInr, userWinCount } = useMemo(() => {
    const wins = ws.transactions.filter(
      (t) => Boolean(t.isDemo) === ws.isDemo && t.referenceType === 'bounty_win',
    )
    const totalInr = wins.reduce(
      (acc, t) => acc + (t.currency === 'INR' ? t.amount : usdtToInrEntry(t.amount, cur.inrRate)),
      0,
    )
    return { userWinningsInr: +totalInr.toFixed(2), userWinCount: wins.length }
  }, [ws.transactions, ws.isDemo, cur.inrRate])

  const myBountyEntries = useMemo(() => {
    if (!ws.uid) return []
    return Object.values(entriesByBounty)
      .flat()
      .filter((e) => e.userId === ws.uid)
      .sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1))
      .slice(0, 20)
  }, [entriesByBounty, ws.uid])

  const heroTotals = useMemo(() => {
    let totalPoolInr = 0
    let activeParticipants = 0
    for (const spec of CANONICAL_BOUNTIES) {
      const b = resolvedBounties[spec.id]
      const ov = sim.overlays[spec.id]
      totalPoolInr += b.currentPoolInr > 0 ? b.currentPoolInr : (simEnabled && ov ? ov.simPoolInr : 0)
      activeParticipants += b.participantCount > 0 ? b.participantCount : (simEnabled && ov ? ov.simParticipants : 0)
    }
    return {
      totalPoolInr: +totalPoolInr.toFixed(2),
      activeParticipants,
      payoutsTodayInr: simEnabled ? sim.totalAmbientPayoutsTodayInr : userWinningsInr,
    }
  }, [resolvedBounties, sim, simEnabled, userWinningsInr])

  const handleTimerExpire = useCallback((bountyId: string) => {
    setExpiredMap((prev) => (prev[bountyId] ? prev : { ...prev, [bountyId]: Date.now() }))
  }, [])

  // Pool draw animation effect
  useEffect(() => {
    if (!drawState || drawState.settledWinner) return
    const timer = window.setInterval(() => {
      const names = [
        ...drawState.candidates.map((c) => c.name),
        ...SIM_HANDLES.slice(0, 6),
      ]
      setDrawState((prev) =>
        prev && !prev.settledWinner
          ? { ...prev, rollingName: names[Math.floor(Math.random() * names.length)] }
          : prev,
      )
    }, 110)

    const settleTimeout = window.setTimeout(async () => {
      window.clearInterval(timer)
      const winner = pickWeightedCandidate(
        drawState.candidates.map((c) => c.entry).filter((x): x is BountyEntryDoc => Boolean(x)),
        drawState.userEntry?.userName ?? ws.userDoc?.name ?? 'Trader',
      )
      const userWon = Boolean(ws.userDoc && winner.uid === ws.userDoc.uid)
      const winnerEntry = winner.entry ?? drawState.userEntry

      try {
        if (ws.userDoc) {
          const res = await settlePoolBountyWinner({
            spec: drawState.spec,
            bounty: drawState.bounty,
            userDoc: ws.userDoc,
            mode: ws.tradingMode,
            inrRate: cur.inrRate,
            userWon,
            winnerUid: winner.uid,
            winnerName: winner.name,
            userEntry: winnerEntry,
          })
          setDrawState((prev) =>
            prev ? { ...prev, rollingName: winner.name, settledWinner: { name: winner.name, userWon, prizeInr: res.prizeInr } } : null,
          )
          pushRealWinner({
            bountyId: drawState.spec.id,
            bountyTitle: drawState.spec.title,
            kind: 'pool',
            handle: winner.name,
            prizeInr: res.prizeInr,
            roundNumber: drawState.bounty.roundNumber,
            multiplier: 1,
            isRealUser: userWon,
          })
          if (userWon) {
            setBurstKey((k) => k + 1)
            toast('ok', `Pool Bounty Won! ${fmtInr(res.prizeInr)} credited to your balance.`)
          } else {
            toast('info', `Pool round settled — Winner: ${winner.name}`)
          }
        }
      } catch (e) {
        toast('err', e instanceof Error ? e.message : 'Unable to settle pool draw')
        setDrawState(null)
      }
    }, 2200)

    return () => {
      window.clearInterval(timer)
      window.clearTimeout(settleTimeout)
    }
  }, [drawState?.bounty.id, drawState?.settledWinner])

  const handleJoin = useCallback(
    async (spec: BountySeedSpec, _bounty: BountyDoc, amountInr: number) => {
      if (!ws.userDoc) {
        toast('err', 'Workspace account still syncing — please wait a moment.')
        return
      }
      setBusyId(spec.id)
      try {
        const res = await joinBountyRound({
          spec,
          userDoc: ws.userDoc,
          mode: ws.tradingMode,
          amountInr,
          currencyPaid: payCurrency,
          inrRate: cur.inrRate,
          eligibility,
        })
        setExpiredMap((prev) => {
          const next = { ...prev }
          delete next[spec.id]
          return next
        })
        if (spec.kind === 'doubling') {
          toast('ok', `Joined ${spec.title} at ${res.bountyAfter.multiplier}x multiplier!`)
        } else {
          toast('ok', `Entered ${spec.title} with ${fmtInr(amountInr)}!`)
        }
        if (res.triggeredPoolDraw) {
          const allRoundEntries = [
            res.entry,
            ...(entriesByBounty[spec.id] ?? []).filter(
              (e) => e.roundNumber === res.bountyAfter.roundNumber && e.id !== res.entry.id,
            ),
          ]
          setDrawState({
            spec,
            bounty: res.bountyAfter,
            userEntry: res.entry,
            candidates: allRoundEntries.map((e) => ({ uid: e.userId, name: e.userName, entry: e })),
            rollingName: res.entry.userName,
            settledWinner: null,
          })
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Unable to join bounty'
        if (msg.toLowerCase().includes('permission')) {
          setRulesNotice(true)
          toast('err', 'Publish updated firestore.rules in Firebase Console to enable live bounty writes.')
        } else {
          toast('err', msg)
        }
      } finally {
        setBusyId(null)
      }
    },
    [ws.userDoc, ws.tradingMode, payCurrency, cur.inrRate, eligibility, entriesByBounty, toast],
  )

  const handleClaimDoubling = useCallback(
    async (spec: BountySeedSpec, bounty: BountyDoc, entry: BountyEntryDoc) => {
      if (!ws.userDoc) return
      setBusyId(spec.id)
      try {
        const res = await claimDoublingBountyPrize({
          spec,
          bounty,
          entry,
          userDoc: ws.userDoc,
          mode: ws.tradingMode,
          inrRate: cur.inrRate,
          eligibility,
        })
        setBurstKey((k) => k + 1)
        pushRealWinner({
          bountyId: spec.id,
          bountyTitle: spec.title,
          kind: 'doubling',
          handle: ws.userDoc.name || 'You',
          prizeInr: res.prizeInr,
          roundNumber: bounty.roundNumber,
          multiplier: Math.max(2, bounty.multiplier),
          isRealUser: true,
        })
        setExpiredMap((prev) => {
          const next = { ...prev }
          delete next[spec.id]
          return next
        })
        toast(
          'ok',
          `Claimed ${res.payoutCurrency === 'INR' ? fmtInr(res.payoutAmount, 2) : `${res.payoutAmount.toFixed(4)} USDT`}!`,
        )
      } catch (e) {
        toast('err', e instanceof Error ? e.message : 'Unable to claim prize')
      } finally {
        setBusyId(null)
      }
    },
    [ws.userDoc, ws.tradingMode, cur.inrRate, eligibility, pushRealWinner, toast],
  )

  const featuredSpecs = CANONICAL_BOUNTIES.filter((x) => x.featured)
  const secondarySpecs = CANONICAL_BOUNTIES.filter((x) => !x.featured)

  const renderArenaCard = (spec: BountySeedSpec) => {
    const bounty = resolvedBounties[spec.id]
    const roundEntries = (entriesByBounty[spec.id] ?? []).filter(
      (e) => e.roundNumber === bounty.roundNumber,
    )
    const userJoinedEntry =
      roundEntries.find((e) => e.userId === ws.uid && e.status === 'joined') ?? null
    return (
      <BountyArenaCard
        key={spec.id}
        spec={spec}
        liveBounty={bounty}
        simOverlay={sim.overlays[spec.id]}
        simEnabled={simEnabled}
        roundEntries={roundEntries}
        userJoinedEntry={userJoinedEntry}
        eligibility={eligibility}
        inrRate={cur.inrRate}
        isDemo={ws.isDemo}
        payCurrency={payCurrency}
        spendableInr={spendableInr}
        spendableUsdt={activeUsdtSpendable}
        busyId={busyId}
        expiredByTimer={Boolean(expiredMap[spec.id])}
        onTimerExpire={handleTimerExpire}
        onJoin={handleJoin}
        onClaimDoubling={handleClaimDoubling}
      />
    )
  }

  return (
    <div className="space-y-5">
      <CelebrationConfetti burstKey={burstKey} />

      {/* Header bar with Mode & Spendable Balance controls */}
      <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl border border-em-500/30 bg-em-900 text-em-300">
            <Trophy size={18} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-ink-100">Bounty Rewards Arena</h2>
              <span className="pill border border-em-500/30 bg-em-900 text-em-300">
                <span className="h-1.5 w-1.5 rounded-full bg-em-400 animate-pulse" />
                LIVE
              </span>
            </div>
            <p className="text-xs text-ink-400">
              Minimum entry {fmtInr(MIN_BOUNTY_ENTRY_INR)} (≈ ${inrToUsdtEntry(MIN_BOUNTY_ENTRY_INR, cur.inrRate).toFixed(2)} USD) ·{' '}
              1 USDT = {fmtInr(cur.inrRate, 2)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Tabs
            small
            value={ws.tradingMode}
            onChange={(m) => ws.setTradingMode(m)}
            tabs={[
              { id: 'demo', label: 'Demo Mode' },
              { id: 'live', label: 'Live Mode' },
            ]}
          />

          {!ws.isDemo && (
            <Tabs
              small
              value={payCurrency}
              onChange={(c) => setPayRailOverride(c)}
              tabs={[
                { id: 'INR', label: 'Pay ₹ INR' },
                { id: 'USDT', label: 'Pay USDT' },
              ]}
            />
          )}

          <div className="rounded-xl border border-ink-700 bg-ink-900 px-3 py-1.5 text-xs">
            <span className="text-ink-400">Spendable: </span>
            <span className="num font-semibold text-ink-100">
              {ws.isDemo
                ? `${fmt(spendableDemoUsdt)} demo USDT (${cur.format(spendableDemoUsdt, 'USDT')})`
                : payCurrency === 'INR'
                  ? `${fmtInr(spendableInr, 2)}`
                  : `${fmt(spendableLiveUsdt, 4)} USDT`}
            </span>
          </div>
        </div>
      </div>

      {rulesNotice && (
        <RiskNote>
          Updated Cloud Firestore rules for <code>bounties</code> are ready in <code>firestore.rules</code>. Paste &amp; publish them in your Firebase Console Rules tab to enable live multi-round Firestore entries and payouts.
        </RiskNote>
      )}

      {/* Hero Stats */}
      <HeroStatsStrip
        totalPoolInr={heroTotals.totalPoolInr}
        activeParticipants={heroTotals.activeParticipants}
        payoutsTodayInr={heroTotals.payoutsTodayInr}
        userWinningsInr={userWinningsInr}
        userWinCount={userWinCount}
        isDemo={ws.isDemo}
      />

      {/* Live Marquee Ticker */}
      <LiveBountyTicker items={sim.ticker} simEnabled={simEnabled} />

      {/* 4-Step Eligibility Gate */}
      <EligibilityGateBanner eligibility={eligibility} />

      {/* Dual Bounty Arena */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="eyebrow">Dual Bounty Arena</div>
            <h3 className="text-base font-semibold text-ink-100">
              Featured Pool Bounty &amp; 2x Doubling Bounty
            </h3>
          </div>
          <span className="text-xs text-ink-400">
            Both arenas enforce 4/4 verification and instant atomic wallet settlement
          </span>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">{featuredSpecs.map(renderArenaCard)}</div>
      </section>

      {/* Concurrent Live Bounties Grid */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="eyebrow text-gold-400">Concurrent Pools</div>
            <h3 className="text-base font-semibold text-ink-100">
              Flash, Mega, Grand Pools &amp; Prime 2x Vaults
            </h3>
          </div>
          <span className="text-xs text-ink-400">
            Active side-by-side rounds · {simEnabled ? 'live ambient flow active' : 'live user flow'}
          </span>
        </div>
        <div className="grid gap-4 md:grid-cols-2">{secondarySpecs.map(renderArenaCard)}</div>
      </section>

      {/* Recent Winners & User Bounty Entries */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title={
            <span className="flex items-center gap-2">
              <Flame size={15} className="text-gold-400" />
              <span>Recent Winners · Hall of Fame</span>
            </span>
          }
          right={<span className="text-xs text-ink-400">{sim.winners.length} recent draws</span>}
          pad={false}
        >
          {sim.winners.length ? (
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Winner</th>
                    <th>Arena</th>
                    <th>Mode</th>
                    <th className="text-right">Prize</th>
                    <th className="text-right">Time</th>
                  </tr>
                </thead>
                <tbody>
                  {sim.winners.slice(0, 8).map((w) => (
                    <tr key={w.id}>
                      <td className="font-medium text-ink-100">
                        {w.handle}
                        {w.isRealUser && (
                          <span className="pill ml-1.5 bg-em-900 text-em-300 text-[10px]">Verified</span>
                        )}
                      </td>
                      <td className="text-xs text-ink-300">{w.bountyTitle}</td>
                      <td>
                        <span
                          className={cx(
                            'pill text-[10px]',
                            w.kind === 'pool' ? 'bg-em-900 text-em-300' : 'bg-gold-900 text-gold-300',
                          )}
                        >
                          {w.kind === 'pool' ? `Pool #${w.roundNumber}` : `${w.multiplier}x #${w.roundNumber}`}
                        </span>
                      </td>
                      <td className="num text-right font-semibold text-em-300">
                        {cur.format(w.prizeInr, 'INR')}
                      </td>
                      <td className="text-right text-xs text-ink-400">{fmtDate(w.timestamp)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="No completed rounds yet" />
          )}
        </Card>

        <Card
          title={
            <span className="flex items-center gap-2">
              <Timer size={15} className="text-em-400" />
              <span>Your Bounty Entries</span>
            </span>
          }
          right={
            <Link to="/history" className="text-xs text-em-300">
              Full ledger
            </Link>
          }
          pad={false}
        >
          {myBountyEntries.length ? (
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Mode</th>
                    <th className="text-right">Entry</th>
                    <th className="text-right">Prize</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {myBountyEntries.map((e) => (
                    <tr key={e.id}>
                      <td className="text-xs text-ink-400">{fmtDate(e.createdAt)}</td>
                      <td>
                        <span className="capitalize text-xs text-ink-200">{e.kind} #{e.roundNumber}</span>
                        {e.isDemo && <DemoTag />}
                      </td>
                      <td className="num text-right text-xs">
                        {cur.format(e.amountInr, 'INR')}
                        <div className="text-[10px] text-ink-500">
                          {e.amountUsdt.toFixed(4)} USDT
                        </div>
                      </td>
                      <td className="num text-right text-xs font-medium text-em-300">
                        {e.prizeAmountInr > 0 ? cur.format(e.prizeAmountInr, 'INR') : '—'}
                      </td>
                      <td>
                        <Status s={e.status === 'won' || e.status === 'claimed' ? 'completed' : 'open'} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty
              title="No bounty entries yet"
              body="Complete all 4 eligibility checks above and join a Pool or 2x Doubling round from ₹10."
            />
          )}
        </Card>
      </div>

      {/* Pool Winner Draw Modal */}
      <Modal
        open={Boolean(drawState)}
        onClose={() => {
          if (drawState?.settledWinner) setDrawState(null)
        }}
        title={drawState ? `${drawState.spec.title} · Round #${drawState.bounty.roundNumber} Draw` : 'Pool Draw'}
      >
        {drawState && (
          <div className="space-y-4 text-center">
            <div className="rounded-2xl border border-em-500/30 bg-ink-900 p-6">
              <div className="eyebrow">
                {drawState.settledWinner ? 'Winner Selected' : 'Drawing Random Winner…'}
              </div>
              <div className="mt-3 text-2xl font-semibold text-ink-100">
                {drawState.settledWinner ? drawState.settledWinner.name : drawState.rollingName}
              </div>
              <div className="num mt-2 text-sm text-gold-300">
                Prize Pool: {cur.format(drawState.settledWinner?.prizeInr ?? drawState.bounty.currentPoolInr, 'INR')}
              </div>
            </div>

            {drawState.settledWinner ? (
              <>
                <p className="text-xs leading-relaxed text-ink-300">
                  {drawState.settledWinner.userWon
                    ? 'Congratulations! The full prize pool has been credited to your wallet balance and logged to your transaction ledger.'
                    : `${drawState.settledWinner.name} took this round's pool. Round #${drawState.bounty.roundNumber + 1} is now open!`}
                </p>
                <button
                  type="button"
                  className="btn btn-primary w-full"
                  onClick={() => setDrawState(null)}
                >
                  Continue to Round #{drawState.bounty.roundNumber + 1}
                </button>
              </>
            ) : (
              <div className="flex items-center justify-center gap-2 text-xs text-ink-400">
                <Zap size={14} className="animate-spin text-em-400" />
                <span>Selecting weighted winner from {drawState.candidates.length} entries…</span>
              </div>
            )}
          </div>
        )}
      </Modal>

      <RiskNote>
        Promotional bounty rounds settle cleanly in your active Demo or Live balance via atomic ledger entries. Simulated ambient feed activity illustrates live community pace locally and never affects your real balance or deducts funds.
      </RiskNote>
    </div>
  )
}
