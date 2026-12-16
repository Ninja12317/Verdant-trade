import { useEffect, useState } from 'react'
import { CANONICAL_BOUNTIES, type BountyKind, type BountySeedSpec } from './bounties'

export const SIM_HANDLES = [
  'Rohan_M',
  'Ananya.T',
  'Vikram99',
  'Kabir_FX',
  'Neha_V',
  'Dev_K',
  'Aarav.S',
  'Priya_N',
  'Marco_T',
  'Sora_K',
  'Elena_V',
  'Arjun_R',
  'Kiran.P',
  'Tanya_G',
  'Liam_D',
  'Zara_M',
] as const

export type SimulatedActivityItem = {
  id: string
  bountyId: string
  bountyTitle: string
  kind: BountyKind
  action: 'joined' | 'won' | 'doubled'
  handle: string
  amountInr: number
  multiplier?: number
  roundNumber: number
  timestamp: string
}

export type SimulatedWinnerRecord = {
  id: string
  bountyId: string
  bountyTitle: string
  kind: BountyKind
  handle: string
  prizeInr: number
  roundNumber: number
  multiplier: number
  timestamp: string
  isRealUser?: boolean
}

export type SimulatedBountyOverlay = {
  bountyId: string
  kind: BountyKind
  simPoolInr: number
  simParticipants: number
  simMultiplier: number
  simRound: number
  simEndsAtMs: number
  lastJoinHandle: string | null
  lastPulseAt: number
}

export type BountySimulationState = {
  overlays: Record<string, SimulatedBountyOverlay>
  ticker: SimulatedActivityItem[]
  winners: SimulatedWinnerRecord[]
  totalAmbientPayoutsTodayInr: number
  totalAmbientParticipants: number
  latestAnnouncement: SimulatedWinnerRecord | null
}

const ENTRY_AMOUNTS = [10, 20, 50, 100, 150, 250, 500, 1000] as const

function pickRandom<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]
}

function createInitialOverlay(spec: BountySeedSpec, idx: number, nowMs: number): SimulatedBountyOverlay {
  if (spec.kind === 'pool') {
    const startPct = 0.28 + ((idx * 0.17) % 0.45)
    const simPoolInr = Math.round((spec.targetAmountInr * startPct) / 10) * 10
    return {
      bountyId: spec.id,
      kind: 'pool',
      simPoolInr,
      simParticipants: 4 + idx * 3,
      simMultiplier: 1,
      simRound: 10 + idx * 4,
      simEndsAtMs: 0,
      lastJoinHandle: SIM_HANDLES[idx % SIM_HANDLES.length],
      lastPulseAt: nowMs,
    }
  }
  const durationMs = (spec.durationSec ?? 180) * 1000
  const staggeredRemaining = Math.max(45_000, durationMs - idx * 35_000)
  const mult = idx % 2 === 0 ? 4 : 8
  return {
    bountyId: spec.id,
    kind: 'doubling',
    simPoolInr: Math.min(spec.maxCapInr, spec.baseEntryInr * 10 * mult),
    simParticipants: 3 + idx,
    simMultiplier: mult,
    simRound: 18 + idx * 3,
    simEndsAtMs: nowMs + staggeredRemaining,
    lastJoinHandle: SIM_HANDLES[(idx + 2) % SIM_HANDLES.length],
    lastPulseAt: nowMs,
  }
}

export function createInitialSimulationState(nowMs = Date.now()): BountySimulationState {
  const overlays: Record<string, SimulatedBountyOverlay> = {}
  CANONICAL_BOUNTIES.forEach((spec, idx) => {
    overlays[spec.id] = createInitialOverlay(spec, idx, nowMs)
  })

  const initialWinners: SimulatedWinnerRecord[] = [
    {
      id: 'sim_w_1',
      bountyId: 'pool_flash_1000',
      bountyTitle: 'Flash Pool Bounty',
      kind: 'pool',
      handle: 'Rohan_M',
      prizeInr: 1000,
      roundNumber: 17,
      multiplier: 1,
      timestamp: new Date(nowMs - 45_000).toISOString(),
    },
    {
      id: 'sim_w_2',
      bountyId: 'doubling_sprint_180',
      bountyTitle: '2x Doubling Bounty · Escalating Timer',
      kind: 'doubling',
      handle: 'Ananya.T',
      prizeInr: 1280,
      roundNumber: 20,
      multiplier: 16,
      timestamp: new Date(nowMs - 110_000).toISOString(),
    },
    {
      id: 'sim_w_3',
      bountyId: 'pool_emerald_5000',
      bountyTitle: 'Pool Bounty · Winner Takes All',
      kind: 'pool',
      handle: 'Vikram99',
      prizeInr: 5000,
      roundNumber: 9,
      multiplier: 1,
      timestamp: new Date(nowMs - 240_000).toISOString(),
    },
    {
      id: 'sim_w_4',
      bountyId: 'doubling_prime_300',
      bountyTitle: 'Prime 2x Doubling Vault',
      kind: 'doubling',
      handle: 'Kabir_FX',
      prizeInr: 3200,
      roundNumber: 14,
      multiplier: 32,
      timestamp: new Date(nowMs - 420_000).toISOString(),
    },
  ]

  const initialTicker: SimulatedActivityItem[] = [
    {
      id: 'sim_t_1',
      bountyId: 'pool_emerald_5000',
      bountyTitle: 'Pool Bounty',
      kind: 'pool',
      action: 'joined',
      handle: 'Neha_V',
      amountInr: 250,
      roundNumber: 10,
      timestamp: new Date(nowMs - 12_000).toISOString(),
    },
    {
      id: 'sim_t_2',
      bountyId: 'doubling_sprint_180',
      bountyTitle: '2x Doubling Bounty',
      kind: 'doubling',
      action: 'doubled',
      handle: 'Dev_K',
      amountInr: 100,
      multiplier: 8,
      roundNumber: 21,
      timestamp: new Date(nowMs - 25_000).toISOString(),
    },
    {
      id: 'sim_t_3',
      bountyId: 'pool_flash_1000',
      bountyTitle: 'Flash Pool',
      kind: 'pool',
      action: 'won',
      handle: 'Rohan_M',
      amountInr: 1000,
      roundNumber: 17,
      timestamp: new Date(nowMs - 45_000).toISOString(),
    },
  ]

  return {
    overlays,
    ticker: initialTicker,
    winners: initialWinners,
    totalAmbientPayoutsTodayInr: 148_500,
    totalAmbientParticipants: 48,
    latestAnnouncement: null,
  }
}

export function stepSimulationState(prev: BountySimulationState, nowMs = Date.now()): BountySimulationState {
  const overlays = { ...prev.overlays }
  let ticker = [...prev.ticker]
  let winners = [...prev.winners]
  let totalPayouts = prev.totalAmbientPayoutsTodayInr
  let totalParticipants = prev.totalAmbientParticipants
  let latestAnnouncement: SimulatedWinnerRecord | null = null

  // 1. Rotate expired doubling simulated rounds cleanly
  for (const spec of CANONICAL_BOUNTIES) {
    if (spec.kind !== 'doubling') continue
    const ov = overlays[spec.id]
    if (!ov || ov.simEndsAtMs > nowMs) continue

    const winHandle = ov.lastJoinHandle ?? pickRandom(SIM_HANDLES)
    const prizeInr = Math.min(spec.maxCapInr, Math.max(200, Math.round(ov.simPoolInr / Math.max(1, ov.simParticipants))))
    const winnerRec: SimulatedWinnerRecord = {
      id: `sim_win_${nowMs}_${spec.id}`,
      bountyId: spec.id,
      bountyTitle: spec.title,
      kind: 'doubling',
      handle: winHandle,
      prizeInr,
      roundNumber: ov.simRound,
      multiplier: ov.simMultiplier,
      timestamp: new Date(nowMs).toISOString(),
    }
    winners = [winnerRec, ...winners].slice(0, 14)
    const tickItem: SimulatedActivityItem = {
      id: `sim_tik_${nowMs}_${spec.id}`,
      bountyId: spec.id,
      bountyTitle: spec.tierLabel,
      kind: 'doubling',
      action: 'won',
      handle: winHandle,
      amountInr: prizeInr,
      multiplier: ov.simMultiplier,
      roundNumber: ov.simRound,
      timestamp: new Date(nowMs).toISOString(),
    }
    ticker = [tickItem, ...ticker].slice(0, 20)
    totalPayouts += prizeInr
    latestAnnouncement = winnerRec

    const durationMs = (spec.durationSec ?? 180) * 1000
    overlays[spec.id] = {
      ...ov,
      simPoolInr: spec.baseEntryInr * 2,
      simParticipants: 1,
      simMultiplier: 2,
      simRound: ov.simRound + 1,
      simEndsAtMs: nowMs + durationMs,
      lastJoinHandle: pickRandom(SIM_HANDLES),
      lastPulseAt: nowMs,
    }
  }

  // 2. Pick one active bounty to receive a simulated trader join
  const spec = pickRandom(CANONICAL_BOUNTIES)
  const ov = overlays[spec.id]
  if (ov) {
    const handle = pickRandom(SIM_HANDLES)
    const rawJoin = pickRandom(ENTRY_AMOUNTS)
    const joinAmt = spec.targetAmountInr <= 1000 ? Math.min(250, rawJoin) : rawJoin

    if (spec.kind === 'pool') {
      const nextPool = ov.simPoolInr + joinAmt
      if (nextPool >= spec.targetAmountInr) {
        const prize = spec.targetAmountInr
        const winnerRec: SimulatedWinnerRecord = {
          id: `sim_win_${nowMs}_${spec.id}`,
          bountyId: spec.id,
          bountyTitle: spec.title,
          kind: 'pool',
          handle,
          prizeInr: prize,
          roundNumber: ov.simRound,
          multiplier: 1,
          timestamp: new Date(nowMs).toISOString(),
        }
        winners = [winnerRec, ...winners].slice(0, 14)
        const winTick: SimulatedActivityItem = {
          id: `sim_tik_${nowMs}_${spec.id}`,
          bountyId: spec.id,
          bountyTitle: spec.tierLabel,
          kind: 'pool',
          action: 'won',
          handle,
          amountInr: prize,
          roundNumber: ov.simRound,
          timestamp: new Date(nowMs).toISOString(),
        }
        ticker = [winTick, ...ticker].slice(0, 20)
        totalPayouts += prize
        latestAnnouncement = winnerRec
        overlays[spec.id] = {
          ...ov,
          simPoolInr: Math.round(spec.targetAmountInr * 0.08),
          simParticipants: 2,
          simRound: ov.simRound + 1,
          lastJoinHandle: handle,
          lastPulseAt: nowMs,
        }
      } else {
        overlays[spec.id] = {
          ...ov,
          simPoolInr: nextPool,
          simParticipants: ov.simParticipants + 1,
          lastJoinHandle: handle,
          lastPulseAt: nowMs,
        }
        totalParticipants += 1
        const joinTick: SimulatedActivityItem = {
          id: `sim_tik_${nowMs}_${spec.id}`,
          bountyId: spec.id,
          bountyTitle: spec.tierLabel,
          kind: 'pool',
          action: 'joined',
          handle,
          amountInr: joinAmt,
          roundNumber: ov.simRound,
          timestamp: new Date(nowMs).toISOString(),
        }
        ticker = [joinTick, ...ticker].slice(0, 20)
      }
    } else {
      const nextMult = Math.min(256, ov.simMultiplier * 2)
      const nextPool = Math.min(spec.maxCapInr, (ov.simPoolInr + joinAmt) * 2)
      overlays[spec.id] = {
        ...ov,
        simPoolInr: nextPool,
        simParticipants: ov.simParticipants + 1,
        simMultiplier: nextMult,
        lastJoinHandle: handle,
        lastPulseAt: nowMs,
      }
      totalParticipants += 1
      const dblTick: SimulatedActivityItem = {
        id: `sim_tik_${nowMs}_${spec.id}`,
        bountyId: spec.id,
        bountyTitle: spec.tierLabel,
        kind: 'doubling',
        action: 'doubled',
        handle,
        amountInr: joinAmt,
        multiplier: nextMult,
        roundNumber: ov.simRound,
        timestamp: new Date(nowMs).toISOString(),
      }
      ticker = [dblTick, ...ticker].slice(0, 20)
    }
  }

  return {
    overlays,
    ticker,
    winners,
    totalAmbientPayoutsTodayInr: totalPayouts,
    totalAmbientParticipants: totalParticipants,
    latestAnnouncement,
  }
}

export function useBountySimulation(enabled: boolean): {
  sim: BountySimulationState
  pushRealWinner: (w: Omit<SimulatedWinnerRecord, 'id' | 'timestamp'>) => void
} {
  const [sim, setSim] = useState<BountySimulationState>(() => createInitialSimulationState())

  useEffect(() => {
    if (!enabled) return
    const timer = window.setInterval(() => {
      setSim((prev) => stepSimulationState(prev, Date.now()))
    }, 3400)
    return () => window.clearInterval(timer)
  }, [enabled])

  const pushRealWinner = (w: Omit<SimulatedWinnerRecord, 'id' | 'timestamp'>) => {
    const nowIso = new Date().toISOString()
    const item: SimulatedWinnerRecord = {
      ...w,
      id: `real_win_${Date.now()}`,
      timestamp: nowIso,
      isRealUser: true,
    }
    const realTick: SimulatedActivityItem = {
      id: `real_tik_${Date.now()}`,
      bountyId: w.bountyId,
      bountyTitle: w.bountyTitle,
      kind: w.kind,
      action: 'won',
      handle: w.handle,
      amountInr: w.prizeInr,
      multiplier: w.multiplier,
      roundNumber: w.roundNumber,
      timestamp: nowIso,
    }
    setSim((prev) => ({
      ...prev,
      winners: [item, ...prev.winners].slice(0, 14),
      ticker: [realTick, ...prev.ticker].slice(0, 20),
      totalAmbientPayoutsTodayInr: prev.totalAmbientPayoutsTodayInr + w.prizeInr,
      latestAnnouncement: item,
    }))
  }

  return { sim, pushRealWinner }
}
