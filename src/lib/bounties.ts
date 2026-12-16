import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore'
import { db } from './firebase'
import { fail, inr, newId, safeDocId, type Currency, type TransactionDoc, type UserDoc } from './firestore-core'
import { getAvailableBalance, type TradingMode } from './balance'

export type BountyKind = 'pool' | 'doubling'
export type BountyStatus = 'active' | 'drawing' | 'claimable' | 'completed'
export type BountyEntryStatus = 'joined' | 'won' | 'claimed' | 'settled'

export const MIN_BOUNTY_ENTRY_INR = 10
export const MIN_BOUNTY_DEPOSIT_INR = 500
export const MIN_BOUNTY_TRADE_VOLUME_USDT = 10
export const MIN_BOUNTY_ACTIVE_REFERRALS = 1
export const BOUNTY_ENTRY_PRESETS_INR = [10, 50, 100, 500] as const

export type BountyDoc = {
  id: string
  title: string
  kind: BountyKind
  tierLabel: string
  targetAmountInr: number
  currentPoolInr: number
  baseEntryInr: number
  multiplier: number
  maxCapInr: number
  participantCount: number
  roundNumber: number
  status: BountyStatus
  winnerUid: string | null
  winnerName: string | null
  prizeAwardedInr: number
  startsAt: string
  endsAt: string | null
  createdAt: string
  updatedAt: string
}

export type BountyEntryDoc = {
  id: string
  bountyId: string
  roundNumber: number
  userId: string
  userName: string
  kind: BountyKind
  amountInr: number
  amountUsdt: number
  currencyPaid: Currency
  multiplierAtJoin: number
  isDemo: boolean
  status: BountyEntryStatus
  prizeAmountInr: number
  claimedAt: string | null
  createdAt: string
  updatedAt: string
}

export type BountySeedSpec = {
  id: string
  title: string
  kind: BountyKind
  tierLabel: string
  targetAmountInr: number
  baseEntryInr: number
  maxCapInr: number
  durationSec: number | null
  description: string
  featured: boolean
}

export const CANONICAL_BOUNTIES: BountySeedSpec[] = [
  {
    id: 'pool_emerald_5000',
    title: 'Pool Bounty · Winner Takes All',
    kind: 'pool',
    tierLabel: '₹5,000 Arena Pool',
    targetAmountInr: 5000,
    baseEntryInr: 10,
    maxCapInr: 5000,
    durationSec: null,
    description: 'Every ₹10+ entry grows the shared pool. At 100% fill, one entrant wins the full pool.',
    featured: true,
  },
  {
    id: 'doubling_sprint_180',
    title: '2x Doubling Bounty · Escalating Timer',
    kind: 'doubling',
    tierLabel: '2x Timed Vault',
    targetAmountInr: 10000,
    baseEntryInr: 10,
    maxCapInr: 50000,
    durationSec: 90,
    description: 'Each new participant doubles the displayed prize multiplier. Claim when the timer hits 00:00:00.',
    featured: true,
  },
  {
    id: 'pool_flash_1000',
    title: 'Flash Pool Bounty',
    kind: 'pool',
    tierLabel: '₹1,000 Flash Pool',
    targetAmountInr: 1000,
    baseEntryInr: 10,
    maxCapInr: 1000,
    durationSec: null,
    description: 'Fast-filling micro pool with frequent random draws.',
    featured: false,
  },
  {
    id: 'pool_mega_10000',
    title: 'Mega Pool Bounty',
    kind: 'pool',
    tierLabel: '₹10,000 Mega Pool',
    targetAmountInr: 10000,
    baseEntryInr: 10,
    maxCapInr: 10000,
    durationSec: null,
    description: 'Mid-tier high-value pool with live weighted odds.',
    featured: false,
  },
  {
    id: 'pool_grand_25000',
    title: 'Grand Pool Bounty',
    kind: 'pool',
    tierLabel: '₹25,000 Grand Pool',
    targetAmountInr: 25000,
    baseEntryInr: 10,
    maxCapInr: 25000,
    durationSec: null,
    description: 'Flagship jackpot pool with full winner-takes-all payout.',
    featured: false,
  },
  {
    id: 'doubling_prime_300',
    title: 'Prime 2x Doubling Vault',
    kind: 'doubling',
    tierLabel: '5m Prime Escalator',
    targetAmountInr: 25000,
    baseEntryInr: 10,
    maxCapInr: 100000,
    durationSec: 300,
    description: 'Longer countdown window allowing deeper 2x multiplier escalations.',
    featured: false,
  },
]

export function inrToUsdtEntry(amountInr: number, inrRate: number): number {
  const rate = inrRate > 0 ? inrRate : 84
  return Math.max(0.0001, +(Number(amountInr) / rate).toFixed(6))
}

export function usdtToInrEntry(amountUsdt: number, inrRate: number): number {
  const rate = inrRate > 0 ? inrRate : 84
  return +(Number(amountUsdt) * rate).toFixed(2)
}

export type EligibilityCriterion = {
  key: 'email' | 'deposit' | 'tradeVolume' | 'referral'
  label: string
  description: string
  progressText: string
  progressPct: number
  met: boolean
  demoPreview?: boolean
  actionTo: '/profile' | '/deposit' | '/trade' | '/referral'
  actionLabel: string
}

export type BountyEligibility = {
  criteria: EligibilityCriterion[]
  completedCount: number
  totalCount: number
  allMet: boolean
  isDemo: boolean
  totalDepositsInr: number
  tradeVolumeUsdt: number
  activeRealReferralsCount: number
}

export function evaluateBountyEligibility(params: {
  user: { emailVerified?: boolean; demoBalance?: number } | null | undefined
  isDemo: boolean
  inrRate: number
  confirmedInrDeposits?: Array<{ amountInr: number; status?: string }>
  confirmedCryptoDeposits?: Array<{ credited?: number; amount?: number; status?: string }>
  trades?: Array<{ price: number; qty: number; isDemo?: boolean }>
  activeRealReferralsCount?: number
}): BountyEligibility {
  const {
    user,
    isDemo,
    inrRate,
    confirmedInrDeposits = [],
    confirmedCryptoDeposits = [],
    trades = [],
    activeRealReferralsCount = 0,
  } = params

  const emailMet = Boolean(user?.emailVerified)

  const inrSum = confirmedInrDeposits
    .filter((d) => d.status === 'confirmed')
    .reduce((acc, d) => acc + Number(d.amountInr || 0), 0)
  const cryptoSumInr = confirmedCryptoDeposits
    .filter((d) => d.status === 'confirmed')
    .reduce((acc, d) => acc + usdtToInrEntry(Number(d.credited ?? d.amount ?? 0), inrRate), 0)
  const totalRealDepositsInr = +(inrSum + cryptoSumInr).toFixed(2)
  const demoFunded = Number(user?.demoBalance ?? 0) > 0
  const effectiveDepositInr = isDemo && totalRealDepositsInr < MIN_BOUNTY_DEPOSIT_INR && demoFunded
    ? Math.max(totalRealDepositsInr, usdtToInrEntry(Number(user?.demoBalance ?? 10000), inrRate))
    : totalRealDepositsInr
  const depositMet = isDemo ? demoFunded || totalRealDepositsInr >= MIN_BOUNTY_DEPOSIT_INR : totalRealDepositsInr >= MIN_BOUNTY_DEPOSIT_INR
  const depositPct = Math.min(100, Math.round((effectiveDepositInr / MIN_BOUNTY_DEPOSIT_INR) * 100))
  const minDepositUsd = inrToUsdtEntry(MIN_BOUNTY_DEPOSIT_INR, inrRate).toFixed(2)

  const modeTrades = trades.filter((t) => Boolean(t.isDemo) === Boolean(isDemo))
  const tradeVolumeUsdt = +modeTrades
    .reduce((acc, t) => acc + Math.abs(Number(t.price || 0) * Number(t.qty || 0)), 0)
    .toFixed(2)
  const volumeMet = tradeVolumeUsdt >= MIN_BOUNTY_TRADE_VOLUME_USDT
  const volumePct = Math.min(100, Math.round((tradeVolumeUsdt / MIN_BOUNTY_TRADE_VOLUME_USDT) * 100))

  const referralMet = isDemo ? activeRealReferralsCount >= MIN_BOUNTY_ACTIVE_REFERRALS || isDemo : activeRealReferralsCount >= MIN_BOUNTY_ACTIVE_REFERRALS
  const referralCountForDisplay = isDemo && activeRealReferralsCount === 0 ? 1 : activeRealReferralsCount

  const criteria: EligibilityCriterion[] = [
    {
      key: 'email',
      label: 'Verified Account Email',
      description: emailMet ? 'Email verified & active' : 'Verify your account email to unlock bounties',
      progressText: emailMet ? 'Verified' : 'Unverified',
      progressPct: emailMet ? 100 : 0,
      met: emailMet,
      actionTo: '/profile',
      actionLabel: 'Verify email',
    },
    {
      key: 'deposit',
      label: `Min ₹${MIN_BOUNTY_DEPOSIT_INR} Deposit`,
      description: isDemo
        ? 'Demo virtual funds active for testing'
        : `Confirmed deposits ≥ ₹${MIN_BOUNTY_DEPOSIT_INR} (≈ $${minDepositUsd} USD)`,
      progressText: `${inr(Math.min(MIN_BOUNTY_DEPOSIT_INR, Math.round(totalRealDepositsInr)))} / ₹${MIN_BOUNTY_DEPOSIT_INR}`,
      progressPct: depositPct,
      met: depositMet,
      demoPreview: isDemo && totalRealDepositsInr < MIN_BOUNTY_DEPOSIT_INR && depositMet,
      actionTo: '/deposit',
      actionLabel: 'Deposit',
    },
    {
      key: 'tradeVolume',
      label: `Min $${MIN_BOUNTY_TRADE_VOLUME_USDT} Trading Volume`,
      description: isDemo
        ? `Execute $${MIN_BOUNTY_TRADE_VOLUME_USDT}+ spot volume in Demo Mode`
        : `Execute $${MIN_BOUNTY_TRADE_VOLUME_USDT}+ spot trading volume in Live Mode`,
      progressText: `$${tradeVolumeUsdt.toFixed(2)} / $${MIN_BOUNTY_TRADE_VOLUME_USDT}.00`,
      progressPct: volumePct,
      met: volumeMet,
      actionTo: '/trade',
      actionLabel: 'Trade Now',
    },
    {
      key: 'referral',
      label: '1+ Active Real Referral',
      description: isDemo
        ? 'Demo referral preview active for testing'
        : 'At least 1 active invited user (logged in within 30d)',
      progressText: isDemo && activeRealReferralsCount === 0 ? 'Demo Active (1 / 1)' : `${referralCountForDisplay} / 1 Active Invite`,
      progressPct: referralMet ? 100 : 0,
      met: referralMet,
      demoPreview: isDemo && activeRealReferralsCount === 0,
      actionTo: '/referral',
      actionLabel: 'Invite Friends',
    },
  ]

  const completedCount = criteria.filter((c) => c.met).length
  return {
    criteria,
    completedCount,
    totalCount: criteria.length,
    allMet: completedCount === criteria.length,
    isDemo,
    totalDepositsInr: totalRealDepositsInr,
    tradeVolumeUsdt,
    activeRealReferralsCount,
  }
}

export function buildSeedBountyDoc(spec: BountySeedSpec, nowIso = new Date().toISOString()): BountyDoc {
  const endsAt = spec.durationSec ? new Date(Date.parse(nowIso) + spec.durationSec * 1000).toISOString() : null
  return {
    id: spec.id,
    title: spec.title,
    kind: spec.kind,
    tierLabel: spec.tierLabel,
    targetAmountInr: spec.targetAmountInr,
    currentPoolInr: 0,
    baseEntryInr: spec.baseEntryInr,
    multiplier: 1,
    maxCapInr: spec.maxCapInr,
    participantCount: 0,
    roundNumber: 1,
    status: 'active',
    winnerUid: null,
    winnerName: null,
    prizeAwardedInr: 0,
    startsAt: nowIso,
    endsAt,
    createdAt: nowIso,
    updatedAt: nowIso,
  }
}

export function specFromBountyDoc(b: BountyDoc): BountySeedSpec {
  const matched = CANONICAL_BOUNTIES.find((x) => x.id === b.id)
  if (matched) return matched
  const durationSec =
    b.kind === 'doubling' && b.endsAt
      ? Math.max(60, Math.round((Date.parse(b.endsAt) - Date.parse(b.startsAt)) / 1000) || 120)
      : b.kind === 'doubling'
        ? 120
        : null
  return {
    id: b.id,
    title: b.title,
    kind: b.kind,
    tierLabel: b.tierLabel,
    targetAmountInr: b.targetAmountInr,
    baseEntryInr: b.baseEntryInr,
    maxCapInr: b.maxCapInr,
    durationSec,
    description:
      b.kind === 'pool'
        ? 'Shared live prize pool settled atomically to a random round entrant at 100% fill.'
        : 'Escalating live multiplier bounty claimed once the countdown completes.',
    featured: true,
  }
}

export function computeClaimableShareInr(
  bounty: Pick<BountyDoc, 'currentPoolInr' | 'participantCount' | 'maxCapInr'>,
  entry: Pick<BountyEntryDoc, 'amountInr'>,
): number {
  const share = +(bounty.currentPoolInr / Math.max(1, bounty.participantCount)).toFixed(2)
  const guaranteedMin = Math.min(bounty.maxCapInr, +(entry.amountInr * 2).toFixed(2))
  return Math.min(bounty.maxCapInr, Math.max(guaranteedMin, share))
}

function makeBountyTxDoc(input: {
  idempotencyKey: string
  userId: string
  type: 'adjustment' | 'reward'
  amount: number
  currency: Currency
  referenceType: 'bounty_entry' | 'bounty_win'
  referenceId: string
  balanceAfter: number
  note: string
  isDemo: boolean
  now: string
}): { docId: string; row: TransactionDoc } {
  const docId = `tx_${safeDocId(input.idempotencyKey)}`
  return {
    docId,
    row: {
      id: docId,
      txId: newId('TX'),
      userId: input.userId,
      type: input.type,
      amount: input.amount,
      currency: input.currency,
      network: null,
      fee: 0,
      commission: 0,
      status: 'completed',
      txHash: null,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      idempotencyKey: input.idempotencyKey,
      balanceAfter: Math.max(0, +input.balanceAfter.toFixed(8)),
      note: input.note.slice(0, 500),
      isDemo: input.isDemo,
      createdAt: input.now,
      updatedAt: input.now,
    },
  }
}

function makeBountyNotification(userId: string, title: string, body: string, now: string) {
  const id = newId('NTF')
  return {
    id,
    row: {
      id,
      userId,
      kind: 'reward',
      title: title.slice(0, 200),
      body: body.slice(0, 1000),
      read: false,
      emailQueued: false,
      createdAt: now,
    },
  }
}

export function subscribeBounties(
  onUpdate: (docs: Record<string, BountyDoc>) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'bounties'), limit(30)),
    (snap) => {
      const next: Record<string, BountyDoc> = {}
      for (const d of snap.docs) {
        const data = d.data() as BountyDoc
        next[d.id] = { ...data, id: d.id }
      }
      onUpdate(next)
    },
    (err) => {
      onError?.(err)
    },
  )
}

export function subscribeBountyEntries(
  bountyIds: string[],
  onEntries: (byBounty: Record<string, BountyEntryDoc[]>) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  if (!bountyIds.length) {
    onEntries({})
    return () => {}
  }
  const map: Record<string, BountyEntryDoc[]> = {}
  const unsubs = bountyIds.map((bountyId) =>
    onSnapshot(
      query(collection(db, 'bounties', bountyId, 'entries'), limit(60)),
      (snap) => {
        const rows = snap.docs
          .map((d) => d.data() as BountyEntryDoc)
          .sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1))
        map[bountyId] = rows
        onEntries({ ...map })
      },
      (err) => {
        onError?.(err)
      },
    ),
  )
  return () => {
    for (const u of unsubs) u()
  }
}

export async function createLiveBountyRound(spec: BountySeedSpec): Promise<BountyDoc> {
  const now = new Date().toISOString()
  const ref = doc(db, 'bounties', spec.id)
  const fresh = buildSeedBountyDoc(spec, now)
  const batch = writeBatch(db)
  batch.set(ref, fresh)
  await batch.commit()
  return fresh
}

export async function joinBountyRound(params: {
  spec: BountySeedSpec
  liveBounty?: BountyDoc | null
  userDoc: UserDoc
  mode: TradingMode
  amountInr: number
  currencyPaid: Currency
  inrRate: number
  eligibility: BountyEligibility
}): Promise<{
  entry: BountyEntryDoc
  bountyAfter: BountyDoc
  triggeredPoolDraw: boolean
}> {
  const { spec, userDoc, mode, amountInr, currencyPaid, inrRate, eligibility } = params
  if (!eligibility.allMet) {
    fail(`Complete all 4 eligibility criteria (${eligibility.completedCount}/4 done) before joining.`)
  }
  const cleanInr = +Number(amountInr).toFixed(2)
  if (!Number.isFinite(cleanInr) || cleanInr < MIN_BOUNTY_ENTRY_INR) {
    fail(`Minimum bounty entry is ₹${MIN_BOUNTY_ENTRY_INR}.`)
  }

  const isDemo = mode === 'demo'
  const effectiveCurrency: Currency = isDemo ? 'USDT' : currencyPaid
  const amountUsdt = inrToUsdtEntry(cleanInr, inrRate)
  const debitAmount = effectiveCurrency === 'INR' ? cleanInr : amountUsdt

  const spendable = getAvailableBalance(userDoc, mode, effectiveCurrency)
  if (spendable + 1e-8 < debitAmount) {
    fail(
      effectiveCurrency === 'INR'
        ? `Insufficient INR balance (available ${inr(spendable)}).`
        : `Insufficient ${isDemo ? 'demo ' : ''}USDT balance (available ${spendable.toFixed(4)} USDT).`,
    )
  }

  const now = new Date().toISOString()
  const balanceField = isDemo ? 'demoBalance' : effectiveCurrency === 'INR' ? 'balanceInr' : 'balance'
  const prevBalance = Number(userDoc[balanceField] ?? 0)
  const balanceAfter = Math.max(0, +(prevBalance - debitAmount).toFixed(8))
  const entryId = newId('BNT')

  // Demo Mode stays 100% isolated from real Firestore `bounties` collection while crediting/debiting user Demo ledger!
  if (isDemo) {
    const baseRound = params.liveBounty ?? buildSeedBountyDoc(spec, now)
    let nextMultiplier = baseRound.multiplier
    let nextPoolInr: number
    let nextStatus: BountyStatus = 'active'
    let triggeredPoolDraw = false
    let endsAt = baseRound.endsAt

    if (spec.kind === 'pool') {
      nextPoolInr = +(baseRound.currentPoolInr + cleanInr).toFixed(2)
      if (nextPoolInr >= baseRound.targetAmountInr) {
        nextStatus = 'drawing'
        triggeredPoolDraw = true
      }
    } else {
      nextMultiplier =
        baseRound.participantCount === 0 ? 2 : Math.min(4096, Math.max(2, baseRound.multiplier * 2))
      const grown = baseRound.currentPoolInr > 0 ? baseRound.currentPoolInr + cleanInr : cleanInr
      nextPoolInr = Math.min(baseRound.maxCapInr, +(grown * 2).toFixed(2))
      if (baseRound.participantCount === 0 || !endsAt || Date.parse(endsAt) <= Date.now()) {
        endsAt = new Date(Date.now() + (spec.durationSec ?? 90) * 1000).toISOString()
      }
    }

    const entry: BountyEntryDoc = {
      id: entryId,
      bountyId: baseRound.id,
      roundNumber: baseRound.roundNumber,
      userId: userDoc.uid,
      userName: userDoc.name || 'Trader',
      kind: spec.kind,
      amountInr: cleanInr,
      amountUsdt,
      currencyPaid: 'USDT',
      multiplierAtJoin: nextMultiplier,
      isDemo: true,
      status: 'joined',
      prizeAmountInr: 0,
      claimedAt: null,
      createdAt: now,
      updatedAt: now,
    }

    const txBuilt = makeBountyTxDoc({
      idempotencyKey: `bounty_entry_${entryId}`,
      userId: userDoc.uid,
      type: 'adjustment',
      amount: -debitAmount,
      currency: 'USDT',
      referenceType: 'bounty_entry',
      referenceId: entryId,
      balanceAfter,
      note: `Demo Arena: Entered ${spec.title} Round #${baseRound.roundNumber} (${inr(cleanInr)})`,
      isDemo: true,
      now,
    })

    const batch = writeBatch(db)
    batch.update(doc(db, 'users', userDoc.uid), { demoBalance: balanceAfter, updatedAt: now })
    batch.set(doc(db, 'users', userDoc.uid, 'transactions', txBuilt.docId), txBuilt.row)
    await batch.commit()

    return {
      entry,
      bountyAfter: {
        ...baseRound,
        currentPoolInr: nextPoolInr,
        multiplier: nextMultiplier,
        participantCount: baseRound.participantCount + 1,
        status: nextStatus,
        endsAt,
        updatedAt: now,
      },
      triggeredPoolDraw,
    }
  }

  // Live Mode: must operate on real Firestore `bounties/{id}` document
  const ref = doc(db, 'bounties', spec.id)
  const snap = await getDoc(ref)
  if (!snap.exists()) {
    fail('This live bounty round is not active yet.')
  }
  let activeRound = { ...(snap.data() as BountyDoc), id: snap.id }
  if (activeRound.kind === 'pool' && activeRound.status === 'drawing') {
    fail('A pool winner draw is currently in progress. Next round starts shortly.')
  }

  if (activeRound.kind === 'doubling' && activeRound.endsAt && Date.parse(activeRound.endsAt) <= Date.now()) {
    const durationMs = (spec.durationSec ?? 90) * 1000
    const rolled: BountyDoc = {
      ...activeRound,
      currentPoolInr: 0,
      multiplier: 1,
      participantCount: 0,
      roundNumber: activeRound.roundNumber + 1,
      status: 'active',
      winnerUid: null,
      winnerName: null,
      prizeAwardedInr: 0,
      startsAt: now,
      endsAt: new Date(Date.now() + durationMs).toISOString(),
      updatedAt: now,
    }
    const resetBatch = writeBatch(db)
    resetBatch.update(ref, {
      currentPoolInr: rolled.currentPoolInr,
      multiplier: rolled.multiplier,
      participantCount: rolled.participantCount,
      roundNumber: rolled.roundNumber,
      status: rolled.status,
      winnerUid: rolled.winnerUid,
      winnerName: rolled.winnerName,
      prizeAwardedInr: rolled.prizeAwardedInr,
      startsAt: rolled.startsAt,
      endsAt: rolled.endsAt,
      updatedAt: rolled.updatedAt,
    })
    await resetBatch.commit()
    activeRound = rolled
  }

  const prevPool = activeRound.currentPoolInr
  const prevParticipants = activeRound.participantCount

  let nextPoolInr: number
  let nextMultiplier = activeRound.multiplier
  let nextStatus: BountyStatus = 'active'
  let triggeredPoolDraw = false

  if (spec.kind === 'pool') {
    nextPoolInr = +(prevPool + cleanInr).toFixed(2)
    if (nextPoolInr >= activeRound.targetAmountInr) {
      nextStatus = 'drawing'
      triggeredPoolDraw = true
    }
  } else {
    nextMultiplier = prevParticipants === 0 ? 2 : Math.min(4096, Math.max(2, activeRound.multiplier * 2))
    const grownBase = prevPool > 0 ? prevPool + cleanInr : cleanInr
    nextPoolInr = Math.min(activeRound.maxCapInr, +(grownBase * 2).toFixed(2))
    nextStatus = 'active'
  }

  const nextParticipants = prevParticipants + 1
  const entry: BountyEntryDoc = {
    id: entryId,
    bountyId: activeRound.id,
    roundNumber: activeRound.roundNumber,
    userId: userDoc.uid,
    userName: userDoc.name || 'Trader',
    kind: spec.kind,
    amountInr: cleanInr,
    amountUsdt,
    currencyPaid: effectiveCurrency,
    multiplierAtJoin: nextMultiplier,
    isDemo: false,
    status: 'joined',
    prizeAmountInr: 0,
    claimedAt: null,
    createdAt: now,
    updatedAt: now,
  }

  const txBuilt = makeBountyTxDoc({
    idempotencyKey: `bounty_entry_${entryId}`,
    userId: userDoc.uid,
    type: 'adjustment',
    amount: -debitAmount,
    currency: effectiveCurrency,
    referenceType: 'bounty_entry',
    referenceId: entryId,
    balanceAfter,
    note: `Entered ${spec.title} Round #${activeRound.roundNumber} (${inr(cleanInr)})`,
    isDemo: false,
    now,
  })

  const bountyAfter: BountyDoc = {
    ...activeRound,
    currentPoolInr: nextPoolInr,
    multiplier: nextMultiplier,
    participantCount: nextParticipants,
    status: nextStatus,
    endsAt:
      spec.kind === 'doubling' && prevParticipants === 0
        ? new Date(Date.now() + (spec.durationSec ?? 90) * 1000).toISOString()
        : activeRound.endsAt,
    updatedAt: now,
  }

  const batch = writeBatch(db)
  batch.update(doc(db, 'users', userDoc.uid), {
    [balanceField]: balanceAfter,
    updatedAt: now,
  })
  batch.set(doc(db, 'users', userDoc.uid, 'transactions', txBuilt.docId), txBuilt.row)
  batch.set(doc(db, 'bounties', activeRound.id, 'entries', entryId), entry)
  batch.update(ref, {
    currentPoolInr: bountyAfter.currentPoolInr,
    multiplier: bountyAfter.multiplier,
    participantCount: bountyAfter.participantCount,
    status: bountyAfter.status,
    endsAt: bountyAfter.endsAt,
    updatedAt: now,
  })
  await batch.commit()

  return { entry, bountyAfter, triggeredPoolDraw }
}

export async function settlePoolBountyWinner(params: {
  spec: BountySeedSpec
  bounty: BountyDoc
  userDoc: UserDoc
  mode: TradingMode
  inrRate: number
  userWon: boolean
  winnerUid: string | null
  winnerName: string
  userEntry?: BountyEntryDoc | null
}): Promise<{ prizeInr: number; nextRound: BountyDoc }> {
  const { spec, bounty, userDoc, mode, inrRate, userWon, winnerUid, winnerName, userEntry } = params
  const now = new Date().toISOString()
  const prizeInr = Math.max(bounty.targetAmountInr, bounty.currentPoolInr)
  const isDemo = mode === 'demo' || Boolean(userEntry?.isDemo)
  const batch = writeBatch(db)

  if (userWon && userEntry) {
    const payoutCurrency: Currency = isDemo ? 'USDT' : userEntry.currencyPaid
    const payoutAmount = payoutCurrency === 'INR' ? prizeInr : inrToUsdtEntry(prizeInr, inrRate)
    const uSnap = await getDoc(doc(db, 'users', userDoc.uid))
    const latestUser = (uSnap.exists() ? uSnap.data() : userDoc) as UserDoc
    const balanceField = isDemo ? 'demoBalance' : payoutCurrency === 'INR' ? 'balanceInr' : 'balance'
    const prevBal = Number(latestUser[balanceField] ?? 0)
    const balanceAfter = +(prevBal + payoutAmount).toFixed(8)
    const nextPoints = isDemo ? latestUser.loyaltyPoints : latestUser.loyaltyPoints + 25

    batch.update(doc(db, 'users', userDoc.uid), {
      [balanceField]: balanceAfter,
      loyaltyPoints: nextPoints,
      updatedAt: now,
    })

    const txBuilt = makeBountyTxDoc({
      idempotencyKey: `bounty_win_${bounty.id}_r${bounty.roundNumber}_${userEntry.id}`,
      userId: userDoc.uid,
      type: 'reward',
      amount: payoutAmount,
      currency: payoutCurrency,
      referenceType: 'bounty_win',
      referenceId: userEntry.id,
      balanceAfter,
      note: `${isDemo ? 'Demo Arena: ' : ''}Pool Bounty Winner · ${spec.title} Round #${bounty.roundNumber} (${inr(prizeInr)})`,
      isDemo,
      now,
    })
    batch.set(doc(db, 'users', userDoc.uid, 'transactions', txBuilt.docId), txBuilt.row)

    if (!isDemo) {
      batch.update(doc(db, 'bounties', bounty.id, 'entries', userEntry.id), {
        status: 'won',
        prizeAmountInr: prizeInr,
        claimedAt: now,
        updatedAt: now,
      })
    }

    const ntf = makeBountyNotification(
      userDoc.uid,
      'Pool Bounty Winner!',
      `Congratulations ${winnerName}! You won ${payoutCurrency === 'INR' ? inr(payoutAmount) : `${payoutAmount.toFixed(4)} USDT`} in ${spec.title} Round #${bounty.roundNumber}.`,
      now,
    )
    batch.set(doc(db, 'users', userDoc.uid, 'notifications', ntf.id), ntf.row)
  }

  const nextRound: BountyDoc = {
    ...bounty,
    currentPoolInr: 0,
    multiplier: 1,
    participantCount: 0,
    roundNumber: bounty.roundNumber + 1,
    status: 'active',
    winnerUid,
    winnerName,
    prizeAwardedInr: prizeInr,
    startsAt: now,
    endsAt: null,
    updatedAt: now,
  }

  if (!isDemo) {
    batch.update(doc(db, 'bounties', bounty.id), {
      currentPoolInr: nextRound.currentPoolInr,
      multiplier: nextRound.multiplier,
      participantCount: nextRound.participantCount,
      roundNumber: nextRound.roundNumber,
      status: nextRound.status,
      winnerUid: nextRound.winnerUid,
      winnerName: nextRound.winnerName,
      prizeAwardedInr: nextRound.prizeAwardedInr,
      startsAt: nextRound.startsAt,
      endsAt: nextRound.endsAt,
      updatedAt: now,
    })
  }

  await batch.commit()
  return { prizeInr, nextRound }
}

export async function claimDoublingBountyPrize(params: {
  spec: BountySeedSpec
  bounty: BountyDoc
  entry: BountyEntryDoc
  userDoc: UserDoc
  mode: TradingMode
  inrRate: number
  eligibility: BountyEligibility
}): Promise<{ prizeInr: number; payoutAmount: number; payoutCurrency: Currency; nextRound: BountyDoc }> {
  const { spec, bounty, entry, userDoc, mode, inrRate, eligibility } = params
  if (!eligibility.allMet) {
    fail(`Complete all 4 eligibility criteria (${eligibility.completedCount}/4 done) to claim your prize.`)
  }
  if (entry.status === 'claimed') {
    fail('This bounty entry has already been claimed.')
  }
  if (bounty.endsAt && Date.parse(bounty.endsAt) > Date.now()) {
    fail('Prize becomes claimable once the countdown reaches 00:00:00.')
  }

  const now = new Date().toISOString()
  const prizeInr = computeClaimableShareInr(bounty, entry)
  const isDemo = entry.isDemo || mode === 'demo'
  const payoutCurrency: Currency = isDemo ? 'USDT' : entry.currencyPaid
  const payoutAmount = payoutCurrency === 'INR' ? prizeInr : inrToUsdtEntry(prizeInr, inrRate)

  const uSnap = await getDoc(doc(db, 'users', userDoc.uid))
  const latestUser = (uSnap.exists() ? uSnap.data() : userDoc) as UserDoc
  const balanceField = isDemo ? 'demoBalance' : payoutCurrency === 'INR' ? 'balanceInr' : 'balance'
  const prevBal = Number(latestUser[balanceField] ?? 0)
  const balanceAfter = +(prevBal + payoutAmount).toFixed(8)
  const nextPoints = isDemo ? latestUser.loyaltyPoints : latestUser.loyaltyPoints + 20

  const durationMs = (spec.durationSec ?? 90) * 1000
  const nextRound: BountyDoc = {
    ...bounty,
    currentPoolInr: 0,
    multiplier: 1,
    participantCount: 0,
    roundNumber: bounty.roundNumber + 1,
    status: 'active',
    winnerUid: userDoc.uid,
    winnerName: userDoc.name || 'Trader',
    prizeAwardedInr: prizeInr,
    startsAt: now,
    endsAt: new Date(Date.now() + durationMs).toISOString(),
    updatedAt: now,
  }

  const txBuilt = makeBountyTxDoc({
    idempotencyKey: `bounty_claim_${entry.id}`,
    userId: userDoc.uid,
    type: 'reward',
    amount: payoutAmount,
    currency: payoutCurrency,
    referenceType: 'bounty_win',
    referenceId: entry.id,
    balanceAfter,
    note: `${isDemo ? 'Demo Arena: ' : ''}2x Doubling Bounty Claim · ${spec.title} Round #${entry.roundNumber} (${inr(prizeInr)})`,
    isDemo,
    now,
  })

  const ntf = makeBountyNotification(
    userDoc.uid,
    '2x Bounty Prize Claimed!',
    `You claimed ${payoutCurrency === 'INR' ? inr(payoutAmount) : `${payoutAmount.toFixed(4)} USDT`} from ${spec.title} Round #${entry.roundNumber}.`,
    now,
  )

  const batch = writeBatch(db)
  batch.update(doc(db, 'users', userDoc.uid), {
    [balanceField]: balanceAfter,
    loyaltyPoints: nextPoints,
    updatedAt: now,
  })
  batch.set(doc(db, 'users', userDoc.uid, 'transactions', txBuilt.docId), txBuilt.row)
  batch.set(doc(db, 'users', userDoc.uid, 'notifications', ntf.id), ntf.row)

  if (!isDemo) {
    batch.update(doc(db, 'bounties', bounty.id, 'entries', entry.id), {
      status: 'claimed',
      prizeAmountInr: prizeInr,
      claimedAt: now,
      updatedAt: now,
    })
    batch.update(doc(db, 'bounties', bounty.id), {
      currentPoolInr: nextRound.currentPoolInr,
      multiplier: nextRound.multiplier,
      participantCount: nextRound.participantCount,
      roundNumber: nextRound.roundNumber,
      status: nextRound.status,
      winnerUid: nextRound.winnerUid,
      winnerName: nextRound.winnerName,
      prizeAwardedInr: nextRound.prizeAwardedInr,
      startsAt: nextRound.startsAt,
      endsAt: nextRound.endsAt,
      updatedAt: now,
    })
  }

  await batch.commit()
  return { prizeInr, payoutAmount, payoutCurrency, nextRound }
}
