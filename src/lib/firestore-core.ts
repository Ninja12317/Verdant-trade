import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore'
import type { User as FirebaseUser } from 'firebase/auth'
import { auth, db } from './firebase'
import { DEFAULT_PAIRS, DEFAULT_SETTINGS, MILESTONES, TIERS, type TradingPairDoc } from './catalog'
import {
  clearAllUserCaches,
  dedupeMe,
  dedupeUserDoc,
  getCachedMe,
  getCachedUserDoc,
  invalidateUnreadCache,
  invalidateUserCache,
  readCachedPairs,
  readCachedSettings,
  readUnreadCached,
  setCachedMe,
  setCachedUserDoc,
  shouldRunBgTick,
} from './workspace-cache'

export { MILESTONES, TIERS }

export class AppError extends Error {
  constructor(
    msg: string,
    public status = 400,
  ) {
    super(msg)
  }
}

export const fail: (msg: string, status?: number) => never = (msg, status = 400) => {
  throw new AppError(msg, status)
}

export type Currency = 'USDT' | 'INR'

export type UserDoc = {
  id: string
  uid: string
  email: string
  name: string
  role: 'user' | 'admin' | 'support'
  emailVerified: boolean
  twoFactorEnabled: boolean
  twoFactorSecret: string | null
  kycStatus: 'none' | 'pending' | 'approved' | 'rejected'
  kycData: Record<string, string> | null
  referralCode: string
  referredBy: string | null
  balance: number
  locked: number
  balanceInr: number
  lockedInr: number
  demoBalance: number
  loyaltyPoints: number
  tier: string
  isDemo: boolean
  status: 'active' | 'suspended'
  lastLoginAt: string | null
  createdAt: string
  updatedAt: string
}

export type TransactionDoc = {
  id: string
  txId: string
  userId: string
  type: string
  amount: number
  currency: Currency
  network: string | null
  fee: number
  commission: number
  status: string
  txHash: string | null
  referenceType: string | null
  referenceId: string | number | null
  idempotencyKey: string | null
  balanceAfter: number
  note: string | null
  isDemo: boolean
  createdAt: string
  updatedAt: string
}

export function randomHex(bytes = 5): string {
  const arr = new Uint8Array(bytes)
  crypto.getRandomValues(arr)
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('')
}

export const randomCode = (len = 6) => {
  const arr = new Uint32Array(1)
  crypto.getRandomValues(arr)
  if (len === 6) {
    return String(100000 + (arr[0] % 900000))
  }
  return String(arr[0] % 10 ** len).padStart(len, '0')
}

export const newId = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}${randomHex(4)}`.toUpperCase()

export const genReferralCode = () => randomHex(4).toUpperCase()

export const safeDocId = (key: string) => key.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120)

export const inr = (n: number) =>
  `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`

export async function requireFirebaseUser(): Promise<FirebaseUser> {
  if (typeof window === 'undefined') fail('Please sign in', 401)
  await auth.authStateReady()
  const u = auth.currentUser
  if (!u) fail('Please sign in', 401)
  return u
}

export async function getUserDoc(uid: string): Promise<UserDoc | null> {
  if (auth.currentUser?.uid === uid) {
    return dedupeUserDoc(uid, async () => {
      const snap = await getDoc(doc(db, 'users', uid))
      if (!snap.exists()) return null as unknown as UserDoc
      return { ...(snap.data() as UserDoc), id: uid, uid }
    }).catch(() => null)
  }
  const snap = await getDoc(doc(db, 'users', uid))
  if (!snap.exists()) return null
  return { ...(snap.data() as UserDoc), id: uid, uid }
}

export async function requireActiveUser(): Promise<UserDoc> {
  const fb = await requireFirebaseUser()
  const u = await ensureUserProfile(fb)
  if (u.status !== 'active') fail('Account suspended. Contact support.', 403)
  return u
}

export async function requireAdminUser(): Promise<UserDoc> {
  const u = await requireActiveUser()
  if (u.role !== 'admin') fail('Administrator access required', 403)
  return u
}

export async function ensureUserProfile(
  fb: FirebaseUser,
  opts?: { name?: string; referralCode?: string; strictReferral?: boolean; force?: boolean },
): Promise<UserDoc> {
  if (!opts?.name && !opts?.referralCode && !opts?.force) {
    return dedupeUserDoc(fb.uid, () => loadOrCreateUserProfile(fb, opts))
  }
  const user = await loadOrCreateUserProfile(fb, opts)
  setCachedUserDoc(fb.uid, user)
  return user
}

async function loadOrCreateUserProfile(
  fb: FirebaseUser,
  opts?: { name?: string; referralCode?: string; strictReferral?: boolean },
): Promise<UserDoc> {
  const ref = doc(db, 'users', fb.uid)
  const existing = await getDoc(ref)
  const now = new Date().toISOString()

  if (existing.exists()) {
    const data = existing.data() as UserDoc
    const patch: Partial<UserDoc> = {}
    if (fb.emailVerified && !data.emailVerified) patch.emailVerified = true
    if (!data.name && (opts?.name || fb.displayName)) {
      patch.name = (opts?.name || fb.displayName || 'Trader').trim().slice(0, 120) || 'Trader'
    }
    if (Object.keys(patch).length) {
      await updateDoc(ref, { ...patch, lastLoginAt: now, updatedAt: now }).catch(() => {})
      return { ...data, ...patch, lastLoginAt: now, id: fb.uid, uid: fb.uid }
    }
    // Non-critical login timestamp update runs in the background at most once per 30 minutes.
    if (shouldRunBgTick(fb.uid, 'lastLoginAt', 30 * 60_000)) {
      void updateDoc(ref, { lastLoginAt: now, updatedAt: now }).catch(() => {})
    }
    return { ...data, id: fb.uid, uid: fb.uid }
  }

  let referredBy: string | null = null
  const rawCode = opts?.referralCode?.trim().toUpperCase()
  if (rawCode) {
    const rSnap = await getDoc(doc(db, 'referrals', rawCode))
    if (!rSnap.exists()) {
      if (opts?.strictReferral) fail('Referral code not found')
    } else {
      const rUid = (rSnap.data() as { uid?: string }).uid ?? null
      if (rUid && rUid !== fb.uid) referredBy = rUid
    }
  }

  const rawName = opts?.name?.trim() || fb.displayName?.trim() || fb.email?.split('@')[0] || 'Trader'
  const displayName = rawName.slice(0, 120) || 'Trader'
  const myCode = genReferralCode()
  const profile: UserDoc = {
    id: fb.uid,
    uid: fb.uid,
    email: (fb.email ?? '').trim().toLowerCase().slice(0, 254),
    name: displayName,
    role: 'user',
    emailVerified: fb.emailVerified,
    twoFactorEnabled: false,
    twoFactorSecret: null,
    kycStatus: 'none',
    kycData: null,
    referralCode: myCode,
    referredBy,
    balance: 0,
    locked: 0,
    balanceInr: 0,
    lockedInr: 0,
    demoBalance: 10000,
    loyaltyPoints: 0,
    tier: 'Standard',
    isDemo: false,
    status: 'active',
    lastLoginAt: now,
    createdAt: now,
    updatedAt: now,
  }

  await setDoc(ref, profile)
  setCachedUserDoc(fb.uid, profile)

  // Non-blocking secondary bootstrap writes (referral index, welcome notification, audit log).
  void Promise.allSettled([
    setDoc(doc(db, 'referrals', myCode), {
      code: myCode,
      uid: fb.uid,
      name: displayName,
      createdAt: now,
    }),
    referredBy
      ? setDoc(doc(db, 'referralSignups', fb.uid), {
          uid: fb.uid,
          name: displayName,
          referredBy,
          kyc: 'none',
          isDemo: false,
          lastLoginAt: now,
          createdAt: now,
        })
      : Promise.resolve(),
    notify(
      fb.uid,
      'promo',
      'Welcome to Verdant',
      'Your demo account is funded with 10,000 virtual USDT. Real-money features unlock after email verification and KYC.',
    ),
    audit(fb.uid, 'user.register', 'user', fb.uid),
  ])

  return profile
}

export const MIN_INR_WITHDRAWAL_FLOOR = 1000

export function normalizeMinInrWithdrawal(raw: unknown): number {
  const n = Number(raw)
  if (!Number.isFinite(n) || n < MIN_INR_WITHDRAWAL_FLOOR) return MIN_INR_WITHDRAWAL_FLOOR
  return n
}

export async function getAllSettings(): Promise<Record<string, unknown>> {
  return readCachedSettings(async () => {
    const out: Record<string, unknown> = { ...DEFAULT_SETTINGS }
    try {
      const snap = await getDocs(collection(db, 'settings'))
      snap.forEach((d) => {
        out[d.id] = d.data().value
      })
    } catch {}
    out.inr_withdraw_min = normalizeMinInrWithdrawal(out.inr_withdraw_min)
    return out
  })
}

export async function getSetting<T = unknown>(key: string): Promise<T> {
  const all = await getAllSettings()
  return (all[key] ?? DEFAULT_SETTINGS[key]) as T
}

export async function listPairs(includeDisabled = false): Promise<TradingPairDoc[]> {
  const list = await readCachedPairs(async () => {
    const map = new Map<string, TradingPairDoc>(DEFAULT_PAIRS.map((p) => [p.symbol, { ...p }]))
    try {
      const snap = await getDocs(collection(db, 'tradingPairs'))
      snap.forEach((d) => {
        const val = d.data() as Partial<TradingPairDoc>
        if (val.symbol) {
          map.set(val.symbol, {
            symbol: val.symbol,
            base: val.base ?? val.symbol.replace('USDT', ''),
            quote: val.quote ?? 'USDT',
            enabled: val.enabled ?? true,
            makerFee: val.makerFee ?? 0.08,
            takerFee: val.takerFee ?? 0.1,
            minNotional: val.minNotional ?? 5,
            sort: val.sort ?? 99,
          })
        }
      })
    } catch {}
    return [...map.values()].sort((a, b) => a.sort - b.sort)
  })
  return includeDisabled ? list : list.filter((p) => p.enabled)
}

export async function notify(uid: string, kind: string, title: string, body: string) {
  const id = newId('NTF')
  const now = new Date().toISOString()
  await setDoc(doc(db, 'users', uid, 'notifications', id), {
    id,
    userId: uid,
    kind,
    title,
    body,
    read: false,
    emailQueued: false,
    createdAt: now,
  })
  invalidateUnreadCache(uid)
  return false
}

export async function audit(
  actorId: string | null,
  action: string,
  targetType?: string,
  targetId?: string | number,
  details?: unknown,
  targetUid?: string,
) {
  const uid = targetUid ?? actorId
  if (!uid) return
  const id = newId('AUD')
  let safeDetails: Record<string, unknown> | null = null
  if (details != null) {
    try {
      safeDetails = JSON.parse(JSON.stringify(details)) as Record<string, unknown>
    } catch {
      safeDetails = null
    }
  }
  await setDoc(doc(db, 'users', uid, 'auditLogs', id), {
    id,
    actorId,
    action,
    targetType: targetType ?? null,
    targetId: targetId == null ? null : String(targetId),
    details: safeDetails,
    ip: 'client',
    createdAt: new Date().toISOString(),
  })
}

export async function issueToken(uid: string, kind: string, minutes = 15) {
  const code = randomCode(6)
  const id = newId('TOK')
  await setDoc(doc(db, 'users', uid, 'authTokens', id), {
    id,
    userId: uid,
    kind,
    code,
    expiresAt: new Date(Date.now() + minutes * 60000).toISOString(),
    usedAt: null,
    createdAt: new Date().toISOString(),
  })
  return code
}

export async function consumeToken(uid: string, kind: string, code: string): Promise<boolean> {
  const snap = await getDocs(query(collection(db, 'users', uid, 'authTokens'), where('kind', '==', kind)))
  const now = new Date().toISOString()
  const match = snap.docs
    .map((d) => d.data() as { id: string; code: string; expiresAt: string; usedAt: string | null })
    .filter((t) => t.code === code && !t.usedAt && t.expiresAt > now)
    .sort((a, b) => (a.expiresAt < b.expiresAt ? 1 : -1))[0]
  if (!match) return false
  await updateDoc(doc(db, 'users', uid, 'authTokens', match.id), { usedAt: now })
  return true
}

export type LedgerInput = {
  userId: string
  type: string
  amount: number
  currency?: Currency
  network?: string | null
  fee?: number
  commission?: number
  status?: string
  txHash?: string | null
  referenceType?: string | null
  referenceId?: string | number | null
  idempotencyKey?: string | null
  note?: string | null
  isDemo?: boolean
  lockDelta?: number
}

const BALANCE_COLS: Record<Currency, { avail: 'balance' | 'balanceInr'; locked: 'locked' | 'lockedInr' }> = {
  USDT: { avail: 'balance', locked: 'locked' },
  INR: { avail: 'balanceInr', locked: 'lockedInr' },
}

export async function postLedger(input: LedgerInput): Promise<TransactionDoc> {
  if (!Number.isFinite(input.amount)) fail('Invalid amount')
  const currency: Currency = input.currency ?? 'USDT'
  if (input.isDemo && currency !== 'USDT') fail('Demo balances are USDT only')

  const docId = input.idempotencyKey ? `tx_${safeDocId(input.idempotencyKey)}` : newId('TX')
  const userRef = doc(db, 'users', input.userId)
  const txRef = doc(db, 'users', input.userId, 'transactions', docId)

  const txRow = await runTransaction(db, async (tx) => {
    if (input.idempotencyKey) {
      const dupe = await tx.get(txRef)
      if (dupe.exists()) return dupe.data() as TransactionDoc
    }
    const uSnap = await tx.get(userRef)
    if (!uSnap.exists()) fail('User not found', 404)
    const u = uSnap.data() as UserDoc
    const cols = BALANCE_COLS[currency]
    const availField = input.isDemo ? 'demoBalance' : cols.avail
    const curAvail = Number(u[availField] ?? 0)
    const curLocked = Number(u[cols.locked] ?? 0)
    const next = +(curAvail + input.amount).toFixed(8)
    if (next < -1e-9) fail(`Insufficient ${currency} balance`)
    const nextLocked = +(curLocked + (input.lockDelta ?? 0)).toFixed(8)
    if (nextLocked < -1e-9) fail('Locked balance inconsistency')

    const now = new Date().toISOString()
    tx.update(userRef, {
      [availField]: Math.max(0, next),
      ...(input.isDemo ? {} : { [cols.locked]: Math.max(0, nextLocked) }),
      updatedAt: now,
    })

    const row: TransactionDoc = {
      id: docId,
      txId: newId('TX'),
      userId: input.userId,
      type: input.type,
      amount: input.amount,
      currency,
      network: input.network ?? null,
      fee: input.fee ?? 0,
      commission: input.commission ?? 0,
      status: input.status ?? 'completed',
      txHash: input.txHash ?? null,
      referenceType: input.referenceType ?? null,
      referenceId: input.referenceId ?? null,
      idempotencyKey: input.idempotencyKey ?? null,
      balanceAfter: Math.max(0, next),
      note: input.note ?? null,
      isDemo: input.isDemo ?? false,
      createdAt: now,
      updatedAt: now,
    }
    tx.set(txRef, row)
    return row
  })
  invalidateUserCache(input.userId)
  return txRow
}

export async function verifiedDepositsUsdtEq(uid: string, preloadedTxs?: TransactionDoc[]): Promise<number> {
  const [rate, txs] = await Promise.all([
    getSetting<number>('inr_per_usdt'),
    preloadedTxs
      ? Promise.resolve(preloadedTxs)
      : getDocs(query(collection(db, 'users', uid, 'transactions'), orderBy('createdAt', 'desc'), limit(200))).then((s) =>
          s.docs.map((d) => d.data() as TransactionDoc),
        ),
  ])
  let total = 0
  for (const t of txs) {
    if (t.type === 'deposit' && t.status === 'completed' && !t.isDemo) {
      total += t.currency === 'INR' ? t.amount / rate : t.amount
    }
  }
  return +total.toFixed(8)
}

export async function evaluateRewards(uid: string) {
  const total = await verifiedDepositsUsdtEq(uid)
  const tier = [...TIERS].reverse().find((t) => total >= t.min) ?? TIERS[0]
  const rwSnap = await getDocs(collection(db, 'users', uid, 'rewards'))
  const existingKeys = new Set(rwSnap.docs.map((d) => d.id))
  let pts = 0
  const now = new Date().toISOString()

  for (const m of MILESTONES) {
    const key = `deposit_${m.at}`
    if (total >= m.at && !existingKeys.has(key)) {
      await setDoc(doc(db, 'users', uid, 'rewards', key), {
        id: key,
        userId: uid,
        programKey: key,
        title: `Deposit milestone: ${m.at.toLocaleString()} USDT`,
        amount: m.bonus,
        points: m.points,
        status: m.bonus ? 'locked' : 'granted',
        conditions: m.bonus
          ? `Bonus ${m.bonus} USDT unlocks after ${m.bonus * 5} USDT of spot trading volume. Expires in 90 days. Not withdrawable until unlocked.`
          : 'Loyalty points granted on cumulative verified deposits.',
        expiresAt: new Date(Date.now() + 90 * 864e5).toISOString(),
        createdAt: now,
      })
      pts += m.points
      await notify(uid, 'promo', 'Milestone reached', `You unlocked the ${m.at.toLocaleString()} USDT deposit milestone.`)
    }
  }

  const u = await getUserDoc(uid)
  if (u) {
    await updateDoc(doc(db, 'users', uid), {
      tier: tier.name,
      loyaltyPoints: (u.loyaltyPoints ?? 0) + pts,
      updatedAt: now,
    })
  }
}

export async function payReferralCommissions(
  sourceUserId: string,
  sourceType: 'deposit' | 'trade_fee',
  sourceAmount: number,
  refId: string | number,
  currency: Currency = 'USDT',
) {
  const src = await getUserDoc(sourceUserId)
  if (!src?.referredBy || sourceAmount <= 0) return
  const l1 = await getSetting<number>('referral_l1_pct')
  const l2 = await getSetting<number>('referral_l2_pct')
  const share = await getSetting<number>('referral_trade_fee_share_pct')
  const rateInr = await getSetting<number>('inr_per_usdt')
  const base = sourceType === 'deposit' ? sourceAmount * 0.01 : sourceAmount * (share / 100)
  const usdtAmount = +(
    (currency === 'INR' ? sourceAmount / rateInr : sourceAmount) *
    (sourceType === 'deposit' ? 0.01 : share / 100) *
    (l1 / 100)
  ).toFixed(8)
  if (usdtAmount < 0.00000001) return

  // Record referral commission event so the referrer / admin can track commissions cleanly under Spark rules.
  const id = safeDocId(`ref_1_${sourceType}_${refId}_${src.referredBy}`)
  const amount = +(base * (l1 / 100)).toFixed(8)
  const usdtEq = currency === 'INR' ? +(amount / rateInr).toFixed(8) : amount
  await setDoc(doc(db, 'referralEvents', id), {
    id,
    earnerUid: src.referredBy,
    sourceUid: sourceUserId,
    sourceName: src.name,
    level: 1,
    sourceType,
    sourceAmount: currency === 'INR' ? +(sourceAmount / rateInr).toFixed(8) : sourceAmount,
    rate: l1,
    l2Rate: l2,
    amount: usdtEq,
    currency,
    createdAt: new Date().toISOString(),
  }).catch(() => {})

  // If the signed-in user is an admin (e.g. confirming a deposit), also credit the earner's ledger atomically.
  const actor = auth.currentUser ? await getUserDoc(auth.currentUser.uid) : null
  if (actor?.role === 'admin') {
    const key = `ref_1_${sourceType}_${refId}_${src.referredBy}`
    await postLedger({
      userId: src.referredBy,
      type: 'referral_commission',
      amount,
      currency,
      idempotencyKey: key,
      referenceType: sourceType,
      referenceId: refId,
      note: `Level 1 commission (${l1}%)`,
    }).catch(() => {})
    await notify(
      src.referredBy,
      'referral',
      'Referral commission earned',
      `You earned ${currency === 'INR' ? `₹${amount.toFixed(2)}` : `${amount.toFixed(4)} USDT`} from a level 1 referral ${sourceType === 'deposit' ? 'deposit' : 'trade'}.`,
    ).catch(() => {})
  }
}

export async function inrOfferTerms() {
  const s = await getAllSettings()
  const pct = Number(s.inr_first_deposit_bonus_pct ?? DEFAULT_SETTINGS.inr_first_deposit_bonus_pct)
  const max = Number(s.inr_first_deposit_bonus_max ?? DEFAULT_SETTINGS.inr_first_deposit_bonus_max)
  const gift = Number(s.inr_welcome_gift ?? DEFAULT_SETTINGS.inr_welcome_gift)
  const secondPct = Number(
    s.inr_second_deposit_bonus_pct ?? DEFAULT_SETTINGS.inr_second_deposit_bonus_pct ?? pct * 2,
  )
  const secondMax = Number(
    s.inr_second_deposit_bonus_max ?? DEFAULT_SETTINGS.inr_second_deposit_bonus_max ?? max * 2,
  )
  const secondGift = Number(
    s.inr_second_deposit_gift ?? DEFAULT_SETTINGS.inr_second_deposit_gift ?? 250,
  )
  const profitBoostPct = Number(
    s.second_deposit_profit_boost_pct ?? DEFAULT_SETTINGS.second_deposit_profit_boost_pct ?? 15,
  )
  const wMin = normalizeMinInrWithdrawal(s.inr_withdraw_min)
  const cvFee = Number(s.convert_fee_pct ?? DEFAULT_SETTINGS.convert_fee_pct)
  return {
    pct,
    max,
    gift,
    secondPct,
    secondMax,
    secondGift,
    profitBoostPct,
    text: `On your first confirmed rupee deposit you receive a ${pct}% deposit bonus (capped at ${inr(max)}) plus a one-time ${inr(gift)} welcome gift. Both are credited in rupees to your INR balance, can be withdrawn after KYC under normal rules (minimum ${inr(wMin)}), and your 2nd deposit unlocks an even higher +${secondPct}% boost!`,
    secondText: `2nd Deposit Boost unlocked: your 2nd confirmed deposit earns +${secondPct}% bonus (up to ${inr(secondMax)}), +${inr(secondGift)} bonus gift in INR, and a +${profitBoostPct}% profit boost on eligible profitable bot strategies. Minimum INR withdrawal is ${inr(wMin)}. Optional conversion to USDT charges a ${cvFee}% fee.`,
  }
}

export async function getUnreadNotificationCount(uid: string): Promise<number> {
  return readUnreadCached(uid, async () => {
    const snap = await getDocs(
      query(collection(db, 'users', uid, 'notifications'), where('read', '==', false), limit(50)),
    )
    return snap.size
  })
}

export function seedMeSummary(fb: FirebaseUser, u: UserDoc, unread: number) {
  const { kycData: _k, twoFactorSecret: _s, ...rest } = u
  const summary = {
    ...rest,
    emailVerified: fb.emailVerified || u.emailVerified,
    unread,
    emailConfigured: true,
  }
  setCachedUserDoc(u.uid, u)
  setCachedMe(u.uid, summary)
  return summary
}

export async function getMeFromFirestore() {
  if (typeof window === 'undefined') return null
  await auth.authStateReady()
  const fb = auth.currentUser
  if (!fb) {
    clearAllUserCaches()
    return null
  }
  const cached = getCachedMe<ReturnType<typeof seedMeSummary>>(fb.uid)
  if (cached) return cached
  return dedupeMe(fb.uid, async () => {
    try {
      const [u, unread] = await Promise.all([
        ensureUserProfile(fb),
        getUnreadNotificationCount(fb.uid).catch(() => 0),
      ])
      return seedMeSummary(fb, u, unread)
    } catch {
      const staleUser = getCachedUserDoc<UserDoc>(fb.uid)
      if (staleUser) {
        return seedMeSummary(fb, staleUser, 0)
      }
      const now = new Date().toISOString()
      const fallbackUser: UserDoc = {
        id: fb.uid,
        uid: fb.uid,
        email: fb.email ?? '',
        name: fb.displayName?.trim() || 'Trader',
        role: 'user',
        emailVerified: fb.emailVerified,
        twoFactorEnabled: false,
        twoFactorSecret: null,
        kycStatus: 'none',
        kycData: null,
        referralCode: fb.uid.slice(0, 8).toUpperCase(),
        referredBy: null,
        balance: 0,
        locked: 0,
        balanceInr: 0,
        lockedInr: 0,
        demoBalance: 10000,
        loyaltyPoints: 0,
        tier: 'Standard',
        isDemo: false,
        status: 'active',
        lastLoginAt: now,
        createdAt: now,
        updatedAt: now,
      }
      return seedMeSummary(fb, fallbackUser, 0)
    }
  })
}

export function recordSession(uid: string) {
  if (typeof window === 'undefined') return Promise.resolve()
  if (!shouldRunBgTick(uid, 'recordSession', 30 * 60_000)) return Promise.resolve()
  const now = new Date()
  const expiresAt = new Date(now.getTime() + 7 * 864e5).toISOString()
  // Fire-and-forget session log write so it never blocks navigation or auth rendering.
  void setDoc(doc(db, 'users', uid, 'sessions', 'current'), {
    id: 'current',
    ip: 'browser',
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 200) : 'Browser',
    createdAt: now.toISOString(),
    expiresAt,
  }).catch(() => {})
  return Promise.resolve()
}
