import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
import { z } from 'zod'
import { auth, db } from './firebase'
import {
  DEFAULT_CAMPAIGNS,
  DEFAULT_NFT_COLLECTIONS,
  DEFAULT_NFTS,
  STRATEGIES,
  STRATEGY_RISK,
  type CampaignDoc,
  type NftCollectionDoc,
  type NftDoc,
  type TradingPairDoc,
} from './catalog'
import {
  audit,
  consumeToken,
  evaluateRewards,
  fail,
  getAllSettings,
  getSetting,
  getUserDoc,
  inr,
  inrOfferTerms,
  issueToken,
  listPairs,
  MILESTONES,
  newId,
  normalizeMinInrWithdrawal,
  notify,
  payReferralCommissions,
  postLedger,
  randomHex,
  requireActiveUser,
  requireAdminUser,
  safeDocId,
  TIERS,
  verifiedDepositsUsdtEq,
  type Currency,
  type TransactionDoc,
  type UserDoc,
} from './firestore-core'
import { convertQuote } from './convert'
import { isValidAccountNumber, isValidAddress, isValidIfsc, isValidUpi, isValidUtr, INR_METHODS } from './validate'
import { compute24hWithdrawalQuota, computeOtpCooldownRemainingSec, DAILY_COUNT_LIMIT_ERROR } from './withdraw-limits'
import { verifyTotp } from './totp'
import { getLiveInrRate, getLiveTickers } from '../server/market'
import {
  getCachedInrRateNonBlocking,
  getCachedInrRateSnapshot,
  getCachedTickerPrice,
  getCachedTickersNonBlocking,
  getLiveCollections,
  invalidateCampaignsCache,
  invalidateNftCache,
  invalidatePairsCache,
  invalidateSettingsCache,
  invalidateUserCache,
  patchCachedUserDoc,
  readCachedCampaigns,
  readCachedNftCollections,
  readCachedNfts,
  readThroughTab,
  seedLiveTickers,
  shouldRunBgTick,
  upsertCachedHolding,
} from './workspace-cache'
import {
  getAvailableBalance,
  getHolding,
  holdingDocId,
  validateBotCapital,
  validateTradeOrderBalance,
} from './balance'

// ---------- shared market price helpers (with non-blocking UI reads + live writes) ----------
async function fetchTickersClient(symbols: string[]) {
  if (!symbols.length) return []
  const rows = await getLiveTickers({ data: { symbols } }).catch(() => [])
  if (rows.length) {
    seedLiveTickers(Object.fromEntries(rows.map((r) => [r.symbol, r])))
  }
  return rows
}

function fetchTickersNonBlocking(symbols: string[]) {
  return getCachedTickersNonBlocking(symbols, (missing) => fetchTickersClient(missing))
}

async function fetchPriceClient(symbol: string): Promise<number> {
  const cached = getCachedTickerPrice(symbol)
  if (cached) return cached
  const list = await fetchTickersClient([symbol])
  const found = list.find((t) => t.symbol === symbol)
  if (!found) fail('Live market price unavailable')
  return found.price
}

async function inrQuoteClientLive() {
  const cached = getCachedInrRateSnapshot(60_000)
  if (cached?.live) return cached
  const fallback = await getSetting<number>('inr_per_usdt')
  return getLiveInrRate({ data: { fallback } }).catch(() => cached ?? { rate: fallback, live: false })
}

function inrQuoteNonBlocking(fallback: number) {
  return getCachedInrRateNonBlocking(fallback, () =>
    getLiveInrRate({ data: { fallback } }).catch(() => ({ rate: fallback, live: false })),
  )
}

function getSharedRecentTransactions(uid: string): Promise<TransactionDoc[]> {
  return readThroughTab(
    uid,
    'tx:recent200',
    30_000,
    async () => {
      const snap = await getDocs(
        query(collection(db, 'users', uid, 'transactions'), orderBy('createdAt', 'desc'), limit(200)),
      )
      return snap.docs.map((d) => d.data() as TransactionDoc)
    },
    { swr: true },
  )
}

// ---------- doc types ----------
export type DepositDoc = {
  id: string
  userId: string
  network: 'TRC20' | 'ERC20' | 'BEP20'
  address: string
  amount: number
  fee: number
  credited: number
  txHash: string | null
  confirmations: number
  requiredConfirmations: number
  status: string
  expiresAt: string
  reason: string | null
  createdAt: string
  updatedAt: string
}

export type WithdrawalDoc = {
  id: string
  userId: string
  network: 'TRC20' | 'ERC20' | 'BEP20'
  address: string
  amount: number
  networkFee: number
  commission: number
  receivable: number
  status: string
  txHash: string | null
  riskFlags: string[] | null
  reason: string | null
  reviewedBy: string | null
  createdAt: string
  updatedAt: string
}

export type InrDepositDoc = {
  id: string
  userId: string
  method: 'upi' | 'bank'
  amountInr: number
  rate: number
  usdtAmount: number
  bonusInr: number
  giftInr: number
  reference: string | null
  payerName: string | null
  status: string
  reason: string | null
  reviewedBy: string | null
  expiresAt: string
  createdAt: string
  updatedAt: string
}

export type InrWithdrawalDoc = {
  id: string
  userId: string
  method: 'upi' | 'bank'
  amountInr: number
  feeInr: number
  receivableInr: number
  rate: number
  usdtAmount: number
  payout: { upiId?: string; holder?: string; account?: string; ifsc?: string; bank?: string }
  status: string
  reference: string | null
  riskFlags: string[] | null
  reason: string | null
  reviewedBy: string | null
  createdAt: string
  updatedAt: string
}

export type HoldingDoc = {
  id: string
  userId: string
  asset: string
  qty: number
  avgCost: number
  isDemo: boolean
}

export type OrderDoc = {
  id: string
  userId: string
  pair: string
  side: 'buy' | 'sell'
  type: 'market' | 'limit'
  price: number
  qty: number
  filledQty: number
  quoteAmount: number
  fee: number
  status: string
  isDemo: boolean
  createdAt: string
  updatedAt: string
}

export type TradeDoc = {
  id: string
  orderId: string
  userId: string
  pair: string
  side: 'buy' | 'sell'
  price: number
  qty: number
  fee: number
  realizedPnl: number
  isDemo: boolean
  createdAt: string
}

export type BotDoc = {
  id: string
  userId: string
  name: string
  strategy: string
  risk: string
  pair: string
  capital: number
  pnl: number
  tradesCount: number
  config: Record<string, string | number>
  status: string
  isDemo: boolean
  startedAt: string
  lastTickAt: string
  lastPrice: number
  createdAt: string
}

export type RewardDoc = {
  id: string
  userId: string
  programKey: string
  title: string
  amount: number
  points: number
  status: string
  conditions: string
  expiresAt: string | null
  createdAt: string
}

export type NftTxDoc = {
  id: string
  nftId: number
  sellerId: string | null
  buyerId: string
  price: number
  fee: number
  txHash: string
  status: string
  createdAt: string
}

const sortDescByDate = <T extends { createdAt: string }>(rows: T[]) =>
  [...rows].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))

async function getPair(symbol: string): Promise<TradingPairDoc> {
  const pairs = await listPairs(false)
  const p = pairs.find((x) => x.symbol === symbol)
  if (!p) fail('Trading pair unavailable')
  return p
}

async function feeRate(uid: string, taker: number): Promise<number> {
  const u = await getUserDoc(uid)
  const disc = TIERS.find((t) => t.name === u?.tier)?.feeDiscount ?? 0
  return taker * (1 - disc / 100)
}

// ---------- Trading & Bots Engine ----------
export async function fillOrder(o: OrderDoc, px: number): Promise<TradeDoc> {
  const p = await getPair(o.pair)
  const rate = await feeRate(o.userId, p.takerFee)
  const notional = +(o.qty * px).toFixed(8)
  const fee = +((notional * rate) / 100).toFixed(8)
  const holdId = `${o.isDemo ? 'demo' : 'real'}_${p.base}`
  const holdRef = doc(db, 'users', o.userId, 'holdings', holdId)
  const holdSnap = await getDoc(holdRef)
  const h = holdSnap.exists() ? (holdSnap.data() as HoldingDoc) : null
  let realized = 0

  if (o.side === 'buy') {
    const cost = notional + fee
    if (o.type === 'limit') {
      const reserved = o.quoteAmount
      const refund = +(reserved - cost).toFixed(8)
      if (refund !== 0) {
        await postLedger({
          userId: o.userId,
          type: 'trade_buy',
          amount: refund,
          fee: 0,
          isDemo: o.isDemo,
          referenceType: 'order',
          referenceId: o.id,
          idempotencyKey: `fillrefund_${o.id}`,
          note: `Limit fill adjustment ${o.pair}`,
        })
      }
    } else {
      await postLedger({
        userId: o.userId,
        type: 'trade_buy',
        amount: -cost,
        fee,
        isDemo: o.isDemo,
        referenceType: 'order',
        referenceId: o.id,
        idempotencyKey: `fill_${o.id}`,
        note: `Buy ${o.qty} ${p.base} @ ${px}`,
      })
    }
    const newQty = (h?.qty ?? 0) + o.qty
    const newAvg = ((h?.qty ?? 0) * (h?.avgCost ?? 0) + notional) / newQty
    await setDoc(holdRef, {
      id: holdId,
      userId: o.userId,
      asset: p.base,
      qty: +newQty.toFixed(8),
      avgCost: +newAvg.toFixed(8),
      isDemo: o.isDemo,
    })
  } else {
    if (!h || h.qty + 1e-12 < o.qty) fail(`Insufficient ${p.base}`)
    realized = +((px - h.avgCost) * o.qty - fee).toFixed(8)
    await postLedger({
      userId: o.userId,
      type: 'trade_sell',
      amount: +(notional - fee).toFixed(8),
      fee,
      isDemo: o.isDemo,
      referenceType: 'order',
      referenceId: o.id,
      idempotencyKey: `fill_${o.id}`,
      note: `Sell ${o.qty} ${p.base} @ ${px}`,
    })
    await updateDoc(holdRef, { qty: Math.max(0, +(h.qty - o.qty).toFixed(8)) })
  }

  const now = new Date().toISOString()
  await updateDoc(doc(db, 'users', o.userId, 'orders', o.id), {
    status: 'filled',
    filledQty: o.qty,
    price: px,
    fee,
    quoteAmount: notional,
    updatedAt: now,
  })

  const tradeId = newId('TRD')
  const trade: TradeDoc = {
    id: tradeId,
    orderId: o.id,
    userId: o.userId,
    pair: o.pair,
    side: o.side,
    price: px,
    qty: o.qty,
    fee,
    realizedPnl: realized,
    isDemo: o.isDemo,
    createdAt: now,
  }
  await setDoc(doc(db, 'users', o.userId, 'trades', tradeId), trade)

  if (!o.isDemo) {
    await payReferralCommissions(o.userId, 'trade_fee', fee, tradeId)
    await notify(
      o.userId,
      'trade',
      `${o.side === 'buy' ? 'Bought' : 'Sold'} ${o.qty} ${p.base}`,
      `${o.type} order filled at ${px.toLocaleString()} USDT. Fee ${fee.toFixed(4)} USDT.`,
    )
  }
  return trade
}

export async function matchOpenOrdersForUser(uid: string): Promise<number> {
  const snap = await getDocs(query(collection(db, 'users', uid, 'orders'), where('status', '==', 'open'), limit(50)))
  const open = snap.docs.map((d) => d.data() as OrderDoc)
  if (!open.length) return 0
  const tickers = await fetchTickersClient([...new Set(open.map((o) => o.pair))])
  let n = 0
  for (const o of open) {
    const t = tickers.find((x) => x.symbol === o.pair)
    if (!t) continue
    if (o.side === 'buy' ? t.price <= o.price : t.price >= o.price) {
      try {
        await fillOrder(o, o.price)
        n++
      } catch {}
    }
  }
  if (n > 0) invalidateUserCache(uid)
  return n
}

export async function tickBotsForUser(uid: string) {
  const snap = await getDocs(query(collection(db, 'users', uid, 'bots'), where('status', '==', 'running'), limit(50)))
  const running = snap.docs.map((d) => d.data() as BotDoc)
  if (!running.length) return
  const [tickers, feePct, secondBoostPct, boostRewardSnap] = await Promise.all([
    fetchTickersClient([...new Set(running.map((b) => b.pair))]),
    getSetting<number>('trading_fee_pct'),
    getSetting<number>('second_deposit_profit_boost_pct'),
    getDoc(doc(db, 'users', uid, 'rewards', 'inr_second_deposit_boost')).catch(() => null),
  ])
  const boostStatus = boostRewardSnap?.exists() ? String(boostRewardSnap.data()?.status ?? '') : ''
  const hasSecondDepositBoost = boostStatus === 'granted' || boostStatus === 'unlocked'
  const boostFactor = hasSecondDepositBoost && Number(secondBoostPct) > 0 ? 1 + Number(secondBoostPct) / 100 : 1

  for (const b of running) {
    const t = tickers.find((x) => x.symbol === b.pair)
    const lastMs = new Date(b.lastTickAt).getTime()
    if (!t || Date.now() - lastMs < 60e3) continue
    const now = new Date().toISOString()
    if (!b.lastPrice) {
      await updateDoc(doc(db, 'users', uid, 'bots', b.id), { lastPrice: t.price, lastTickAt: now })
      continue
    }
    const move = (t.price - b.lastPrice) / b.lastPrice
    const lev = STRATEGY_RISK[b.risk as keyof typeof STRATEGY_RISK] ?? 0.7
    const s = STRATEGIES[b.strategy as keyof typeof STRATEGIES] ?? STRATEGIES.grid
    let pnl: number
    let tradesMade = 0
    if (b.strategy === 'grid') {
      tradesMade = Math.floor(Math.abs(move) / 0.0025)
      pnl = tradesMade * b.capital * 0.0025 * s.capture * lev - Math.abs(move) * b.capital * 0.5 * lev
    } else if (b.strategy === 'trend') {
      const long = move > 0
      pnl = (long ? move : -move * 0.15) * b.capital * s.capture * lev
      tradesMade = Math.abs(move) > 0.004 ? 1 : 0
    } else {
      pnl = move * b.capital * s.capture * lev
      tradesMade = b.strategy === 'dca' ? 1 : Math.abs(move) > 0.003 ? 1 : 0
    }
    if (pnl > 0 && boostFactor > 1) {
      pnl = +(pnl * boostFactor).toFixed(8)
    }
    const fees = tradesMade * b.capital * 0.1 * (feePct / 100)
    pnl = +(pnl - fees).toFixed(8)
    if (pnl !== 0) {
      await postLedger({
        userId: b.userId,
        type: 'bot_pnl',
        amount: pnl,
        fee: fees,
        isDemo: b.isDemo,
        referenceType: 'bot',
        referenceId: b.id,
        note: `${s.name} bot ${b.pair} mark-to-market`,
      }).catch(() => {})
    }
    await updateDoc(doc(db, 'users', uid, 'bots', b.id), {
      pnl: +(b.pnl + pnl).toFixed(8),
      tradesCount: b.tradesCount + tradesMade,
      lastPrice: t.price,
      lastTickAt: now,
    })
    invalidateUserCache(uid, ['bots', 'portfolio'])
  }
}

export async function expirePendingDepositsForUser(uid: string) {
  const now = new Date().toISOString()
  const [depSnap, inrSnap] = await Promise.all([
    getDocs(query(collection(db, 'users', uid, 'deposits'), where('status', '==', 'pending'), limit(25))),
    getDocs(query(collection(db, 'users', uid, 'inrDeposits'), where('status', '==', 'pending'), limit(25))),
  ])
  for (const d of depSnap.docs) {
    const dep = d.data() as DepositDoc
    if (dep.expiresAt < now) {
      await updateDoc(d.ref, { status: 'expired', updatedAt: now }).catch(() => {})
    }
  }
  for (const d of inrSnap.docs) {
    const dep = d.data() as InrDepositDoc
    if (!dep.reference && dep.expiresAt < now) {
      await updateDoc(d.ref, { status: 'expired', updatedAt: now }).catch(() => {})
    }
  }
}

export async function runMarketTickForUser(uid: string) {
  const [matched] = await Promise.all([
    matchOpenOrdersForUser(uid),
    tickBotsForUser(uid),
    shouldRunBgTick(uid, 'expireDeposits', 3 * 60_000) ? expirePendingDepositsForUser(uid) : Promise.resolve(),
  ])
  return { matched }
}

// ---------- Trading Endpoints ----------
const SYM = z.string().regex(/^[A-Z]{5,12}$/)

function makeBatchTxDoc(input: {
  idempotencyKey: string
  userId: string
  type: string
  amount: number
  currency?: Currency
  network?: string | null
  fee?: number
  status?: string
  txHash?: string | null
  referenceType?: string | null
  referenceId?: string | number | null
  balanceAfter: number
  note?: string | null
  isDemo?: boolean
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
      currency: input.currency ?? 'USDT',
      network: input.network ?? null,
      fee: input.fee ?? 0,
      commission: 0,
      status: input.status ?? 'completed',
      txHash: input.txHash ?? null,
      referenceType: input.referenceType ?? null,
      referenceId: input.referenceId ?? null,
      idempotencyKey: input.idempotencyKey,
      balanceAfter: Math.max(0, +input.balanceAfter.toFixed(8)),
      note: input.note ?? null,
      isDemo: input.isDemo ?? false,
      createdAt: input.now,
      updatedAt: input.now,
    },
  }
}

export async function placeOrder(data: {
  symbol: string
  side: 'buy' | 'sell'
  type: 'market' | 'limit'
  qty: number
  price?: number
  demo: boolean
}) {
  const u = await requireActiveUser()
  const parsed = z
    .object({
      symbol: SYM,
      side: z.enum(['buy', 'sell']),
      type: z.enum(['market', 'limit']),
      qty: z.number().positive(),
      price: z.number().positive().optional(),
      demo: z.boolean(),
    })
    .parse(data)

  if (!parsed.demo && !u.emailVerified) fail('Verify your email to trade with real funds')
  if (parsed.type === 'limit' && !parsed.price) fail('Limit price required')

  const [p, mkt] = await Promise.all([getPair(parsed.symbol), fetchPriceClient(parsed.symbol)])
  const disc = TIERS.find((t) => t.name === u.tier)?.feeDiscount ?? 0
  const rate = p.takerFee * (1 - disc / 100)
  const px = parsed.type === 'market' ? mkt : parsed.price!
  const notional = +(parsed.qty * px).toFixed(8)
  if (notional < p.minNotional) fail(`Minimum order is ${p.minNotional} USDT`)

  const holdId = holdingDocId(p.base, parsed.demo)
  const holdRef = doc(db, 'users', u.uid, 'holdings', holdId)
  const liveHoldings = getLiveCollections(u.uid).holdings as HoldingDoc[] | undefined
  let holdings: HoldingDoc[]
  if (liveHoldings) {
    holdings = liveHoldings
  } else {
    const hSnap = await getDoc(holdRef)
    holdings = hSnap.exists() ? [hSnap.data() as HoldingDoc] : []
  }

  const fundsCheck = validateTradeOrderBalance({
    user: u,
    mode: parsed.demo,
    side: parsed.side,
    baseAsset: p.base,
    qty: parsed.qty,
    price: px,
    holdings,
    feeRatePct: parsed.side === 'buy' ? rate : 0,
  })
  if (!fundsCheck.ok) fail(fundsCheck.message)

  const reserve = +(notional * (1 + rate / 100)).toFixed(8)
  const crosses = parsed.type === 'market' || (parsed.side === 'buy' ? mkt <= px : mkt >= px)
  const fillPx = parsed.type === 'market' ? mkt : px
  const fillNotional = +(parsed.qty * fillPx).toFixed(8)
  const fee = +((fillNotional * rate) / 100).toFixed(8)
  const now = new Date().toISOString()
  const oid = newId('ORD')
  const userRef = doc(db, 'users', u.uid)
  const orderRef = doc(db, 'users', u.uid, 'orders', oid)
  const availField = parsed.demo ? 'demoBalance' : 'balance'
  const availUsdt = getAvailableBalance(u, parsed.demo, 'USDT', holdings)

  const openOrder: OrderDoc = {
    id: oid,
    userId: u.uid,
    pair: parsed.symbol,
    side: parsed.side,
    type: parsed.type,
    price: px,
    qty: parsed.qty,
    filledQty: 0,
    quoteAmount: parsed.side === 'buy' ? reserve : 0,
    fee: 0,
    status: 'open',
    isDemo: parsed.demo,
    createdAt: now,
    updatedAt: now,
  }

  if (!crosses) {
    const batch = writeBatch(db)
    batch.set(orderRef, openOrder)
    if (parsed.side === 'buy') {
      const nextBal = Math.max(0, +(availUsdt - reserve).toFixed(8))
      const txBuilt = makeBatchTxDoc({
        idempotencyKey: `reserve_${oid}`,
        userId: u.uid,
        type: 'trade_buy',
        amount: -reserve,
        status: 'pending',
        referenceType: 'order',
        referenceId: oid,
        balanceAfter: nextBal,
        note: `Reserve for limit buy ${parsed.symbol}`,
        isDemo: parsed.demo,
        now,
      })
      batch.update(userRef, { [availField]: nextBal, updatedAt: now })
      batch.set(doc(db, 'users', u.uid, 'transactions', txBuilt.docId), txBuilt.row)
      await batch.commit()
      patchCachedUserDoc(u.uid, { [availField]: nextBal, updatedAt: now })
    } else {
      await batch.commit()
    }
    invalidateUserCache(u.uid, ['portfolio', 'tx:', 'history'])
    void audit(u.uid, 'order.place', 'order', oid, parsed).catch(() => {})
    return { id: oid, filled: false, price: mkt }
  }

  // Crossing limit or market order: create open order + ledger + holding + trade atomically, then mark filled.
  const existingHolding = getHolding(holdings, p.base, parsed.demo)
  const prevQty = existingHolding?.qty ?? 0
  const prevAvg = Number(existingHolding?.avgCost ?? 0)
  const batch1 = writeBatch(db)
  batch1.set(orderRef, openOrder)

  let nextBal = availUsdt
  let nextHolding: HoldingDoc
  let realized = 0
  const cost = +(fillNotional + fee).toFixed(8)

  if (parsed.side === 'buy') {
    nextBal = Math.max(0, +(availUsdt - cost).toFixed(8))
    const newQty = +(prevQty + parsed.qty).toFixed(8)
    const newAvg = +(((prevQty * prevAvg + fillNotional) / newQty) || fillPx).toFixed(8)
    nextHolding = {
      id: holdId,
      userId: u.uid,
      asset: p.base,
      qty: newQty,
      avgCost: newAvg,
      isDemo: parsed.demo,
    }
    const txBuilt = makeBatchTxDoc({
      idempotencyKey: `fill_${oid}`,
      userId: u.uid,
      type: 'trade_buy',
      amount: -cost,
      fee,
      referenceType: 'order',
      referenceId: oid,
      balanceAfter: nextBal,
      note: `Buy ${parsed.qty} ${p.base} @ ${fillPx}`,
      isDemo: parsed.demo,
      now,
    })
    batch1.update(userRef, { [availField]: nextBal, updatedAt: now })
    batch1.set(holdRef, nextHolding)
    batch1.set(doc(db, 'users', u.uid, 'transactions', txBuilt.docId), txBuilt.row)
  } else {
    const proceeds = +(fillNotional - fee).toFixed(8)
    nextBal = Math.max(0, +(availUsdt + proceeds).toFixed(8))
    realized = +((fillPx - prevAvg) * parsed.qty - fee).toFixed(8)
    nextHolding = {
      id: holdId,
      userId: u.uid,
      asset: p.base,
      qty: Math.max(0, +(prevQty - parsed.qty).toFixed(8)),
      avgCost: prevAvg,
      isDemo: parsed.demo,
    }
    const txBuilt = makeBatchTxDoc({
      idempotencyKey: `fill_${oid}`,
      userId: u.uid,
      type: 'trade_sell',
      amount: proceeds,
      fee,
      referenceType: 'order',
      referenceId: oid,
      balanceAfter: nextBal,
      note: `Sell ${parsed.qty} ${p.base} @ ${fillPx}`,
      isDemo: parsed.demo,
      now,
    })
    batch1.update(userRef, { [availField]: nextBal, updatedAt: now })
    batch1.set(holdRef, nextHolding)
    batch1.set(doc(db, 'users', u.uid, 'transactions', txBuilt.docId), txBuilt.row)
  }

  const tradeId = newId('TRD')
  const tradeDoc: TradeDoc = {
    id: tradeId,
    orderId: oid,
    userId: u.uid,
    pair: parsed.symbol,
    side: parsed.side,
    price: fillPx,
    qty: parsed.qty,
    fee,
    realizedPnl: realized,
    isDemo: parsed.demo,
    createdAt: now,
  }
  batch1.set(doc(db, 'users', u.uid, 'trades', tradeId), tradeDoc)

  await batch1.commit()
  await updateDoc(orderRef, {
    status: 'filled',
    filledQty: parsed.qty,
    price: fillPx,
    fee,
    quoteAmount: fillNotional,
    updatedAt: now,
  })

  patchCachedUserDoc(u.uid, { [availField]: nextBal, updatedAt: now })
  upsertCachedHolding(u.uid, nextHolding)
  invalidateUserCache(u.uid, ['portfolio', 'tx:', 'history'])

  void (async () => {
    await audit(u.uid, 'order.place', 'order', oid, parsed).catch(() => {})
    if (!parsed.demo) {
      await payReferralCommissions(u.uid, 'trade_fee', fee, tradeId).catch(() => {})
      await notify(
        u.uid,
        'trade',
        `${parsed.side === 'buy' ? 'Bought' : 'Sold'} ${parsed.qty} ${p.base}`,
        `${parsed.type} order filled at ${fillPx.toLocaleString()} USDT. Fee ${fee.toFixed(4)} USDT.`,
      ).catch(() => {})
    }
  })()

  return { id: oid, filled: true, price: mkt }
}

export async function cancelOrder(data: { id: string | number }) {
  const u = await requireActiveUser()
  const oid = String(data.id)
  const ref = doc(db, 'users', u.uid, 'orders', oid)
  const cachedOrders = getLiveCollections(u.uid).orders as OrderDoc[] | undefined
  let o = cachedOrders?.find((x) => x.id === oid) ?? null
  if (!o) {
    const snap = await getDoc(ref)
    o = snap.exists() ? (snap.data() as OrderDoc) : null
  }
  if (!o || o.userId !== u.uid || o.status !== 'open') fail('Order not open')

  const now = new Date().toISOString()
  const batch = writeBatch(db)
  batch.update(ref, { status: 'cancelled', updatedAt: now })

  let nextBal: number | null = null
  const availField = o.isDemo ? 'demoBalance' : 'balance'
  if (o.side === 'buy') {
    const curBal = getAvailableBalance(u, o.isDemo, 'USDT')
    nextBal = Math.max(0, +(curBal + o.quoteAmount).toFixed(8))
    const txBuilt = makeBatchTxDoc({
      idempotencyKey: `cancel_${o.id}`,
      userId: o.userId,
      type: 'trade_buy',
      amount: o.quoteAmount,
      referenceType: 'order',
      referenceId: o.id,
      balanceAfter: nextBal,
      note: `Cancel limit buy ${o.pair}`,
      isDemo: o.isDemo,
      now,
    })
    batch.update(doc(db, 'users', o.userId), { [availField]: nextBal, updatedAt: now })
    batch.set(doc(db, 'users', o.userId, 'transactions', txBuilt.docId), txBuilt.row)
  }

  await batch.commit()
  if (nextBal !== null) {
    patchCachedUserDoc(u.uid, { [availField]: nextBal, updatedAt: now })
  }
  invalidateUserCache(u.uid, ['portfolio', 'tx:', 'history'])
  void audit(u.uid, 'order.cancel', 'order', o.id).catch(() => {})
  return { ok: true }
}

export async function getTradingState(data: { symbol: string; demo: boolean }) {
  const u = await requireActiveUser()
  const parsed = z.object({ symbol: SYM, demo: z.boolean() }).parse(data)

  // Non-blocking background order check so opening the terminal never stalls on Binance REST.
  if (shouldRunBgTick(u.uid, 'matchOrders', 15_000)) {
    void matchOpenOrdersForUser(u.uid).catch(() => {})
  }

  return readThroughTab(
    u.uid,
    `trading:${parsed.symbol}:${parsed.demo}`,
    15_000,
    async () => {
      const [p, holdSnap, ordSnap, trdSnap] = await Promise.all([
        getPair(parsed.symbol),
        getDocs(query(collection(db, 'users', u.uid, 'holdings'), limit(50))),
        getDocs(query(collection(db, 'users', u.uid, 'orders'), orderBy('createdAt', 'desc'), limit(100))),
        getDocs(query(collection(db, 'users', u.uid, 'trades'), orderBy('createdAt', 'desc'), limit(60))),
      ])

      const hs = holdSnap.docs
        .map((d) => d.data() as HoldingDoc)
        .filter((h) => h.isDemo === parsed.demo && h.qty > 0)
      const allOrders = sortDescByDate(ordSnap.docs.map((d) => d.data() as OrderDoc)).filter(
        (o) => o.isDemo === parsed.demo,
      )
      const trades = sortDescByDate(trdSnap.docs.map((d) => d.data() as TradeDoc))
        .filter((t) => t.isDemo === parsed.demo)
        .slice(0, 30)

      const disc = TIERS.find((t) => t.name === u.tier)?.feeDiscount ?? 0

      return {
        pair: p,
        quote: parsed.demo ? u.demoBalance : u.balance,
        base: hs.find((h) => h.asset === p.base) ?? null,
        holdings: hs,
        feeRate: p.takerFee * (1 - disc / 100),
        open: allOrders.filter((o) => o.status === 'open'),
        history: allOrders.filter((o) => o.status !== 'open').slice(0, 30),
        trades,
      }
    },
    { swr: true },
  )
}

export async function getBots() {
  const u = await requireActiveUser()
  if (shouldRunBgTick(u.uid, 'tickBots', 30_000)) {
    void tickBotsForUser(u.uid).catch(() => {})
  }
  return readThroughTab(
    u.uid,
    'bots',
    30_000,
    async () => {
      const [snap, pairs] = await Promise.all([
        getDocs(query(collection(db, 'users', u.uid, 'bots'), orderBy('createdAt', 'desc'), limit(50))),
        listPairs(false),
      ])
      const bots = sortDescByDate(snap.docs.map((d) => d.data() as BotDoc))
      return {
        bots,
        strategies: STRATEGIES,
        pairs,
      }
    },
    { swr: true },
  )
}

export async function createBot(data: {
  name: string
  strategy: 'grid' | 'dca' | 'ai' | 'trend'
  risk: 'conservative' | 'balanced' | 'advanced'
  pair: string
  capital: number
  demo: boolean
  config?: Record<string, string | number>
}) {
  const u = await requireActiveUser()
  const parsed = z
    .object({
      name: z.string().trim().min(2).max(40),
      strategy: z.enum(['grid', 'dca', 'ai', 'trend']),
      risk: z.enum(['conservative', 'balanced', 'advanced']),
      pair: SYM,
      capital: z.number().min(50),
      demo: z.boolean(),
      config: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
    })
    .parse(data)

  if (!parsed.demo && !u.emailVerified) fail('Verify your email to start a real-funds bot')
  const check = validateBotCapital({ user: u, mode: parsed.demo, capital: parsed.capital })
  if (!check.ok) fail(check.message)

  const [, px] = await Promise.all([getPair(parsed.pair), fetchPriceClient(parsed.pair)])
  const bid = newId('BOT')
  const now = new Date().toISOString()
  const b: BotDoc = {
    id: bid,
    userId: u.uid,
    name: parsed.name,
    strategy: parsed.strategy,
    risk: parsed.risk,
    pair: parsed.pair,
    capital: parsed.capital,
    pnl: 0,
    tradesCount: 0,
    config: parsed.config,
    status: 'running',
    isDemo: parsed.demo,
    startedAt: now,
    lastTickAt: now,
    lastPrice: px,
    createdAt: now,
  }

  const availField = parsed.demo ? 'demoBalance' : 'balance'
  const availUsdt = getAvailableBalance(u, parsed.demo, 'USDT')
  const nextBal = Math.max(0, +(availUsdt - parsed.capital).toFixed(8))
  const txBuilt = makeBatchTxDoc({
    idempotencyKey: `botalloc_${bid}`,
    userId: u.uid,
    type: 'bot_allocation',
    amount: -parsed.capital,
    referenceType: 'bot',
    referenceId: bid,
    balanceAfter: nextBal,
    note: `Allocate to ${parsed.name}`,
    isDemo: parsed.demo,
    now,
  })

  const batch = writeBatch(db)
  batch.set(doc(db, 'users', u.uid, 'bots', bid), b)
  batch.update(doc(db, 'users', u.uid), { [availField]: nextBal, updatedAt: now })
  batch.set(doc(db, 'users', u.uid, 'transactions', txBuilt.docId), txBuilt.row)
  await batch.commit()

  patchCachedUserDoc(u.uid, { [availField]: nextBal, updatedAt: now })
  invalidateUserCache(u.uid, ['portfolio', 'tx:', 'history'])
  void audit(u.uid, 'bot.create', 'bot', bid, parsed).catch(() => {})
  return b
}

export async function controlBot(data: { id: string | number; action: 'pause' | 'resume' | 'stop' }) {
  const u = await requireActiveUser()
  const bid = String(data.id)
  const ref = doc(db, 'users', u.uid, 'bots', bid)
  const cachedBots = getLiveCollections(u.uid).bots as BotDoc[] | undefined
  let b = cachedBots?.find((x) => x.id === bid) ?? null
  if (!b) {
    const snap = await getDoc(ref)
    b = snap.exists() ? (snap.data() as BotDoc) : null
  }
  if (!b || b.userId !== u.uid || b.status === 'stopped') fail('Bot not found')

  const now = new Date().toISOString()
  if (data.action === 'stop') {
    const release = Math.max(0, +(b.capital + b.pnl).toFixed(8))
    const availField = b.isDemo ? 'demoBalance' : 'balance'
    const curBal = getAvailableBalance(u, b.isDemo, 'USDT')
    const nextBal = Math.max(0, +(curBal + release).toFixed(8))
    const txBuilt = makeBatchTxDoc({
      idempotencyKey: `botrelease_${b.id}`,
      userId: b.userId,
      type: 'bot_release',
      amount: release,
      referenceType: 'bot',
      referenceId: b.id,
      balanceAfter: nextBal,
      note: `Release ${b.name}`,
      isDemo: b.isDemo,
      now,
    })
    const batch = writeBatch(db)
    batch.update(doc(db, 'users', b.userId), { [availField]: nextBal, updatedAt: now })
    batch.set(doc(db, 'users', b.userId, 'transactions', txBuilt.docId), txBuilt.row)
    batch.update(ref, { status: 'stopped' })
    await batch.commit()
    patchCachedUserDoc(u.uid, { [availField]: nextBal, updatedAt: now })
  } else {
    await updateDoc(ref, {
      status: data.action === 'pause' ? 'paused' : 'running',
      lastTickAt: now,
    })
  }
  invalidateUserCache(u.uid, ['portfolio', 'tx:', 'history'])
  void audit(u.uid, `bot.${data.action}`, 'bot', b.id).catch(() => {})
  return { ok: true }
}

// ---------- Wallet, Crypto Deposits/Withdrawals & INR Rails ----------
const NET = z.enum(['TRC20', 'ERC20', 'BEP20'])
const INR_METHOD = z.enum(INR_METHODS)

export async function getDepositInfo() {
  const u = await requireActiveUser()
  return readThroughTab(
    u.uid,
    'depositInfo',
    30_000,
    async () => {
      const [snap, settings] = await Promise.all([
        getDocs(query(collection(db, 'users', u.uid, 'deposits'), orderBy('createdAt', 'desc'), limit(50))),
        getAllSettings(),
      ])
      const history = sortDescByDate(snap.docs.map((d) => d.data() as DepositDoc)).slice(0, 50)
      return {
        addresses: settings.deposit_addresses as Record<string, string>,
        feePct: Number(settings.deposit_fee_pct),
        min: Number(settings.deposit_min),
        confirmations: settings.required_confirmations as Record<string, number>,
        history,
        chainVerify: false,
      }
    },
    { swr: true },
  )
}

export async function createDeposit(data: { network: 'TRC20' | 'ERC20' | 'BEP20'; amount: number }) {
  const u = await requireActiveUser()
  const parsed = z.object({ network: NET, amount: z.number().positive().max(1e7) }).parse(data)
  if (!u.emailVerified) fail('Verify your email before depositing')
  const min = await getSetting<number>('deposit_min')
  if (parsed.amount < min) fail(`Minimum deposit is ${min} USDT`)
  const addresses = await getSetting<Record<string, string>>('deposit_addresses')
  const conf = await getSetting<Record<string, number>>('required_confirmations')
  const feePct = await getSetting<number>('deposit_fee_pct')
  const fee = +((parsed.amount * feePct) / 100).toFixed(8)
  const id = newId('DEP')
  const now = new Date().toISOString()
  const dep: DepositDoc = {
    id,
    userId: u.uid,
    network: parsed.network,
    address: addresses[parsed.network],
    amount: parsed.amount,
    fee,
    credited: +(parsed.amount - fee).toFixed(8),
    txHash: null,
    confirmations: 0,
    requiredConfirmations: conf[parsed.network],
    status: 'pending',
    expiresAt: new Date(Date.now() + 2 * 3600e3).toISOString(),
    reason: null,
    createdAt: now,
    updatedAt: now,
  }
  await setDoc(doc(db, 'users', u.uid, 'deposits', id), dep)
  await audit(u.uid, 'deposit.create', 'deposit', id, { network: parsed.network, amount: parsed.amount })
  invalidateUserCache(u.uid, ['depositInfo'])
  return dep
}

export async function submitDepositHash(data: { id: string | number; txHash: string }) {
  const u = await requireActiveUser()
  const parsed = z
    .object({
      id: z.union([z.string(), z.number()]),
      txHash: z.string().trim().regex(/^(0x)?[0-9a-fA-F]{64}$/, 'Enter a valid 64-character transaction hash'),
    })
    .parse(data)

  const id = String(parsed.id)
  const ref = doc(db, 'users', u.uid, 'deposits', id)
  const snap = await getDoc(ref)
  const d = snap.exists() ? (snap.data() as DepositDoc) : null
  if (!d) fail('Deposit not found', 404)
  if (d.status !== 'pending') fail('This deposit is no longer pending')
  const now = new Date().toISOString()
  if (d.expiresAt < now) {
    await updateDoc(ref, { status: 'expired', updatedAt: now })
    fail('Deposit window expired. Create a new deposit.')
  }

  const allUserDeps = await getDocs(collection(db, 'users', u.uid, 'deposits'))
  const localDupe = allUserDeps.docs.find((x) => x.data().txHash === parsed.txHash && x.id !== d.id)
  if (localDupe) fail('This transaction hash was already submitted')

  const refKey = safeDocId(`txhash_${parsed.txHash.toLowerCase()}`)
  const usedRef = doc(db, 'usedReferences', refKey)
  const usedSnap = await getDoc(usedRef).catch(() => null)
  if (usedSnap?.exists()) fail('This transaction hash was already submitted')
  await setDoc(usedRef, { uid: u.uid, kind: 'crypto_deposit', createdAt: now }).catch(() => {})

  await updateDoc(ref, { txHash: parsed.txHash, updatedAt: now })
  await notify(
    u.uid,
    'deposit',
    'Deposit submitted',
    `We are monitoring the ${d.network} network for ${d.requiredConfirmations} confirmations.`,
  )
  invalidateUserCache(u.uid, ['depositInfo', 'notifications'])
  return { ok: true }
}

export async function getWithdrawInfo() {
  const u = await requireActiveUser()
  return readThroughTab(
    u.uid,
    'withdrawInfo',
    30_000,
    async () => {
      const [snap, settings] = await Promise.all([
        getDocs(query(collection(db, 'users', u.uid, 'withdrawals'), orderBy('createdAt', 'desc'), limit(50))),
        getAllSettings(),
      ])
      const history = sortDescByDate(snap.docs.map((d) => d.data() as WithdrawalDoc)).slice(0, 50)
      const since = new Date(Date.now() - 864e5).toISOString()
      const usedToday = history
        .filter((w) => w.createdAt >= since && !['rejected', 'failed'].includes(w.status))
        .reduce((a, w) => a + w.amount, 0)
      return {
        networkFee: settings.withdraw_network_fee as Record<string, number>,
        commissionPct: Number(settings.withdraw_commission_pct),
        min: Number(settings.withdraw_min),
        dailyLimit: Number(settings.withdraw_daily_limit),
        usedToday,
        history,
      }
    },
    { swr: true },
  )
}

export async function requestWithdrawCode(preview?: {
  amountLabel?: string
  currency?: string
  destination?: string
}): Promise<{
  sent: boolean
  fallback: boolean
  maskedEmail?: string
  devCode?: string
  cooldownSec: number
}> {
  const u = await requireActiveUser()
  const existingSnap = await getDocs(
    query(collection(db, 'users', u.uid, 'authTokens'), where('kind', '==', 'withdrawal')),
  ).catch(() => null)
  if (existingSnap) {
    const cooldown = computeOtpCooldownRemainingSec(
      existingSnap.docs.map((d) => d.data() as { kind?: string; createdAt?: string }),
      'withdrawal',
    )
    if (cooldown > 0) {
      fail(`Please wait ${cooldown} seconds before requesting another verification code.`)
    }
  }

  const code = await issueToken(u.uid, 'withdrawal', 10)
  const idToken = await auth.currentUser?.getIdToken().catch(() => null)

  let sent = false
  let maskedEmail = u.email

  if (typeof window !== 'undefined' && idToken) {
    try {
      const res = await fetch('/api/send-withdrawal-otp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          code,
          amountLabel: preview?.amountLabel,
          currency: preview?.currency,
          destination: preview?.destination,
        }),
      })
      if (res.ok) {
        const payload = (await res.json()) as {
          sent?: boolean
          maskedEmail?: string
        }
        sent = Boolean(payload.sent)
        if (payload.maskedEmail) maskedEmail = payload.maskedEmail
      }
    } catch {
      sent = false
    }
  }

  if (sent) {
    await notify(
      u.uid,
      'security',
      'Withdrawal verification code sent',
      `A 6-digit verification code was sent to ${maskedEmail}. It expires in 10 minutes.`,
    )
    return { sent: true, fallback: false, maskedEmail, cooldownSec: 60 }
  }

  await notify(
    u.uid,
    'security',
    'Withdrawal confirmation code',
    `Your 6-digit withdrawal code is ${code}. Expires in 10 minutes. Never share it.`,
  )
  return { sent: false, fallback: true, maskedEmail, devCode: code, cooldownSec: 60 }
}

export async function createWithdrawal(data: {
  network: 'TRC20' | 'ERC20' | 'BEP20'
  address: string
  amount: number
  code: string
}) {
  const u = await requireActiveUser()
  const parsed = z
    .object({ network: NET, address: z.string().trim(), amount: z.number().positive(), code: z.string().length(6) })
    .parse(data)

  if (!u.emailVerified) fail('Verify your email first')
  if (u.kycStatus !== 'approved') fail('KYC verification is required for withdrawals')
  if (!isValidAddress(parsed.network, parsed.address)) fail(`That is not a valid ${parsed.network} address`)
  const tokenOk =
    (await consumeToken(u.uid, 'withdrawal', parsed.code)) ||
    (await consumeToken(u.uid, 'withdraw_2fa', parsed.code))
  const ok = tokenOk || (u.twoFactorEnabled && verifyTotp(u.twoFactorSecret!, parsed.code))
  if (!ok) fail('Invalid or expired verification code')

  const min = await getSetting<number>('withdraw_min')
  if (parsed.amount < min) fail(`Minimum withdrawal is ${min} USDT`)
  const fees = await getSetting<Record<string, number>>('withdraw_network_fee')
  const pct = await getSetting<number>('withdraw_commission_pct')
  const limit = await getSetting<number>('withdraw_daily_limit')
  const reviewAbove = await getSetting<number>('withdraw_auto_review_above')

  const [snap, inrSnap] = await Promise.all([
    getDocs(collection(db, 'users', u.uid, 'withdrawals')),
    getDocs(collection(db, 'users', u.uid, 'inrWithdrawals')),
  ])
  const quota = compute24hWithdrawalQuota(
    snap.docs.map((d) => d.data() as WithdrawalDoc),
    inrSnap.docs.map((d) => d.data() as InrWithdrawalDoc),
  )
  if (quota.remaining <= 0) fail(DAILY_COUNT_LIMIT_ERROR)

  const since = new Date(Date.now() - 864e5).toISOString()
  const usedToday = snap.docs
    .map((d) => d.data() as WithdrawalDoc)
    .filter((w) => w.createdAt >= since && !['rejected', 'failed'].includes(w.status))
    .reduce((a, w) => a + w.amount, 0)
  if (usedToday + parsed.amount > limit) fail(`Daily withdrawal limit of ${limit} USDT exceeded`)

  const networkFee = fees[parsed.network]
  const commission = +((parsed.amount * pct) / 100).toFixed(8)
  const receivable = +(parsed.amount - networkFee - commission).toFixed(8)
  if (receivable <= 0) fail('Amount does not cover fees')

  const flags: string[] = []
  if (parsed.amount >= reviewAbove) flags.push('large_amount')
  if (u.createdAt > new Date(Date.now() - 2 * 864e5).toISOString()) flags.push('new_account')
  if (u.lastLoginAt && u.lastLoginAt > new Date(Date.now() - 600e3).toISOString() && !u.twoFactorEnabled) {
    flags.push('recent_login_no_2fa')
  }

  const wid = newId('WD')
  const now = new Date().toISOString()
  const w: WithdrawalDoc = {
    id: wid,
    userId: u.uid,
    network: parsed.network,
    address: parsed.address,
    amount: parsed.amount,
    networkFee,
    commission,
    receivable,
    status: flags.length ? 'under_review' : 'pending',
    txHash: null,
    riskFlags: flags,
    reason: null,
    reviewedBy: null,
    createdAt: now,
    updatedAt: now,
  }
  await setDoc(doc(db, 'users', u.uid, 'withdrawals', wid), w)
  try {
    await postLedger({
      userId: u.uid,
      type: 'withdrawal',
      amount: -parsed.amount,
      network: parsed.network,
      fee: networkFee,
      commission,
      status: 'pending',
      referenceType: 'withdrawal',
      referenceId: wid,
      idempotencyKey: `wd_${wid}`,
      lockDelta: parsed.amount,
    })
  } catch (e) {
    await deleteDoc(doc(db, 'users', u.uid, 'withdrawals', wid)).catch(() => {})
    throw e
  }
  await notify(
    u.uid,
    'withdrawal',
    'Withdrawal requested',
    `${parsed.amount} USDT to ${parsed.address.slice(0, 8)}… is ${flags.length ? 'under review' : 'pending approval'}.`,
  )
  await audit(u.uid, 'withdrawal.create', 'withdrawal', wid, { amount: parsed.amount, flags })
  invalidateUserCache(u.uid)
  return w
}

// ---------- INR Rails ----------
export async function getInrInfo() {
  const u = await requireActiveUser()
  return readThroughTab(
    u.uid,
    'inrInfo',
    30_000,
    async () => {
      const [depSnap, cryptoDepSnap, wdSnap, settings, offer] = await Promise.all([
        getDocs(query(collection(db, 'users', u.uid, 'inrDeposits'), orderBy('createdAt', 'desc'), limit(50))),
        getDocs(query(collection(db, 'users', u.uid, 'deposits'), orderBy('createdAt', 'desc'), limit(50))),
        getDocs(query(collection(db, 'users', u.uid, 'inrWithdrawals'), orderBy('createdAt', 'desc'), limit(50))),
        getAllSettings(),
        inrOfferTerms(),
      ])
      const depositsList = sortDescByDate(depSnap.docs.map((d) => d.data() as InrDepositDoc)).slice(0, 50)
      const withdrawalsList = sortDescByDate(wdSnap.docs.map((d) => d.data() as InrWithdrawalDoc)).slice(0, 50)
      const confirmedInrCount = depositsList.filter((d) => d.status === 'confirmed').length
      const confirmedCryptoCount = cryptoDepSnap.docs.filter((d) => d.data().status === 'confirmed').length
      const confirmedDepositsCount = confirmedInrCount + confirmedCryptoCount
      const since = new Date(Date.now() - 864e5).toISOString()
      const usedToday = withdrawalsList
        .filter((w) => w.createdAt >= since && !['rejected', 'failed'].includes(w.status))
        .reduce((a, w) => a + w.amountInr, 0)
      const fallback = Number(settings.inr_per_usdt ?? 86.5)
      const q = inrQuoteNonBlocking(fallback)

      return {
        enabled: Boolean(settings.inr_enabled),
        rate: q.rate,
        rateLive: q.live,
        depositMin: Number(settings.inr_deposit_min),
        depositMax: Number(settings.inr_deposit_max),
        withdrawMin: normalizeMinInrWithdrawal(settings.inr_withdraw_min),
        withdrawFeePct: Number(settings.inr_withdraw_fee_pct),
        withdrawDailyLimit: Number(settings.inr_withdraw_daily_limit),
        usedToday,
        upiId: String(settings.inr_upi_id ?? ''),
        payeeName: String(settings.inr_payee_name ?? ''),
        bank: settings.inr_bank as { holder: string; bank: string; account: string; ifsc: string },
        offer,
        firstDepositDone: confirmedDepositsCount > 0,
        confirmedDepositsCount,
        secondDepositUnlocked: confirmedDepositsCount === 1,
        secondDepositBoostGranted: confirmedDepositsCount >= 2,
        balanceUsdt: u.balance,
        balanceInr: u.balanceInr,
        lockedInr: u.lockedInr,
        convertFeePct: Number(settings.convert_fee_pct),
        deposits: depositsList,
        withdrawals: withdrawalsList,
      }
    },
    { swr: true },
  )
}

export async function createInrDeposit(data: { method: 'upi' | 'bank'; amountInr: number }) {
  const u = await requireActiveUser()
  const parsed = z.object({ method: INR_METHOD, amountInr: z.number().positive().max(1e8) }).parse(data)
  if (!(await getSetting<boolean>('inr_enabled'))) fail('Rupee deposits are currently disabled')
  if (!u.emailVerified) fail('Verify your email before depositing')
  const min = await getSetting<number>('inr_deposit_min')
  const max = await getSetting<number>('inr_deposit_max')
  if (parsed.amountInr < min) fail(`Minimum deposit is ${inr(min)}`)
  if (parsed.amountInr > max) fail(`Maximum single deposit is ${inr(max)}`)

  const now = new Date().toISOString()
  const snap = await getDocs(collection(db, 'users', u.uid, 'inrDeposits'))
  const open = snap.docs
    .map((d) => d.data() as InrDepositDoc)
    .find((d) => d.status === 'pending' && !d.reference && d.expiresAt > now)
  if (open) return open

  const q = await inrQuoteClientLive()
  const rate = +q.rate.toFixed(4)
  const id = String(Math.floor(Date.now() / 1000))
  const dep: InrDepositDoc = {
    id,
    userId: u.uid,
    method: parsed.method,
    amountInr: +parsed.amountInr.toFixed(2),
    rate,
    usdtAmount: +(parsed.amountInr / rate).toFixed(8),
    bonusInr: 0,
    giftInr: 0,
    reference: null,
    payerName: null,
    status: 'pending',
    reason: null,
    reviewedBy: null,
    expiresAt: new Date(Date.now() + 2 * 3600e3).toISOString(),
    createdAt: now,
    updatedAt: now,
  }
  await setDoc(doc(db, 'users', u.uid, 'inrDeposits', id), dep)
  await audit(u.uid, 'inr_deposit.create', 'inr_deposit', id, {
    method: parsed.method,
    amountInr: parsed.amountInr,
    rate,
  })
  invalidateUserCache(u.uid, ['inrInfo'])
  return dep
}

export async function submitInrReference(data: { id: string | number; reference: string; payerName: string }) {
  const u = await requireActiveUser()
  const parsed = z
    .object({
      id: z.union([z.string(), z.number()]),
      reference: z.string().trim().toUpperCase(),
      payerName: z.string().trim().min(2).max(80),
    })
    .parse(data)

  if (!isValidUtr(parsed.reference)) {
    fail('Enter the 12-digit UPI UTR or the bank transfer reference number (12–22 characters)')
  }
  const id = String(parsed.id)
  const ref = doc(db, 'users', u.uid, 'inrDeposits', id)
  const snap = await getDoc(ref)
  const d = snap.exists() ? (snap.data() as InrDepositDoc) : null
  if (!d) fail('Deposit not found', 404)
  if (d.status !== 'pending') fail('This deposit is no longer pending')
  if (d.reference) fail('A reference was already submitted for this deposit')
  const now = new Date().toISOString()
  if (d.expiresAt < now) {
    await updateDoc(ref, { status: 'expired', updatedAt: now })
    fail('Payment window expired. Start a new deposit.')
  }

  const all = await getDocs(collection(db, 'users', u.uid, 'inrDeposits'))
  if (all.docs.some((x) => x.data().reference === parsed.reference)) fail('This reference number was already used')

  const refKey = safeDocId(`utr_${parsed.reference}`)
  const usedRef = doc(db, 'usedReferences', refKey)
  const usedSnap = await getDoc(usedRef).catch(() => null)
  if (usedSnap?.exists()) fail('This reference number was already used')
  await setDoc(usedRef, { uid: u.uid, kind: 'inr_deposit', createdAt: now }).catch(() => {})

  await updateDoc(ref, { reference: parsed.reference, payerName: parsed.payerName, updatedAt: now })
  await notify(
    u.uid,
    'deposit',
    'Rupee deposit submitted',
    `We are matching ${inr(d.amountInr)} (ref ${parsed.reference}) against our ${d.method === 'upi' ? 'UPI' : 'bank'} statement. Credit usually completes within a few hours during business hours.`,
  )
  await audit(u.uid, 'inr_deposit.reference', 'inr_deposit', id, { reference: parsed.reference })
  invalidateUserCache(u.uid, ['inrInfo', 'notifications'])
  return { ok: true }
}

export async function cancelInrDeposit(data: { id: string | number }) {
  const u = await requireActiveUser()
  const id = String(data.id)
  const ref = doc(db, 'users', u.uid, 'inrDeposits', id)
  const snap = await getDoc(ref)
  const d = snap.exists() ? (snap.data() as InrDepositDoc) : null
  if (d && d.status === 'pending' && !d.reference) {
    await updateDoc(ref, { status: 'expired', reason: 'Cancelled by user', updatedAt: new Date().toISOString() })
    invalidateUserCache(u.uid, ['inrInfo'])
  }
  return { ok: true }
}

export async function createInrWithdrawal(data: {
  method: 'upi' | 'bank'
  amountInr: number
  code: string
  upiId?: string
  holder?: string
  account?: string
  ifsc?: string
  bank?: string
}) {
  const u = await requireActiveUser()
  const parsed = z
    .object({
      method: INR_METHOD,
      amountInr: z.number().positive(),
      code: z.string().length(6),
      upiId: z.string().trim().optional(),
      holder: z.string().trim().max(80).optional(),
      account: z.string().trim().optional(),
      ifsc: z.string().trim().toUpperCase().optional(),
      bank: z.string().trim().max(80).optional(),
    })
    .parse(data)

  if (!(await getSetting<boolean>('inr_enabled'))) fail('Rupee withdrawals are currently disabled')
  if (!u.emailVerified) fail('Verify your email first')
  if (u.kycStatus !== 'approved') fail('KYC verification is required for withdrawals')

  let payout: InrWithdrawalDoc['payout']
  if (parsed.method === 'upi') {
    if (!parsed.upiId || !isValidUpi(parsed.upiId)) fail('Enter a valid UPI ID, e.g. name@bank')
    payout = { upiId: parsed.upiId }
  } else {
    if (!parsed.holder || parsed.holder.length < 2) fail('Enter the account holder name')
    if (!parsed.account || !isValidAccountNumber(parsed.account)) fail('Enter a valid account number (9–18 digits)')
    if (!parsed.ifsc || !isValidIfsc(parsed.ifsc)) fail('Enter a valid IFSC code')
    payout = { holder: parsed.holder, account: parsed.account, ifsc: parsed.ifsc, bank: parsed.bank }
  }

  const tokenOk =
    (await consumeToken(u.uid, 'withdrawal', parsed.code)) ||
    (await consumeToken(u.uid, 'withdraw_2fa', parsed.code))
  const ok = tokenOk || (u.twoFactorEnabled && verifyTotp(u.twoFactorSecret!, parsed.code))
  if (!ok) fail('Invalid or expired verification code')

  const min = normalizeMinInrWithdrawal(await getSetting<number>('inr_withdraw_min'))
  if (parsed.amountInr < min) {
    fail(min === 1000 ? 'Minimum withdrawal amount is ₹1,000.' : `Minimum withdrawal amount is ${inr(min)}.`)
  }
  const feePct = await getSetting<number>('inr_withdraw_fee_pct')
  const limit = await getSetting<number>('inr_withdraw_daily_limit')
  const reviewAbove = await getSetting<number>('withdraw_auto_review_above')

  const [snap, cryptoWdSnap] = await Promise.all([
    getDocs(collection(db, 'users', u.uid, 'inrWithdrawals')),
    getDocs(collection(db, 'users', u.uid, 'withdrawals')),
  ])
  const quota = compute24hWithdrawalQuota(
    cryptoWdSnap.docs.map((d) => d.data() as WithdrawalDoc),
    snap.docs.map((d) => d.data() as InrWithdrawalDoc),
  )
  if (quota.remaining <= 0) fail(DAILY_COUNT_LIMIT_ERROR)

  const since = new Date(Date.now() - 864e5).toISOString()
  const usedToday = snap.docs
    .map((d) => d.data() as InrWithdrawalDoc)
    .filter((w) => w.createdAt >= since && !['rejected', 'failed'].includes(w.status))
    .reduce((a, w) => a + w.amountInr, 0)
  if (usedToday + parsed.amountInr > limit) fail(`Daily rupee withdrawal limit of ${inr(limit)} exceeded`)

  const q = await inrQuoteClientLive()
  const rate = +q.rate.toFixed(4)
  const amountInr = +parsed.amountInr.toFixed(2)
  const feeInr = +((amountInr * feePct) / 100).toFixed(2)
  const receivableInr = +(amountInr - feeInr).toFixed(2)
  const usdtAmount = +(amountInr / rate).toFixed(8)
  if (receivableInr <= 0) fail('Amount does not cover fees')
  if (amountInr > u.balanceInr + 1e-9) {
    fail(
      `Insufficient INR balance: you have ${inr(u.balanceInr)} available. Convert USDT to INR on the Wallet page first.`,
    )
  }

  const flags: string[] = []
  if (usdtAmount >= reviewAbove) flags.push('large_amount')
  if (u.createdAt > new Date(Date.now() - 2 * 864e5).toISOString()) flags.push('new_account')
  if (!u.twoFactorEnabled) flags.push('no_2fa')

  const wid = newId('IWD')
  const now = new Date().toISOString()
  const w: InrWithdrawalDoc = {
    id: wid,
    userId: u.uid,
    method: parsed.method,
    amountInr,
    feeInr,
    receivableInr,
    rate,
    usdtAmount,
    payout,
    status: flags.length ? 'under_review' : 'pending',
    reference: null,
    riskFlags: flags,
    reason: null,
    reviewedBy: null,
    createdAt: now,
    updatedAt: now,
  }
  await setDoc(doc(db, 'users', u.uid, 'inrWithdrawals', wid), w)
  try {
    await postLedger({
      userId: u.uid,
      type: 'withdrawal',
      amount: -amountInr,
      currency: 'INR',
      network: parsed.method === 'upi' ? 'INR_UPI' : 'INR_BANK',
      fee: feeInr,
      status: 'pending',
      referenceType: 'inr_withdrawal',
      referenceId: wid,
      idempotencyKey: `inrwd_${wid}`,
      lockDelta: amountInr,
      note: `${inr(receivableInr)} payout via ${parsed.method.toUpperCase()}`,
    })
  } catch (e) {
    await deleteDoc(doc(db, 'users', u.uid, 'inrWithdrawals', wid)).catch(() => {})
    throw e
  }
  await notify(
    u.uid,
    'withdrawal',
    'Rupee withdrawal requested',
    `${inr(receivableInr)} to ${parsed.method === 'upi' ? payout.upiId : `account …${payout.account!.slice(-4)}`} is ${flags.length ? 'under review' : 'pending approval'}. ${inr(amountInr)} is reserved until it completes.`,
  )
  await audit(u.uid, 'inr_withdrawal.create', 'inr_withdrawal', wid, { amountInr, usdtAmount, flags })
  invalidateUserCache(u.uid)
  return w
}

export async function convertCurrency(data: { from: 'INR' | 'USDT'; amount: number }) {
  const u = await requireActiveUser()
  const parsed = z.object({ from: z.enum(['INR', 'USDT']), amount: z.number().positive().max(1e9) }).parse(data)
  if (!u.emailVerified) fail('Verify your email before converting')
  if (!(await getSetting<boolean>('inr_enabled'))) fail('Rupee services are currently disabled')

  const [feePct, minInr, minUsdt, q] = await Promise.all([
    getSetting<number>('convert_fee_pct'),
    getSetting<number>('convert_min_inr'),
    getSetting<number>('convert_min_usdt'),
    inrQuoteClientLive(),
  ])
  if (parsed.from === 'INR' && parsed.amount < minInr) fail(`Minimum conversion is ${inr(minInr)}`)
  if (parsed.from === 'USDT' && parsed.amount < minUsdt) fail(`Minimum conversion is ${minUsdt} USDT`)

  const quote = convertQuote(parsed.from, parsed.amount, +q.rate.toFixed(4), feePct)
  const available = getAvailableBalance(u, 'live', parsed.from)
  if (quote.amount > available + 1e-8) fail(`Insufficient ${parsed.from} balance`)
  if (quote.receive <= 0) fail('Amount does not cover the conversion fee')

  const now = new Date().toISOString()
  const key = newId('CV')
  const label = (c: Currency, n: number) => (c === 'INR' ? inr(n) : `${n.toFixed(c === 'USDT' ? 4 : 2)} USDT`)
  const curUsdt = getAvailableBalance(u, 'live', 'USDT')
  const curInr = getAvailableBalance(u, 'live', 'INR')
  const nextUsdt =
    quote.from === 'USDT'
      ? Math.max(0, +(curUsdt - quote.amount).toFixed(8))
      : Math.max(0, +(curUsdt + quote.receive).toFixed(8))
  const nextInr =
    quote.from === 'INR'
      ? Math.max(0, +(curInr - quote.amount).toFixed(8))
      : Math.max(0, +(curInr + quote.receive).toFixed(8))

  const txOut = makeBatchTxDoc({
    idempotencyKey: `${key}_out`,
    userId: u.uid,
    type: 'convert_out',
    amount: -quote.amount,
    currency: quote.from,
    fee: quote.fee,
    referenceType: 'conversion',
    balanceAfter: quote.from === 'INR' ? nextInr : nextUsdt,
    note: `${label(quote.from, quote.amount)} → ${label(quote.to, quote.receive)} @ ${quote.rate} INR/USDT (fee ${feePct}%)`,
    isDemo: false,
    now,
  })
  const txIn = makeBatchTxDoc({
    idempotencyKey: `${key}_in`,
    userId: u.uid,
    type: 'convert_in',
    amount: quote.receive,
    currency: quote.to,
    referenceType: 'conversion',
    balanceAfter: quote.to === 'INR' ? nextInr : nextUsdt,
    note: `From ${label(quote.from, quote.amount)} @ ${quote.rate} INR/USDT`,
    isDemo: false,
    now,
  })

  const batch = writeBatch(db)
  batch.update(doc(db, 'users', u.uid), { balance: nextUsdt, balanceInr: nextInr, updatedAt: now })
  batch.set(doc(db, 'users', u.uid, 'transactions', txOut.docId), txOut.row)
  batch.set(doc(db, 'users', u.uid, 'transactions', txIn.docId), txIn.row)
  await batch.commit()

  patchCachedUserDoc(u.uid, { balance: nextUsdt, balanceInr: nextInr, updatedAt: now })
  invalidateUserCache(u.uid, ['portfolio', 'tx:', 'history'])
  void (async () => {
    await notify(
      u.uid,
      'system',
      'Conversion completed',
      `${label(quote.from, quote.amount)} converted to ${label(quote.to, quote.receive)} at ${quote.rate} INR/USDT. Fee ${label(quote.from, quote.fee)} (${feePct}%).`,
    ).catch(() => {})
    await audit(u.uid, 'wallet.convert', 'user', u.uid, { ...quote, key }).catch(() => {})
  })()
  return quote
}

export async function getPortfolio() {
  const u = await requireActiveUser()
  return readThroughTab(
    u.uid,
    'portfolio',
    30_000,
    async () => {
      const [holdSnap, realAndDemoTxs, trdSnap, botSnap, rwSnap, refSnap, cols, nfts, settings] = await Promise.all([
        getDocs(query(collection(db, 'users', u.uid, 'holdings'), limit(50))),
        getSharedRecentTransactions(u.uid),
        getDocs(query(collection(db, 'users', u.uid, 'trades'), orderBy('createdAt', 'desc'), limit(100))),
        getDocs(query(collection(db, 'users', u.uid, 'bots'), limit(50))),
        getDocs(query(collection(db, 'users', u.uid, 'rewards'), limit(50))),
        getDocs(query(collection(db, 'referralEvents'), where('earnerUid', '==', u.uid), limit(50))).catch(() => null),
        listNftCollections(),
        listAllNfts(),
        getAllSettings(),
      ])

      const hs = holdSnap.docs.map((d) => d.data() as HoldingDoc).filter((h) => !h.isDemo && h.qty > 0)
      const tickers = fetchTickersNonBlocking(hs.map((h) => `${h.asset}USDT`))
      const positions = hs.map((h) => {
        const px = tickers.find((t) => t.symbol === `${h.asset}USDT`)?.price ?? h.avgCost
        return {
          asset: h.asset,
          qty: h.qty,
          avgCost: h.avgCost,
          price: px,
          value: h.qty * px,
          unrealized: (px - h.avgCost) * h.qty,
        }
      })

      const realTxs = sortDescByDate(realAndDemoTxs).filter((t) => !t.isDemo)
      const sums = (type: string, currency: Currency = 'USDT', status = 'completed') =>
        realTxs
          .filter((t) => t.type === type && t.currency === currency && t.status === status)
          .reduce((a, t) => a + Math.abs(t.amount), 0)

      const sinceDay = new Date(Date.now() - 864e5).toISOString()
      const realized = realTxs
        .filter((t) => ['bot_pnl', 'referral_commission', 'reward'].includes(t.type) && t.currency === 'USDT')
        .reduce((a, t) => a + t.amount, 0)
      const tradePnl = trdSnap.docs
        .map((d) => d.data() as TradeDoc)
        .filter((t) => !t.isDemo)
        .reduce((a, t) => a + t.realizedPnl, 0)
      const today = realTxs
        .filter(
          (t) =>
            ['bot_pnl', 'referral_commission', 'reward', 'trade_sell'].includes(t.type) &&
            t.currency === 'USDT' &&
            t.createdAt >= sinceDay,
        )
        .reduce((a, t) => a + t.amount, 0)

      const activeBots = botSnap.docs
        .map((d) => d.data() as BotDoc)
        .filter((b) => b.status === 'running' && !b.isDemo)
      const botCapital = activeBots.reduce((a, b) => a + b.capital + b.pnl, 0)

      const ownedNfts = nfts.filter((n) => n.ownerUid === u.uid)
      const nftValue = ownedNfts.reduce((a, n) => {
        const c = cols.find((x) => x.id === n.collectionId)
        return a + (n.price || c?.floor || 0)
      }, 0)

      const referralEarnings = refSnap
        ? refSnap.docs.reduce((a, d) => a + Number(d.data().amount ?? 0), 0)
        : 0
      const posValue = positions.reduce((a, p) => a + p.value, 0)
      const fallbackRate = Number(settings.inr_per_usdt ?? 86.5)
      const q = inrQuoteNonBlocking(fallbackRate)
      const verifiedDepUsdtEq = await verifiedDepositsUsdtEq(u.uid, realAndDemoTxs)

      return {
        available: u.balance,
        locked: u.locked,
        availableInr: u.balanceInr,
        lockedInr: u.lockedInr,
        demoBalance: u.demoBalance,
        invested: posValue + botCapital,
        total: u.balance + u.locked + posValue + botCapital + nftValue,
        positions,
        realized: realized + tradePnl,
        unrealized: positions.reduce((a, p) => a + p.unrealized, 0),
        today,
        totalDeposits: sums('deposit'),
        totalDepositsInr: sums('deposit', 'INR'),
        totalWithdrawals: sums('withdrawal'),
        totalWithdrawalsInr: sums('withdrawal', 'INR'),
        verifiedDepositsUsdtEq: verifiedDepUsdtEq,
        activeBots: activeBots.length,
        botCapital,
        referralEarnings,
        nftCount: ownedNfts.length,
        nftValue,
        recent: realTxs.slice(0, 8),
        rewards: sortDescByDate(rwSnap.docs.map((d) => d.data() as RewardDoc)),
        tier: u.tier,
        points: u.loyaltyPoints,
        tiers: TIERS,
        milestones: MILESTONES,
        convert: {
          rate: +q.rate.toFixed(4),
          live: q.live,
          feePct: Number(settings.convert_fee_pct),
          minInr: Number(settings.convert_min_inr),
          minUsdt: Number(settings.convert_min_usdt),
          enabled: Boolean(settings.inr_enabled),
        },
      }
    },
    { swr: true },
  )
}

export async function getLedgerHistory(data: { type?: string; demo?: boolean }) {
  const u = await requireActiveUser()
  const parsed = z.object({ type: z.string().optional(), demo: z.boolean().default(false) }).parse(data)
  return readThroughTab(
    u.uid,
    `history:${parsed.demo}:${parsed.type ?? ''}`,
    30_000,
    async () => {
      const all = await getSharedRecentTransactions(u.uid)
      return sortDescByDate(all)
        .filter((t) => t.isDemo === parsed.demo && (!parsed.type || t.type === parsed.type))
        .slice(0, 200)
    },
    { swr: true },
  )
}

export async function getPerformance(data: { period: '24H' | '7D' | '30D' | '90D' | 'ALL' }) {
  const u = await requireActiveUser()
  return readThroughTab(
    u.uid,
    `perf:${data.period}`,
    30_000,
    async () => {
      const span = { '24H': 1, '7D': 7, '30D': 30, '90D': 90, ALL: 3650 }[data.period]
      const since = new Date(Date.now() - span * 864e5).toISOString()
      const all = await getSharedRecentTransactions(u.uid)
      const txs = all
        .filter((t) => !t.isDemo && t.currency === 'USDT')
        .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))

      const prev = [...txs].reverse().find((t) => t.createdAt < since)
      const rows = txs.filter((t) => t.createdAt >= since)
      return [
        { t: new Date(since).getTime(), v: prev?.balanceAfter ?? 0 },
        ...rows.map((r) => ({ t: new Date(r.createdAt).getTime(), v: r.balanceAfter })),
        { t: Date.now(), v: u.balance },
      ]
    },
    { swr: true },
  )
}

// ---------- NFTs ----------
async function listNftCollections(): Promise<NftCollectionDoc[]> {
  return readCachedNftCollections(async () => {
    const map = new Map<number, NftCollectionDoc>(DEFAULT_NFT_COLLECTIONS.map((c) => [c.id, { ...c }]))
    try {
      const snap = await getDocs(collection(db, 'nftCollections'))
      snap.forEach((d) => {
        const val = d.data() as NftCollectionDoc
        if (val.id) map.set(val.id, val)
      })
    } catch {}
    return [...map.values()].sort((a, b) => a.id - b.id)
  })
}

async function listAllNfts(): Promise<NftDoc[]> {
  return readCachedNfts(async () => {
    const map = new Map<number, NftDoc>(DEFAULT_NFTS.map((n) => [n.id, { ...n }]))
    try {
      const snap = await getDocs(collection(db, 'nfts'))
      snap.forEach((d) => {
        const val = d.data() as NftDoc
        if (val.id != null) map.set(Number(val.id), { ...val, id: Number(val.id) })
      })
    } catch {}
    return [...map.values()]
  })
}

export async function getMarketplace(data: { collection?: string; rarity?: string }) {
  const [cols, allNfts, txSnap, feePct] = await Promise.all([
    listNftCollections(),
    listAllNfts(),
    getDocs(query(collection(db, 'nftTransactions'), orderBy('createdAt', 'desc'), limit(30))).catch(() => null),
    getSetting<number>('nft_fee_pct'),
  ])

  const items = allNfts
    .map((n) => ({
      n,
      c: cols.find((c) => c.id === n.collectionId)!,
      owner: n.ownerName ?? null,
    }))
    .filter(
      (r) =>
        r.c &&
        r.n.listed &&
        (!data.collection || r.c.slug === data.collection) &&
        (!data.rarity || r.n.rarity === data.rarity),
    )
    .sort((a, b) => b.n.price - a.n.price)
    .slice(0, 60)

  const recentTxs = txSnap ? sortDescByDate(txSnap.docs.map((d) => d.data() as NftTxDoc)).slice(0, 10) : []
  const recent = recentTxs
    .map((t) => ({ t, n: allNfts.find((x) => x.id === t.nftId) }))
    .filter((x): x is { t: NftTxDoc; n: NftDoc } => Boolean(x.n))

  return { collections: cols, items, recent, feePct }
}

export async function getNft(data: { id: number }) {
  const [cols, allNfts, txSnap, feePct] = await Promise.all([
    listNftCollections(),
    listAllNfts(),
    getDocs(collection(db, 'nftTransactions')).catch(() => null),
    getSetting<number>('nft_fee_pct'),
  ])
  const n = allNfts.find((x) => x.id === Number(data.id))
  if (!n) return null
  const c = cols.find((x) => x.id === n.collectionId)!
  const history = txSnap
    ? sortDescByDate(txSnap.docs.map((d) => d.data() as NftTxDoc).filter((t) => t.nftId === n.id))
    : []
  return { n, c, owner: n.ownerName ?? null, history, feePct }
}

export async function buyNft(data: { id: number }) {
  const u = await requireActiveUser()
  if (!u.emailVerified) fail('Verify your email to purchase NFTs')
  const nftId = Number(data.id)
  const nftRef = doc(db, 'nfts', String(nftId))
  const snap = await getDoc(nftRef)
  const n = snap.exists() ? (snap.data() as NftDoc) : DEFAULT_NFTS.find((x) => x.id === nftId)
  if (!n || !n.listed) fail('This NFT is not for sale')
  if (n.ownerUid === u.uid) fail('You already own this NFT')

  const feePct = await getSetting<number>('nft_fee_pct')
  const fee = +((n.price * feePct) / 100).toFixed(8)
  const txHash = '0x' + randomHex(32)

  await postLedger({
    userId: u.uid,
    type: 'nft_buy',
    amount: -n.price,
    fee,
    txHash,
    referenceType: 'nft',
    referenceId: n.id,
    idempotencyKey: `nftbuy_${n.id}_${u.uid}_${Date.now()}`,
    note: `Purchase ${n.name}`,
  })

  const now = new Date().toISOString()
  const updatedNft: NftDoc = {
    ...n,
    ownerId: u.uid,
    ownerUid: u.uid,
    ownerName: u.name,
    listed: false,
  }
  await setDoc(nftRef, updatedNft)

  const ntxId = newId('NFTX')
  const ntx: NftTxDoc = {
    id: ntxId,
    nftId: n.id,
    sellerId: n.ownerUid ?? null,
    buyerId: u.uid,
    price: n.price,
    fee,
    txHash,
    status: 'confirmed',
    createdAt: now,
  }
  await setDoc(doc(db, 'nftTransactions', ntxId), ntx)
  await notify(u.uid, 'nft', 'NFT purchased', `${n.name} is now in your collection. Tx ${txHash.slice(0, 12)}…`)
  await audit(u.uid, 'nft.buy', 'nft', n.id, { price: n.price })
  invalidateNftCache()
  invalidateUserCache(u.uid)
  return ntx
}

export async function listNft(data: { id: number; price: number | null }) {
  const u = await requireActiveUser()
  const parsed = z.object({ id: z.number().int(), price: z.number().positive().max(1e7).nullable() }).parse(data)
  const nftRef = doc(db, 'nfts', String(parsed.id))
  const snap = await getDoc(nftRef)
  const n = snap.exists() ? (snap.data() as NftDoc) : null
  if (!n || n.ownerUid !== u.uid) fail('Not your NFT')
  await updateDoc(nftRef, parsed.price ? { listed: true, price: parsed.price } : { listed: false })
  invalidateNftCache()
  invalidateUserCache(u.uid, ['myNfts', 'portfolio'])
  return { ok: true }
}

export async function getMyNfts() {
  const u = await requireActiveUser()
  return readThroughTab(
    u.uid,
    'myNfts',
    60_000,
    async () => {
      const [cols, allNfts, txSnap] = await Promise.all([
        listNftCollections(),
        listAllNfts(),
        getDocs(query(collection(db, 'nftTransactions'), orderBy('createdAt', 'desc'), limit(100))).catch(() => null),
      ])
      const items = allNfts
        .filter((n) => n.ownerUid === u.uid)
        .sort((a, b) => b.id - a.id)
        .map((n) => ({ n, c: cols.find((c) => c.id === n.collectionId)! }))
      const history = txSnap
        ? sortDescByDate(
            txSnap.docs
              .map((d) => d.data() as NftTxDoc)
              .filter((t) => t.buyerId === u.uid || t.sellerId === u.uid),
          ).map((t) => ({ t, n: allNfts.find((x) => x.id === t.nftId)! }))
        : []
      return { items, history: history.filter((x) => x.n) }
    },
    { swr: true },
  )
}

// ---------- Social: Referrals & Rewards ----------
export async function getReferralCenter() {
  const u = await requireActiveUser()
  return readThroughTab(
    u.uid,
    'referral',
    60_000,
    async () => {
      const [invSnap, evSnap, settings] = await Promise.all([
        getDocs(query(collection(db, 'referralSignups'), where('referredBy', '==', u.uid), limit(100))).catch(() => null),
        getDocs(query(collection(db, 'referralEvents'), where('earnerUid', '==', u.uid), limit(100))).catch(() => null),
        getAllSettings(),
      ])

      const thirtyDaysAgo = new Date(Date.now() - 30 * 864e5).toISOString()
      const invited = invSnap
        ? invSnap.docs.map((d) => {
            const r = d.data() as {
              uid: string
              name: string
              createdAt: string
              kyc: string
              isDemo: boolean
              lastLoginAt?: string
            }
            return {
              id: r.uid,
              name: r.name,
              createdAt: r.createdAt,
              kyc: r.kyc ?? 'none',
              isDemo: Boolean(r.isDemo),
              active: (r.lastLoginAt ?? r.createdAt) > thirtyDaysAgo,
            }
          })
        : []

      const events = evSnap
        ? sortDescByDate(
            evSnap.docs.map(
              (d) =>
                d.data() as {
                  id: string
                  sourceName: string
                  level: number
                  sourceType: string
                  sourceAmount: number
                  rate: number
                  amount: number
                  createdAt: string
                },
            ),
          )
        : []

      const history = events.map((c) => ({ c, name: c.sourceName || 'Referred user' }))
      const total = events.reduce((a, c) => a + c.amount, 0)

      return {
        code: u.referralCode,
        invited,
        history,
        leaderboard: total > 0 ? [{ name: u.name, isDemo: false, total, n: events.length }] : [],
        total,
        l1: Number(settings.referral_l1_pct),
        l2: Number(settings.referral_l2_pct),
        feeShare: Number(settings.referral_trade_fee_share_pct),
      }
    },
    { swr: true },
  )
}

export async function getRewardsCenter() {
  const u = await requireActiveUser()
  return readThroughTab(
    u.uid,
    'rewards',
    60_000,
    async () => {
      const [txs, rwSnap, campaignsList, offer] = await Promise.all([
        getSharedRecentTransactions(u.uid),
        getDocs(query(collection(db, 'users', u.uid, 'rewards'), limit(50))),
        readCachedCampaigns(async () => {
          const campSnap = await getDocs(collection(db, 'campaigns')).catch(() => null)
          const campMap = new Map<string, CampaignDoc>(DEFAULT_CAMPAIGNS.map((c) => [String(c.id), { ...c }]))
          campSnap?.forEach((d) => {
            const c = d.data() as CampaignDoc
            campMap.set(d.id, { ...c, id: c.id ?? d.id })
          })
          return [...campMap.values()]
        }),
        inrOfferTerms(),
      ])

      const dep = await verifiedDepositsUsdtEq(u.uid, txs)
      const vol = txs
        .filter((t) => !t.isDemo && t.status === 'completed' && (t.type === 'trade_buy' || t.type === 'trade_sell'))
        .reduce((a, t) => a + Math.abs(t.amount), 0)

      const rewards = sortDescByDate(rwSnap.docs.map((d) => d.data() as RewardDoc))
      const campaigns = campaignsList.filter((c) => c.active)

      return {
        tier: u.tier,
        points: u.loyaltyPoints,
        deposits: dep,
        volume: vol,
        tiers: TIERS,
        milestones: MILESTONES,
        rewards,
        campaigns,
        inrOffer: offer,
        inrOfferClaimed: rewards.some((r) => r.programKey === 'inr_welcome_gift'),
      }
    },
    { swr: true },
  )
}

// ---------- Admin ----------
async function listAllUsers(): Promise<UserDoc[]> {
  const snap = await getDocs(collection(db, 'users'))
  return snap.docs.map((d) => ({ ...(d.data() as UserDoc), id: d.id, uid: d.id }))
}

export async function getAdminOverview() {
  const me = await requireAdminUser()
  return readThroughTab(
    me.uid,
    'admin:overview',
    30_000,
    async () => {
      const allUsers = await listAllUsers()
      const activeCutoff = new Date(Date.now() - 7 * 864e5).toISOString()
      const thirtyDaysAgo = new Date(Date.now() - 30 * 864e5).toISOString()

      let depositsUsdt = 0
      let withdrawalsUsdt = 0
      let depositsInr = 0
      let withdrawalsInr = 0
      let tradingVolume = 0
      let tradeFees = 0
      let wFees = 0
      let inrWFees = 0
      let cvUsdt = 0
      let cvInr = 0
      let pendingDeposits = 0
      let pendingWithdrawals = 0
      const dailyMap = new Map<string, { dep: number; wd: number }>()
      const dailyInrMap = new Map<string, { dep: number; wd: number }>()

      await Promise.all(
        allUsers.map(async (u) => {
          const [txs, deps, wds, inrDeps, inrWds, trds] = await Promise.all([
            getDocs(query(collection(db, 'users', u.uid, 'transactions'), limit(300))),
            getDocs(query(collection(db, 'users', u.uid, 'deposits'), limit(100))),
            getDocs(query(collection(db, 'users', u.uid, 'withdrawals'), limit(100))),
            getDocs(query(collection(db, 'users', u.uid, 'inrDeposits'), limit(100))),
            getDocs(query(collection(db, 'users', u.uid, 'inrWithdrawals'), limit(100))),
            getDocs(query(collection(db, 'users', u.uid, 'trades'), limit(200))),
          ])

          txs.forEach((d) => {
            const t = d.data() as TransactionDoc
            if (t.isDemo) return
            if (t.currency === 'USDT') {
              if (t.type === 'deposit' && t.status === 'completed') depositsUsdt += t.amount
              if (t.type === 'withdrawal') withdrawalsUsdt += -t.amount
              if (t.type === 'convert_out') cvUsdt += t.fee
              if (t.createdAt >= thirtyDaysAgo && (t.type === 'deposit' || t.type === 'withdrawal')) {
                const day = t.createdAt.slice(0, 10)
                const cur = dailyMap.get(day) ?? { dep: 0, wd: 0 }
                if (t.type === 'deposit') cur.dep += t.amount
                else cur.wd += -t.amount
                dailyMap.set(day, cur)
              }
            } else if (t.currency === 'INR') {
              if (t.type === 'deposit' && t.status === 'completed') depositsInr += t.amount
              if (t.type === 'withdrawal') withdrawalsInr += -t.amount
              if (t.type === 'convert_out') cvInr += t.fee
              if (t.createdAt >= thirtyDaysAgo && (t.type === 'deposit' || t.type === 'withdrawal')) {
                const day = t.createdAt.slice(0, 10)
                const cur = dailyInrMap.get(day) ?? { dep: 0, wd: 0 }
                if (t.type === 'deposit') cur.dep += t.amount
                else cur.wd += -t.amount
                dailyInrMap.set(day, cur)
              }
            }
          })

          deps.forEach((d) => {
            if (d.data().status === 'pending') pendingDeposits++
          })
          inrDeps.forEach((d) => {
            const x = d.data() as InrDepositDoc
            if (x.status === 'pending' && x.reference) pendingDeposits++
          })
          wds.forEach((d) => {
            const w = d.data() as WithdrawalDoc
            if (['pending', 'under_review', 'approved'].includes(w.status)) pendingWithdrawals++
            if (w.status === 'completed') wFees += w.commission + w.networkFee
          })
          inrWds.forEach((d) => {
            const w = d.data() as InrWithdrawalDoc
            if (['pending', 'under_review', 'approved'].includes(w.status)) pendingWithdrawals++
            if (w.status === 'completed') inrWFees += w.feeInr
          })
          trds.forEach((d) => {
            const t = d.data() as TradeDoc
            if (!t.isDemo) {
              tradingVolume += t.price * t.qty
              tradeFees += t.fee
            }
          })
        }),
      )

      const [nftTxSnap, refSnap] = await Promise.all([
        getDocs(query(collection(db, 'nftTransactions'), limit(200))).catch(() => null),
        getDocs(query(collection(db, 'referralEvents'), limit(200))).catch(() => null),
      ])

      let nftSales = 0
      let nftFees = 0
      nftTxSnap?.forEach((d) => {
        const t = d.data() as NftTxDoc
        nftSales += t.price
        nftFees += t.fee
      })
      let referralPaid = 0
      refSnap?.forEach((d) => {
        referralPaid += Number(d.data().amount ?? 0)
      })

      return {
        users: {
          total: allUsers.length,
          verified: allUsers.filter((u) => u.kycStatus === 'approved').length,
          active: allUsers.filter((u) => (u.lastLoginAt ?? '') > activeCutoff).length,
          demo: allUsers.filter((u) => u.isDemo).length,
        },
        deposits: depositsUsdt,
        withdrawals: withdrawalsUsdt,
        depositsInr,
        withdrawalsInr,
        tradingVolume,
        revenue: tradeFees + nftFees + wFees + cvUsdt,
        revenueInr: inrWFees + cvInr,
        convertFees: { usdt: cvUsdt, inr: cvInr },
        nftSales,
        referralPaid,
        pendingDeposits,
        pendingWithdrawals,
        pendingKyc: allUsers.filter((u) => u.kycStatus === 'pending').length,
        daily: [...dailyMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([d, v]) => ({ d, ...v })),
        dailyInr: [...dailyInrMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([d, v]) => ({ d, ...v })),
      }
    },
    { swr: true },
  )
}

export async function adminList(data: { kind: string; q?: string }) {
  const me = await requireAdminUser()
  return readThroughTab(
    me.uid,
    `admin:list:${data.kind}:${data.q ?? ''}`,
    20_000,
    async () => {
      const allUsers = sortDescByDate(await listAllUsers())
      const safe = (u: UserDoc) => {
        const { twoFactorSecret: _s, ...rest } = u
        return rest
      }

      switch (data.kind) {
        case 'users': {
          const q = data.q?.trim().toLowerCase()
          return allUsers
            .filter((u) => !q || u.email.toLowerCase().includes(q) || u.name.toLowerCase().includes(q))
            .slice(0, 200)
            .map(safe)
        }
        case 'kyc':
          return allUsers.filter((u) => u.kycStatus === 'pending').map(safe)
        case 'deposits': {
          const rows = (
            await Promise.all(
              allUsers.map(async (u) => {
                const snap = await getDocs(query(collection(db, 'users', u.uid, 'deposits'), limit(50)))
                return snap.docs.map((d) => ({ d: d.data() as DepositDoc, email: u.email }))
              }),
            )
          ).flat()
          return rows.sort((a, b) => (a.d.createdAt < b.d.createdAt ? 1 : -1)).slice(0, 200)
        }
        case 'withdrawals': {
          const rows = (
            await Promise.all(
              allUsers.map(async (u) => {
                const snap = await getDocs(query(collection(db, 'users', u.uid, 'withdrawals'), limit(50)))
                return snap.docs.map((d) => ({ w: d.data() as WithdrawalDoc, email: u.email, kyc: u.kycStatus }))
              }),
            )
          ).flat()
          return rows.sort((a, b) => (a.w.createdAt < b.w.createdAt ? 1 : -1)).slice(0, 200)
        }
        case 'inr_deposits': {
          const rows = (
            await Promise.all(
              allUsers.map(async (u) => {
                const snap = await getDocs(query(collection(db, 'users', u.uid, 'inrDeposits'), limit(50)))
                return snap.docs.map((d) => ({ d: d.data() as InrDepositDoc, email: u.email, name: u.name }))
              }),
            )
          ).flat()
          return rows.sort((a, b) => (a.d.createdAt < b.d.createdAt ? 1 : -1)).slice(0, 200)
        }
        case 'inr_withdrawals': {
          const rows = (
            await Promise.all(
              allUsers.map(async (u) => {
                const snap = await getDocs(query(collection(db, 'users', u.uid, 'inrWithdrawals'), limit(50)))
                return snap.docs.map((d) => ({ w: d.data() as InrWithdrawalDoc, email: u.email, kyc: u.kycStatus }))
              }),
            )
          ).flat()
          return rows.sort((a, b) => (a.w.createdAt < b.w.createdAt ? 1 : -1)).slice(0, 200)
        }
        case 'audit': {
          const rows = (
            await Promise.all(
              allUsers.map(async (u) => {
                const snap = await getDocs(
                  query(collection(db, 'users', u.uid, 'auditLogs'), orderBy('createdAt', 'desc'), limit(50)),
                )
                return snap.docs.map((d) => d.data() as { id: string; createdAt: string })
              }),
            )
          ).flat()
          return sortDescByDate(rows).slice(0, 300)
        }
        case 'pairs':
          return listPairs(true)
        case 'campaigns': {
          const map = new Map<string, CampaignDoc>(DEFAULT_CAMPAIGNS.map((c) => [String(c.id), { ...c }]))
          const snap = await getDocs(collection(db, 'campaigns')).catch(() => null)
          snap?.forEach((d) => map.set(d.id, d.data() as CampaignDoc))
          return sortDescByDate([...map.values()])
        }
        case 'bots': {
          const rows = (
            await Promise.all(
              allUsers.map(async (u) => {
                const snap = await getDocs(query(collection(db, 'users', u.uid, 'bots'), limit(50)))
                return snap.docs.map((d) => ({ b: d.data() as BotDoc, email: u.email }))
              }),
            )
          ).flat()
          return rows.sort((a, b) => (a.b.createdAt < b.b.createdAt ? 1 : -1)).slice(0, 200)
        }
        case 'nfts': {
          const [cols, allNfts] = await Promise.all([listNftCollections(), listAllNfts()])
          return [...allNfts]
            .sort((a, b) => b.id - a.id)
            .map((n) => ({ n, c: cols.find((x) => x.id === n.collectionId)?.name ?? '' }))
        }
        case 'settings':
          return getAllSettings()
        default:
          return []
      }
    },
    { swr: true },
  )
}

async function findSubdocById<T>(
  subcol: string,
  id: string,
  userId?: string,
): Promise<{ uid: string; data: T } | null> {
  if (userId) {
    const direct = await getDoc(doc(db, 'users', userId, subcol, id))
    if (direct.exists()) return { uid: userId, data: direct.data() as T }
  }
  const users = await listAllUsers()
  const snaps = await Promise.all(
    users.map(async (u) => ({
      uid: u.uid,
      snap: await getDoc(doc(db, 'users', u.uid, subcol, id)),
    })),
  )
  const hit = snaps.find((x) => x.snap.exists())
  return hit ? { uid: hit.uid, data: hit.snap.data() as T } : null
}

function makeBatchNotification(userId: string, kind: string, title: string, body: string, now: string) {
  const id = newId('NTF')
  return {
    id,
    row: {
      id,
      userId,
      kind: kind.slice(0, 32),
      title: title.slice(0, 200),
      body: body.slice(0, 1000),
      read: false,
      emailQueued: false,
      createdAt: now,
    },
  }
}

export async function adminAction(data: {
  action: string
  id?: number | string
  userId?: string
  payload?: Record<string, unknown>
}) {
  const me = await requireAdminUser()
  const idStr = data.id != null ? String(data.id) : ''
  const p = (data.payload ?? {}) as Record<string, any>
  const now = new Date().toISOString()

  switch (data.action) {
    case 'deposit.confirm': {
      const found = await findSubdocById<DepositDoc>('deposits', idStr, data.userId)
      if (!found) fail('Not found', 404)
      const d = found.data
      if (d.status !== 'confirmed') {
        await postLedger({
          userId: d.userId,
          type: 'deposit',
          amount: d.credited,
          network: d.network,
          fee: d.fee,
          txHash: d.txHash,
          referenceType: 'deposit',
          referenceId: d.id,
          idempotencyKey: `dep_${d.id}`,
        })
        await updateDoc(doc(db, 'users', d.userId, 'deposits', d.id), {
          status: 'confirmed',
          confirmations: d.requiredConfirmations,
          updatedAt: now,
        })
        void Promise.all([
          notify(
            d.userId,
            'deposit',
            'Deposit confirmed',
            `${d.credited} USDT (${d.network}) has been credited to your wallet.`,
          ),
          payReferralCommissions(d.userId, 'deposit', d.credited, d.id),
          evaluateRewards(d.userId),
        ]).catch(() => {})
      }
      break
    }
    case 'deposit.reject': {
      const found = await findSubdocById<DepositDoc>('deposits', idStr, data.userId)
      if (!found) fail('Not found', 404)
      const reason = String(p.reason ?? 'Rejected by compliance')
      const batch = writeBatch(db)
      batch.update(doc(db, 'users', found.uid, 'deposits', idStr), {
        status: 'rejected',
        reason,
        updatedAt: now,
      })
      const ntf = makeBatchNotification(found.uid, 'deposit', 'Deposit rejected', reason, now)
      batch.set(doc(db, 'users', found.uid, 'notifications', ntf.id), ntf.row)
      await batch.commit()
      break
    }
    case 'inr_deposit.confirm': {
      const found = await findSubdocById<InrDepositDoc>('inrDeposits', idStr, data.userId)
      if (!found) fail('Not found', 404)
      const d = found.data
      if (d.status !== 'confirmed') {
        if (d.status !== 'pending') fail(`Deposit is ${d.status}`)
        if (!d.reference) fail('User has not submitted a UTR / reference yet')
        const uRef = doc(db, 'users', d.userId)
        const depTxId = `tx_${safeDocId(`inrdep_${d.id}`)}`
        const [uSnap, priorInrSnap, priorCryptoSnap, existingDepTxSnap, offer] = await Promise.all([
          getDoc(uRef),
          getDocs(query(collection(db, 'users', d.userId, 'inrDeposits'), where('status', '==', 'confirmed'), limit(20))),
          getDocs(query(collection(db, 'users', d.userId, 'deposits'), where('status', '==', 'confirmed'), limit(20))),
          getDoc(doc(db, 'users', d.userId, 'transactions', depTxId)),
          inrOfferTerms(),
        ])
        if (!uSnap.exists()) fail('User not found', 404)
        const userDoc = uSnap.data() as UserDoc
        const confirmedInrCount = priorInrSnap.docs.filter((x) => x.id !== d.id).length
        const confirmedCount = confirmedInrCount + priorCryptoSnap.docs.length
        const network = d.method === 'upi' ? 'INR_UPI' : 'INR_BANK'

        let balInr = Number(userDoc.balanceInr ?? 0)
        const batch = writeBatch(db)
        let bonusInr = 0
        let giftInr = 0

        if (!existingDepTxSnap.exists()) {
          balInr = +(balInr + d.amountInr).toFixed(8)
          const mainTx = makeBatchTxDoc({
            idempotencyKey: `inrdep_${d.id}`,
            userId: d.userId,
            type: 'deposit',
            amount: d.amountInr,
            currency: 'INR',
            network,
            txHash: d.reference ?? null,
            referenceType: 'inr_deposit',
            referenceId: d.id,
            balanceAfter: balInr,
            note: `${inr(d.amountInr)} via ${d.method.toUpperCase()}`,
            now,
          })
          batch.set(doc(db, 'users', d.userId, 'transactions', mainTx.docId), mainTx.row)

          if (confirmedCount === 0) {
            bonusInr = Math.min(offer.max, +((d.amountInr * offer.pct) / 100).toFixed(2))
            giftInr = offer.gift
            if (bonusInr > 0) {
              balInr = +(balInr + bonusInr).toFixed(8)
              const bonusTx = makeBatchTxDoc({
                idempotencyKey: `inrbonus_${d.id}`,
                userId: d.userId,
                type: 'reward',
                amount: bonusInr,
                currency: 'INR',
                network,
                referenceType: 'inr_deposit',
                referenceId: d.id,
                balanceAfter: balInr,
                note: `First deposit bonus ${offer.pct}% (${inr(bonusInr)})`,
                now,
              })
              batch.set(doc(db, 'users', d.userId, 'transactions', bonusTx.docId), bonusTx.row)
              batch.set(doc(db, 'users', d.userId, 'rewards', 'inr_first_deposit_bonus'), {
                id: 'inr_first_deposit_bonus',
                userId: d.userId,
                programKey: 'inr_first_deposit_bonus',
                title: `First rupee deposit bonus (${offer.pct}%) · ${inr(bonusInr)}`.slice(0, 160),
                amount: bonusInr,
                points: 0,
                status: 'granted',
                conditions: offer.text.slice(0, 1000),
                expiresAt: null,
                createdAt: now,
              })
            }
            if (giftInr > 0) {
              balInr = +(balInr + giftInr).toFixed(8)
              const giftTx = makeBatchTxDoc({
                idempotencyKey: `inrgift_${d.id}`,
                userId: d.userId,
                type: 'reward',
                amount: giftInr,
                currency: 'INR',
                network,
                referenceType: 'inr_deposit',
                referenceId: d.id,
                balanceAfter: balInr,
                note: `Welcome gift ${inr(giftInr)}`,
                now,
              })
              batch.set(doc(db, 'users', d.userId, 'transactions', giftTx.docId), giftTx.row)
              batch.set(doc(db, 'users', d.userId, 'rewards', 'inr_welcome_gift'), {
                id: 'inr_welcome_gift',
                userId: d.userId,
                programKey: 'inr_welcome_gift',
                title: `Welcome gift · ${inr(giftInr)}`.slice(0, 160),
                amount: giftInr,
                points: 0,
                status: 'granted',
                conditions: offer.text.slice(0, 1000),
                expiresAt: null,
                createdAt: now,
              })
            }
          } else if (confirmedCount === 1) {
            bonusInr = Math.min(offer.secondMax, +((d.amountInr * offer.secondPct) / 100).toFixed(2))
            giftInr = offer.secondGift
            if (bonusInr > 0) {
              balInr = +(balInr + bonusInr).toFixed(8)
              const bonusTx = makeBatchTxDoc({
                idempotencyKey: `inrbonus_${d.id}`,
                userId: d.userId,
                type: 'reward',
                amount: bonusInr,
                currency: 'INR',
                network,
                referenceType: 'inr_deposit',
                referenceId: d.id,
                balanceAfter: balInr,
                note: `2nd Deposit Boost ${offer.secondPct}% (${inr(bonusInr)})`,
                now,
              })
              batch.set(doc(db, 'users', d.userId, 'transactions', bonusTx.docId), bonusTx.row)
            }
            if (giftInr > 0) {
              balInr = +(balInr + giftInr).toFixed(8)
              const giftTx = makeBatchTxDoc({
                idempotencyKey: `inrgift_${d.id}`,
                userId: d.userId,
                type: 'reward',
                amount: giftInr,
                currency: 'INR',
                network,
                referenceType: 'inr_deposit',
                referenceId: d.id,
                balanceAfter: balInr,
                note: `2nd Deposit Boost gift ${inr(giftInr)}`,
                now,
              })
              batch.set(doc(db, 'users', d.userId, 'transactions', giftTx.docId), giftTx.row)
            }
            batch.set(doc(db, 'users', d.userId, 'rewards', 'inr_second_deposit_boost'), {
              id: 'inr_second_deposit_boost',
              userId: d.userId,
              programKey: 'inr_second_deposit_boost',
              title: `Second deposit boost (${offer.secondPct}% + ${offer.profitBoostPct}% profit boost)`.slice(0, 160),
              amount: +(bonusInr + giftInr).toFixed(2),
              points: 0,
              status: 'granted',
              conditions: offer.secondText.slice(0, 1000),
              expiresAt: null,
              createdAt: now,
            })
          }
          batch.update(uRef, { balanceInr: balInr, updatedAt: now })
        }

        batch.update(doc(db, 'users', d.userId, 'inrDeposits', d.id), {
          status: 'confirmed',
          bonusInr,
          giftInr,
          reviewedBy: me.uid,
          updatedAt: now,
        })
        const offerSummary =
          confirmedCount === 1
            ? bonusInr || giftInr || offer.profitBoostPct
              ? ` 2nd Deposit Boost applied: ${bonusInr ? `${inr(bonusInr)} boost bonus` : ''}${bonusInr && giftInr ? ' + ' : ''}${giftInr ? `${inr(giftInr)} loyalty gift` : ''}${offer.profitBoostPct > 0 ? ` + ${offer.profitBoostPct}% strategy profit boost` : ''}.`
              : ''
            : bonusInr || giftInr
              ? ` Welcome offer applied: ${bonusInr ? `${inr(bonusInr)} first-deposit bonus` : ''}${bonusInr && giftInr ? ' + ' : ''}${giftInr ? `${inr(giftInr)} gift` : ''}.`
              : ''
        const ntf = makeBatchNotification(
          d.userId,
          'deposit',
          'Rupee deposit confirmed',
          `${inr(d.amountInr)} received via ${d.method.toUpperCase()} and credited to your INR balance.${offerSummary}`,
          now,
        )
        batch.set(doc(db, 'users', d.userId, 'notifications', ntf.id), ntf.row)
        await batch.commit()

        void Promise.all([
          payReferralCommissions(d.userId, 'deposit', d.amountInr, `inr_${d.id}`, 'INR'),
          evaluateRewards(d.userId),
        ]).catch(() => {})
      }
      break
    }
    case 'inr_deposit.reject': {
      const found = await findSubdocById<InrDepositDoc>('inrDeposits', idStr, data.userId)
      if (!found || found.data.status !== 'pending') fail('Deposit is not pending')
      const d = found.data
      const reason = String(p.reason ?? 'Payment not found on statement')
      const batch = writeBatch(db)
      batch.update(doc(db, 'users', d.userId, 'inrDeposits', d.id), {
        status: 'rejected',
        reason,
        reviewedBy: me.uid,
        updatedAt: now,
      })
      const ntf = makeBatchNotification(
        d.userId,
        'deposit',
        'Rupee deposit rejected',
        `${inr(d.amountInr)} (ref ${d.reference ?? 'none'}) could not be matched: ${reason}. If you did pay, contact support with your payment screenshot.`,
        now,
      )
      batch.set(doc(db, 'users', d.userId, 'notifications', ntf.id), ntf.row)
      await batch.commit()
      break
    }
    case 'inr_withdrawal.advance': {
      const found = await findSubdocById<InrWithdrawalDoc>('inrWithdrawals', idStr, data.userId)
      if (!found) fail('Not found')
      const w = found.data
      const flow: Record<string, string> = {
        pending: 'approved',
        under_review: 'approved',
        approved: 'processing',
        processing: 'completed',
      }
      const next = flow[w.status]
      if (!next) fail('No further transition')
      let reference = w.reference
      if (next === 'completed') {
        reference = z.string().trim().min(6, 'Enter the payout UTR / reference from your bank or UPI app').parse(p.reference)
      }
      const batch = writeBatch(db)
      batch.update(doc(db, 'users', w.userId, 'inrWithdrawals', w.id), {
        status: next,
        reference,
        reviewedBy: me.uid,
        updatedAt: now,
      })
      if (next === 'completed') {
        const uRef = doc(db, 'users', w.userId)
        const tRef = doc(db, 'users', w.userId, 'transactions', `tx_${safeDocId(`inrwd_${w.id}`)}`)
        const [uSnap, tSnap] = await Promise.all([getDoc(uRef), getDoc(tRef)])
        if (uSnap.exists()) {
          const locked = Number((uSnap.data() as UserDoc).lockedInr ?? 0)
          batch.update(uRef, { lockedInr: Math.max(0, +(locked - w.amountInr).toFixed(8)), updatedAt: now })
        }
        if (tSnap.exists()) {
          batch.update(tRef, { status: 'completed', txHash: reference, updatedAt: now })
        }
      }
      const ntf = makeBatchNotification(
        w.userId,
        'withdrawal',
        `Rupee withdrawal ${next.replace('_', ' ')}`,
        next === 'completed'
          ? `${inr(w.receivableInr)} sent via ${w.method.toUpperCase()}. Reference ${reference}.`
          : `Your withdrawal of ${inr(w.amountInr)} is now ${next.replace('_', ' ')}.`,
        now,
      )
      batch.set(doc(db, 'users', w.userId, 'notifications', ntf.id), ntf.row)
      await batch.commit()
      break
    }
    case 'inr_withdrawal.reject':
    case 'inr_withdrawal.fail': {
      const found = await findSubdocById<InrWithdrawalDoc>('inrWithdrawals', idStr, data.userId)
      if (!found || ['completed', 'rejected', 'failed'].includes(found.data.status)) {
        fail('Cannot change this withdrawal')
      }
      const w = found.data
      const st = data.action.endsWith('reject') ? 'rejected' : 'failed'
      const reason = String(p.reason ?? 'Compliance review')
      const uRef = doc(db, 'users', w.userId)
      const tRef = doc(db, 'users', w.userId, 'transactions', `tx_${safeDocId(`inrwd_${w.id}`)}`)
      const refundTxId = `tx_${safeDocId(`inrwdrefund_${w.id}`)}`
      const [uSnap, tSnap, rSnap] = await Promise.all([
        getDoc(uRef),
        getDoc(tRef),
        getDoc(doc(db, 'users', w.userId, 'transactions', refundTxId)),
      ])
      if (!uSnap.exists()) fail('User not found', 404)
      const uDoc = uSnap.data() as UserDoc
      const batch = writeBatch(db)
      batch.update(doc(db, 'users', w.userId, 'inrWithdrawals', w.id), {
        status: st,
        reason,
        reviewedBy: me.uid,
        updatedAt: now,
      })
      if (tSnap.exists()) {
        batch.update(tRef, { status: st, updatedAt: now })
      }
      if (!rSnap.exists()) {
        const nextBalInr = +(Number(uDoc.balanceInr ?? 0) + w.amountInr).toFixed(8)
        const nextLockedInr = Math.max(0, +(Number(uDoc.lockedInr ?? 0) - w.amountInr).toFixed(8))
        batch.update(uRef, { balanceInr: nextBalInr, lockedInr: nextLockedInr, updatedAt: now })
        const refundTx = makeBatchTxDoc({
          idempotencyKey: `inrwdrefund_${w.id}`,
          userId: w.userId,
          type: 'withdrawal_refund',
          amount: w.amountInr,
          currency: 'INR',
          referenceType: 'inr_withdrawal',
          referenceId: w.id,
          balanceAfter: nextBalInr,
          note: `Refund: rupee withdrawal ${st}`,
          now,
        })
        batch.set(doc(db, 'users', w.userId, 'transactions', refundTx.docId), refundTx.row)
      }
      const ntf = makeBatchNotification(
        w.userId,
        'withdrawal',
        `Rupee withdrawal ${st}`,
        `${inr(w.amountInr)} returned to your balance. Reason: ${reason}`,
        now,
      )
      batch.set(doc(db, 'users', w.userId, 'notifications', ntf.id), ntf.row)
      await batch.commit()
      break
    }
    case 'withdrawal.advance': {
      const found = await findSubdocById<WithdrawalDoc>('withdrawals', idStr, data.userId)
      if (!found) fail('Not found')
      const w = found.data
      const flow: Record<string, string> = {
        pending: 'approved',
        under_review: 'approved',
        approved: 'processing',
        processing: 'completed',
      }
      const next = flow[w.status]
      if (!next) fail('No further transition')
      let txHash = w.txHash
      if (next === 'completed') {
        if (!p.txHash) fail('Enter the on-chain tx hash to complete')
        txHash = String(p.txHash)
      }
      const batch = writeBatch(db)
      batch.update(doc(db, 'users', w.userId, 'withdrawals', w.id), {
        status: next,
        txHash,
        reviewedBy: me.uid,
        updatedAt: now,
      })
      if (next === 'completed') {
        const uRef = doc(db, 'users', w.userId)
        const tRef = doc(db, 'users', w.userId, 'transactions', `tx_${safeDocId(`wd_${w.id}`)}`)
        const [uSnap, tSnap] = await Promise.all([getDoc(uRef), getDoc(tRef)])
        if (uSnap.exists()) {
          const locked = Number((uSnap.data() as UserDoc).locked ?? 0)
          batch.update(uRef, { locked: Math.max(0, +(locked - w.amount).toFixed(8)), updatedAt: now })
        }
        if (tSnap.exists()) {
          batch.update(tRef, { status: 'completed', txHash, updatedAt: now })
        }
      }
      const ntf = makeBatchNotification(
        w.userId,
        'withdrawal',
        `Withdrawal ${next.replace('_', ' ')}`,
        next === 'completed'
          ? `${w.receivable} USDT sent. Tx ${txHash!.slice(0, 14)}…`
          : `Your withdrawal of ${w.amount} USDT is now ${next}.`,
        now,
      )
      batch.set(doc(db, 'users', w.userId, 'notifications', ntf.id), ntf.row)
      await batch.commit()
      break
    }
    case 'withdrawal.reject':
    case 'withdrawal.fail': {
      const found = await findSubdocById<WithdrawalDoc>('withdrawals', idStr, data.userId)
      if (!found || ['completed', 'rejected', 'failed'].includes(found.data.status)) {
        fail('Cannot change this withdrawal')
      }
      const w = found.data
      const st = data.action.endsWith('reject') ? 'rejected' : 'failed'
      const reason = String(p.reason ?? 'Compliance review')
      const uRef = doc(db, 'users', w.userId)
      const tRef = doc(db, 'users', w.userId, 'transactions', `tx_${safeDocId(`wd_${w.id}`)}`)
      const refundTxId = `tx_${safeDocId(`wdrefund_${w.id}`)}`
      const [uSnap, tSnap, rSnap] = await Promise.all([
        getDoc(uRef),
        getDoc(tRef),
        getDoc(doc(db, 'users', w.userId, 'transactions', refundTxId)),
      ])
      if (!uSnap.exists()) fail('User not found', 404)
      const uDoc = uSnap.data() as UserDoc
      const batch = writeBatch(db)
      batch.update(doc(db, 'users', w.userId, 'withdrawals', w.id), {
        status: st,
        reason,
        reviewedBy: me.uid,
        updatedAt: now,
      })
      if (tSnap.exists()) {
        batch.update(tRef, { status: st, updatedAt: now })
      }
      if (!rSnap.exists()) {
        const nextBal = +(Number(uDoc.balance ?? 0) + w.amount).toFixed(8)
        const nextLocked = Math.max(0, +(Number(uDoc.locked ?? 0) - w.amount).toFixed(8))
        batch.update(uRef, { balance: nextBal, locked: nextLocked, updatedAt: now })
        const refundTx = makeBatchTxDoc({
          idempotencyKey: `wdrefund_${w.id}`,
          userId: w.userId,
          type: 'withdrawal_refund',
          amount: w.amount,
          referenceType: 'withdrawal',
          referenceId: w.id,
          balanceAfter: nextBal,
          note: `Refund: withdrawal ${st}`,
          now,
        })
        batch.set(doc(db, 'users', w.userId, 'transactions', refundTx.docId), refundTx.row)
      }
      const ntf = makeBatchNotification(
        w.userId,
        'withdrawal',
        `Withdrawal ${st}`,
        `${w.amount} USDT returned to your balance. Reason: ${reason}`,
        now,
      )
      batch.set(doc(db, 'users', w.userId, 'notifications', ntf.id), ntf.row)
      await batch.commit()
      break
    }
    case 'kyc.approve':
    case 'kyc.reject': {
      const st = data.action.endsWith('approve') ? 'approved' : 'rejected'
      const batch = writeBatch(db)
      batch.update(doc(db, 'users', idStr), { kycStatus: st, updatedAt: now })
      const ntf = makeBatchNotification(
        idStr,
        'kyc',
        `KYC ${st}`,
        st === 'approved'
          ? 'Your identity is verified. Withdrawals are now enabled.'
          : `Verification was not successful: ${p.reason ?? 'documents unreadable'}. You may resubmit.`,
        now,
      )
      batch.set(doc(db, 'users', idStr, 'notifications', ntf.id), ntf.row)
      await batch.commit()
      void updateDoc(doc(db, 'referralSignups', idStr), { kyc: st }).catch(() => {})
      break
    }
    case 'user.suspend':
    case 'user.activate': {
      if (idStr === me.uid) fail('Cannot change your own status')
      await updateDoc(doc(db, 'users', idStr), {
        status: data.action.endsWith('suspend') ? 'suspended' : 'active',
        updatedAt: now,
      })
      break
    }
    case 'user.role':
      await updateDoc(doc(db, 'users', idStr), {
        role: z.enum(['user', 'admin', 'support']).parse(p.role),
        updatedAt: now,
      })
      break
    case 'user.adjust': {
      const amt = z.number().parse(p.amount)
      const cur = z.enum(['USDT', 'INR']).catch('USDT').parse(String(p.currency ?? 'USDT').toUpperCase()) as Currency
      const uRef = doc(db, 'users', idStr)
      const uSnap = await getDoc(uRef)
      if (!uSnap.exists()) fail('User not found', 404)
      const uDoc = uSnap.data() as UserDoc
      const field = cur === 'INR' ? 'balanceInr' : 'balance'
      const prev = Number(uDoc[field] ?? 0)
      const nextBal = +(prev + amt).toFixed(8)
      if (nextBal < 0) fail('Adjustment exceeds available balance')
      const batch = writeBatch(db)
      batch.update(uRef, { [field]: nextBal, updatedAt: now })
      const adjTx = makeBatchTxDoc({
        idempotencyKey: `adj_${newId('A')}`,
        userId: idStr,
        type: 'adjustment',
        amount: amt,
        currency: cur,
        balanceAfter: nextBal,
        note: `Admin adjustment: ${p.reason ?? ''}`,
        now,
      })
      batch.set(doc(db, 'users', idStr, 'transactions', adjTx.docId), adjTx.row)
      const ntf = makeBatchNotification(
        idStr,
        'security',
        'Balance adjustment',
        `An administrator applied a ${amt > 0 ? 'credit' : 'debit'} of ${cur === 'INR' ? inr(Math.abs(amt)) : `${Math.abs(amt)} USDT`}. ${p.reason ?? ''}`,
        now,
      )
      batch.set(doc(db, 'users', idStr, 'notifications', ntf.id), ntf.row)
      await batch.commit()
      break
    }
    case 'settings.update': {
      const batch = writeBatch(db)
      for (const [k, rawVal] of Object.entries(p)) {
        const val = k === 'inr_withdraw_min' ? normalizeMinInrWithdrawal(rawVal) : rawVal
        batch.set(doc(db, 'settings', k), { key: k, value: val, updatedBy: me.uid, updatedAt: now })
      }
      await batch.commit()
      break
    }
    case 'pair.toggle': {
      const pairs = await listPairs(true)
      const existing = pairs.find((x) => x.symbol === idStr)
      if (!existing) fail('Pair not found')
      await setDoc(doc(db, 'tradingPairs', idStr), { ...existing, enabled: !existing.enabled })
      break
    }
    case 'pair.add': {
      const s = z.string().regex(/^[A-Z]{2,8}$/).parse(p.base)
      const sym = `${s}USDT`
      await setDoc(doc(db, 'tradingPairs', sym), {
        symbol: sym,
        base: s,
        quote: 'USDT',
        enabled: true,
        makerFee: 0.1,
        takerFee: 0.1,
        minNotional: 5,
        sort: 99,
      })
      break
    }
    case 'pair.fees': {
      const pairs = await listPairs(true)
      const existing = pairs.find((x) => x.symbol === idStr)
      if (!existing) fail('Pair not found')
      await setDoc(doc(db, 'tradingPairs', idStr), {
        ...existing,
        makerFee: z.number().parse(p.makerFee),
        takerFee: z.number().parse(p.takerFee),
      })
      break
    }
    case 'campaign.create': {
      const cid = newId('CMP')
      const c: CampaignDoc = {
        id: cid,
        title: z.string().min(2).parse(p.title),
        body: z.string().min(2).parse(p.body),
        kind: String(p.kind ?? 'promo'),
        active: true,
        startsAt: now,
        endsAt: null,
        createdAt: now,
      }
      await setDoc(doc(db, 'campaigns', cid), c)
      const all = await listAllUsers()
      for (const u of all.filter((x) => x.status === 'active')) {
        await notify(u.uid, 'promo', c.title, c.body).catch(() => {})
      }
      break
    }
    case 'campaign.toggle': {
      const snap = await getDoc(doc(db, 'campaigns', idStr))
      const base = snap.exists()
        ? (snap.data() as CampaignDoc)
        : DEFAULT_CAMPAIGNS.find((c) => String(c.id) === idStr)
      if (!base) fail('Campaign not found')
      await setDoc(doc(db, 'campaigns', idStr), { ...base, active: !base.active })
      break
    }
    case 'bot.stop': {
      const found = await findSubdocById<BotDoc>('bots', idStr, data.userId)
      if (found && found.data.status !== 'stopped') {
        const b = found.data
        await postLedger({
          userId: b.userId,
          type: 'bot_release',
          amount: +(b.capital + b.pnl).toFixed(8),
          isDemo: b.isDemo,
          referenceType: 'bot',
          referenceId: b.id,
          idempotencyKey: `botrelease_${b.id}`,
        })
        await updateDoc(doc(db, 'users', b.userId, 'bots', b.id), { status: 'stopped' })
      }
      break
    }
    case 'nft.price': {
      const nftId = Number(idStr)
      const snap = await getDoc(doc(db, 'nfts', String(nftId)))
      const n = snap.exists() ? (snap.data() as NftDoc) : DEFAULT_NFTS.find((x) => x.id === nftId)
      if (!n) fail('NFT not found')
      await setDoc(doc(db, 'nfts', String(nftId)), {
        ...n,
        price: z.number().positive().parse(p.price),
        listed: true,
      })
      break
    }
    case 'nft.delist': {
      const nftId = Number(idStr)
      const snap = await getDoc(doc(db, 'nfts', String(nftId)))
      const n = snap.exists() ? (snap.data() as NftDoc) : DEFAULT_NFTS.find((x) => x.id === nftId)
      if (!n) fail('NFT not found')
      await setDoc(doc(db, 'nfts', String(nftId)), { ...n, listed: false })
      break
    }
    case 'notify.user':
      await notify(idStr, 'system', z.string().parse(p.title), z.string().parse(p.body))
      break
    default:
      fail('Unknown action')
  }

  void audit(me.uid, `admin.${data.action}`, data.action.split('.')[0], idStr, p).catch(() => {})
  invalidateSettingsCache()
  invalidatePairsCache()
  invalidateNftCache()
  invalidateCampaignsCache()
  invalidateUserCache(me.uid)
  return { ok: true }
}
