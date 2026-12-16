import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { collection, collectionGroup, getDocs, limit, onSnapshot, query } from 'firebase/firestore'
import { db } from './firebase'
import {
  DEFAULT_CAMPAIGNS,
  DEFAULT_NFTS,
  DEFAULT_NFT_COLLECTIONS,
  DEFAULT_PAIRS,
  DEFAULT_SETTINGS,
  type CampaignDoc,
  type NftCollectionDoc,
  type NftDoc,
  type TradingPairDoc,
} from './catalog'
import { normalizeMinInrWithdrawal, type TransactionDoc, type UserDoc } from './firestore-core'
import type {
  BotDoc,
  DepositDoc,
  InrDepositDoc,
  InrWithdrawalDoc,
  NftTxDoc,
  OrderDoc,
  TradeDoc,
  WithdrawalDoc,
} from './firestore-ops'

export type AuditLogRow = {
  id: string
  actorId: string | null
  action: string
  targetType: string | null
  targetId: string | null
  details: Record<string, unknown> | null
  ip: string
  createdAt: string
}

export type AdminOverview = {
  users: { total: number; verified: number; active: number; demo: number }
  deposits: number
  withdrawals: number
  depositsInr: number
  withdrawalsInr: number
  tradingVolume: number
  revenue: number
  revenueInr: number
  convertFees: { usdt: number; inr: number }
  nftSales: number
  referralPaid: number
  pendingDeposits: number
  pendingWithdrawals: number
  pendingKyc: number
  daily: Array<{ d: string; dep: number; wd: number }>
  dailyInr: Array<{ d: string; dep: number; wd: number }>
}

type AdminContextValue = {
  ready: boolean
  users: UserDoc[]
  usersById: Map<string, UserDoc>
  inrDeposits: InrDepositDoc[]
  inrWithdrawals: InrWithdrawalDoc[]
  deposits: DepositDoc[]
  withdrawals: WithdrawalDoc[]
  transactions: TransactionDoc[]
  trades: TradeDoc[]
  orders: OrderDoc[]
  bots: BotDoc[]
  auditLogs: AuditLogRow[]
  settings: Record<string, unknown>
  pairs: TradingPairDoc[]
  campaigns: CampaignDoc[]
  nfts: NftDoc[]
  nftCollections: NftCollectionDoc[]
  overview: AdminOverview
}

const DEFAULT_ADMIN_OVERVIEW: AdminOverview = {
  users: { total: 0, verified: 0, active: 0, demo: 0 },
  deposits: 0,
  withdrawals: 0,
  depositsInr: 0,
  withdrawalsInr: 0,
  tradingVolume: 0,
  revenue: 0,
  revenueInr: 0,
  convertFees: { usdt: 0, inr: 0 },
  nftSales: 0,
  referralPaid: 0,
  pendingDeposits: 0,
  pendingWithdrawals: 0,
  pendingKyc: 0,
  daily: [],
  dailyInr: [],
}

const AdminRealtimeContext = createContext<AdminContextValue>({
  ready: false,
  users: [],
  usersById: new Map(),
  inrDeposits: [],
  inrWithdrawals: [],
  deposits: [],
  withdrawals: [],
  transactions: [],
  trades: [],
  orders: [],
  bots: [],
  auditLogs: [],
  settings: { ...DEFAULT_SETTINGS, inr_withdraw_min: normalizeMinInrWithdrawal(DEFAULT_SETTINGS.inr_withdraw_min) },
  pairs: DEFAULT_PAIRS,
  campaigns: DEFAULT_CAMPAIGNS,
  nfts: DEFAULT_NFTS,
  nftCollections: DEFAULT_NFT_COLLECTIONS,
  overview: DEFAULT_ADMIN_OVERVIEW,
})

function sortDescDate<T extends { createdAt?: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => ((b.createdAt ?? '') > (a.createdAt ?? '') ? 1 : -1))
}

export function AdminRealtimeProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [users, setUsers] = useState<UserDoc[]>([])
  const [inrDeposits, setInrDeposits] = useState<InrDepositDoc[]>([])
  const [inrWithdrawals, setInrWithdrawals] = useState<InrWithdrawalDoc[]>([])
  const [deposits, setDeposits] = useState<DepositDoc[]>([])
  const [withdrawals, setWithdrawals] = useState<WithdrawalDoc[]>([])
  const [transactions, setTransactions] = useState<TransactionDoc[]>([])
  const [trades, setTrades] = useState<TradeDoc[]>([])
  const [orders, setOrders] = useState<OrderDoc[]>([])
  const [bots, setBots] = useState<BotDoc[]>([])
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([])
  const [settings, setSettings] = useState<Record<string, unknown>>({
    ...DEFAULT_SETTINGS,
    inr_withdraw_min: normalizeMinInrWithdrawal(DEFAULT_SETTINGS.inr_withdraw_min),
  })
  const [pairs, setPairs] = useState<TradingPairDoc[]>(DEFAULT_PAIRS)
  const [campaigns, setCampaigns] = useState<CampaignDoc[]>(DEFAULT_CAMPAIGNS)
  const [nfts, setNfts] = useState<NftDoc[]>(DEFAULT_NFTS)
  const [nftCollections, setNftCollections] = useState<NftCollectionDoc[]>(DEFAULT_NFT_COLLECTIONS)
  const [nftTransactions, setNftTransactions] = useState<NftTxDoc[]>([])
  const [referralEvents, setReferralEvents] = useState<Array<{ amount?: number }>>([])

  // Persistent real-time listeners live at /admin root level so tab navigation never drops or reloads streams.
  useEffect(() => {
    if (typeof window === 'undefined' || !enabled) return
    let cancelled = false

    const fallbackPerUser = async <T extends { createdAt?: string }>(
      subcol: string,
      maxPerUser: number,
      setter: (rows: T[]) => void,
    ) => {
      try {
        const uSnap = await getDocs(collection(db, 'users'))
        const all = (
          await Promise.all(
            uSnap.docs.map(async (uDoc) => {
              const s = await getDocs(query(collection(db, 'users', uDoc.id, subcol), limit(maxPerUser)))
              return s.docs.map((d) => ({ ...(d.data() as T), id: d.id }))
            }),
          )
        ).flat()
        if (!cancelled) setter(sortDescDate(all))
      } catch {}
    }

    const listenGroup = <T extends { createdAt?: string }>(
      subcol: string,
      maxDocs: number,
      maxFallback: number,
      setter: (rows: T[]) => void,
    ) =>
      onSnapshot(
        query(collectionGroup(db, subcol), limit(maxDocs)),
        (snap) => {
          if (cancelled) return
          setter(sortDescDate(snap.docs.map((d) => ({ ...(d.data() as T), id: d.id }))))
        },
        () => {
          void fallbackPerUser(subcol, maxFallback, setter)
        },
      )

    const unsubs = [
      onSnapshot(
        collection(db, 'users'),
        (snap) => {
          if (cancelled) return
          const rows = sortDescDate(snap.docs.map((d) => ({ ...(d.data() as UserDoc), id: d.id, uid: d.id })))
          setUsers(rows)
          setReady(true)
        },
        () => {
          if (!cancelled) setReady(true)
        },
      ),
      listenGroup<InrDepositDoc>('inrDeposits', 300, 60, setInrDeposits),
      listenGroup<InrWithdrawalDoc>('inrWithdrawals', 300, 60, setInrWithdrawals),
      listenGroup<DepositDoc>('deposits', 300, 60, setDeposits),
      listenGroup<WithdrawalDoc>('withdrawals', 300, 60, setWithdrawals),
      listenGroup<TransactionDoc>('transactions', 800, 150, setTransactions),
      listenGroup<TradeDoc>('trades', 400, 100, setTrades),
      listenGroup<OrderDoc>('orders', 300, 80, setOrders),
      listenGroup<BotDoc>('bots', 250, 50, setBots),
      listenGroup<AuditLogRow>('auditLogs', 300, 50, setAuditLogs),
      onSnapshot(
        collection(db, 'settings'),
        (snap) => {
          if (cancelled) return
          const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS }
          snap.forEach((d) => {
            merged[d.id] = d.data().value
          })
          merged.inr_withdraw_min = normalizeMinInrWithdrawal(merged.inr_withdraw_min)
          setSettings(merged)
        },
        () => {},
      ),
      onSnapshot(
        collection(db, 'tradingPairs'),
        (snap) => {
          if (cancelled) return
          const map = new Map<string, TradingPairDoc>(DEFAULT_PAIRS.map((p) => [p.symbol, { ...p }]))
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
          setPairs([...map.values()].sort((a, b) => a.sort - b.sort))
        },
        () => {},
      ),
      onSnapshot(
        collection(db, 'campaigns'),
        (snap) => {
          if (cancelled) return
          const map = new Map<string, CampaignDoc>(DEFAULT_CAMPAIGNS.map((c) => [String(c.id), { ...c }]))
          snap.forEach((d) => {
            const c = d.data() as CampaignDoc
            map.set(d.id, { ...c, id: c.id ?? d.id })
          })
          setCampaigns(sortDescDate([...map.values()]))
        },
        () => {},
      ),
      onSnapshot(
        collection(db, 'nfts'),
        (snap) => {
          if (cancelled) return
          const map = new Map<number, NftDoc>(DEFAULT_NFTS.map((n) => [n.id, { ...n }]))
          snap.forEach((d) => {
            const n = d.data() as NftDoc
            map.set(Number(n.id), n)
          })
          setNfts([...map.values()].sort((a, b) => b.id - a.id))
        },
        () => {},
      ),
      onSnapshot(
        collection(db, 'nftCollections'),
        (snap) => {
          if (cancelled) return
          const map = new Map<number, NftCollectionDoc>(DEFAULT_NFT_COLLECTIONS.map((c) => [c.id, { ...c }]))
          snap.forEach((d) => {
            const c = d.data() as NftCollectionDoc
            map.set(Number(c.id), c)
          })
          setNftCollections([...map.values()].sort((a, b) => a.id - b.id))
        },
        () => {},
      ),
      onSnapshot(
        query(collection(db, 'nftTransactions'), limit(200)),
        (snap) => {
          if (cancelled) return
          setNftTransactions(snap.docs.map((d) => d.data() as NftTxDoc))
        },
        () => {},
      ),
      onSnapshot(
        query(collection(db, 'referralEvents'), limit(200)),
        (snap) => {
          if (cancelled) return
          setReferralEvents(snap.docs.map((d) => d.data() as { amount?: number }))
        },
        () => {},
      ),
    ]

    return () => {
      cancelled = true
      unsubs.forEach((u) => u())
    }
  }, [enabled])

  const usersById = useMemo(() => new Map(users.map((u) => [u.uid, u])), [users])

  const overview = useMemo<AdminOverview>(() => {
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
    const dailyMap = new Map<string, { dep: number; wd: number }>()
    const dailyInrMap = new Map<string, { dep: number; wd: number }>()

    for (const t of transactions) {
      if (t.isDemo) continue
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
    }

    const pendingDeposits =
      deposits.filter((d) => d.status === 'pending').length +
      inrDeposits.filter((d) => d.status === 'pending' && d.reference).length

    const pendingWithdrawals =
      withdrawals.filter((w) => ['pending', 'under_review', 'approved'].includes(w.status)).length +
      inrWithdrawals.filter((w) => ['pending', 'under_review', 'approved'].includes(w.status)).length

    for (const w of withdrawals) {
      if (w.status === 'completed') wFees += w.commission + w.networkFee
    }
    for (const w of inrWithdrawals) {
      if (w.status === 'completed') inrWFees += w.feeInr
    }
    for (const t of trades) {
      if (!t.isDemo) {
        tradingVolume += t.price * t.qty
        tradeFees += t.fee
      }
    }

    let nftSales = 0
    let nftFees = 0
    for (const t of nftTransactions) {
      nftSales += t.price
      nftFees += t.fee
    }
    const referralPaid = referralEvents.reduce((a, r) => a + Number(r.amount ?? 0), 0)

    return {
      users: {
        total: users.length,
        verified: users.filter((u) => u.kycStatus === 'approved').length,
        active: users.filter((u) => (u.lastLoginAt ?? '') > activeCutoff).length,
        demo: users.filter((u) => u.isDemo).length,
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
      pendingKyc: users.filter((u) => u.kycStatus === 'pending').length,
      daily: [...dailyMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([d, v]) => ({ d, ...v })),
      dailyInr: [...dailyInrMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([d, v]) => ({ d, ...v })),
    }
  }, [users, deposits, inrDeposits, withdrawals, inrWithdrawals, transactions, trades, nftTransactions, referralEvents])

  const value = useMemo<AdminContextValue>(
    () => ({
      ready,
      users,
      usersById,
      inrDeposits,
      inrWithdrawals,
      deposits,
      withdrawals,
      transactions,
      trades,
      orders,
      bots,
      auditLogs,
      settings,
      pairs,
      campaigns,
      nfts,
      nftCollections,
      overview,
    }),
    [
      ready,
      users,
      usersById,
      inrDeposits,
      inrWithdrawals,
      deposits,
      withdrawals,
      transactions,
      trades,
      orders,
      bots,
      auditLogs,
      settings,
      pairs,
      campaigns,
      nfts,
      nftCollections,
      overview,
    ],
  )

  return <AdminRealtimeContext.Provider value={value}>{children}</AdminRealtimeContext.Provider>
}

export function useAdminRealtime() {
  return useContext(AdminRealtimeContext)
}
