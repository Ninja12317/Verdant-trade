import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { collection, doc, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore'
import { db } from './firebase'
import { useAuth } from './auth'
import { DEFAULT_SETTINGS } from './catalog'
import { normalizeMinInrWithdrawal, seedMeSummary, type TransactionDoc, type UserDoc } from './firestore-core'
import type {
  BotDoc,
  DepositDoc,
  HoldingDoc,
  InrDepositDoc,
  InrWithdrawalDoc,
  OrderDoc,
  RewardDoc,
  TradeDoc,
  WithdrawalDoc,
} from './firestore-ops'
import {
  defaultTradingModeForUser,
  getAvailableBalance,
  getStoredTradingMode,
  isDemoMode,
  setStoredTradingMode,
  TRADING_MODE_STORAGE_KEY,
  type TradingMode,
} from './balance'
import {
  getCachedUserDoc,
  setCachedSettingsSnapshot,
  setCachedUnread,
  setCachedUserDoc,
  setLiveCollectionSlice,
  setUserDocStreamActive,
} from './workspace-cache'

export type NotificationDoc = {
  id: string
  userId: string
  kind: string
  title: string
  body: string
  read: boolean
  emailQueued: boolean
  createdAt: string
}

export type WorkspaceContextValue = {
  uid: string | null
  userDoc: UserDoc | null
  settings: Record<string, unknown>
  holdings: HoldingDoc[]
  orders: OrderDoc[]
  trades: TradeDoc[]
  bots: BotDoc[]
  inrDeposits: InrDepositDoc[]
  inrWithdrawals: InrWithdrawalDoc[]
  deposits: DepositDoc[]
  withdrawals: WithdrawalDoc[]
  transactions: TransactionDoc[]
  rewards: RewardDoc[]
  notifications: NotificationDoc[]
  unread: number
  confirmedDepositsCount: number
  hasSecondDepositBoost: boolean
  activeRealReferralsCount: number
  ready: boolean
  tradingMode: TradingMode
  isDemo: boolean
  setTradingMode: (mode: TradingMode) => void
  getBalance: (asset?: string, modeOverride?: TradingMode | boolean) => number
}

const DEFAULT_MERGED_SETTINGS: Record<string, unknown> = {
  ...DEFAULT_SETTINGS,
  inr_withdraw_min: normalizeMinInrWithdrawal(DEFAULT_SETTINGS.inr_withdraw_min),
}

const DEFAULT_CONTEXT: WorkspaceContextValue = {
  uid: null,
  userDoc: null,
  settings: DEFAULT_MERGED_SETTINGS,
  holdings: [],
  orders: [],
  trades: [],
  bots: [],
  inrDeposits: [],
  inrWithdrawals: [],
  deposits: [],
  withdrawals: [],
  transactions: [],
  rewards: [],
  notifications: [],
  unread: 0,
  confirmedDepositsCount: 0,
  hasSecondDepositBoost: false,
  activeRealReferralsCount: 0,
  ready: false,
  tradingMode: 'demo',
  isDemo: true,
  setTradingMode: () => {},
  getBalance: () => 0,
}

const WorkspaceContext = createContext<WorkspaceContextValue>(DEFAULT_CONTEXT)

function sortDescCreated<T extends { createdAt?: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => ((b.createdAt ?? '') > (a.createdAt ?? '') ? 1 : -1))
}

function hasExplicitStoredMode(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const raw = window.localStorage.getItem(TRADING_MODE_STORAGE_KEY)
    return raw === 'demo' || raw === 'live'
  } catch {
    return false
  }
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { firebaseUser, profile } = useAuth()
  const uid = firebaseUser?.uid ?? null

  const [userDoc, setUserDoc] = useState<UserDoc | null>(() => (uid ? getCachedUserDoc<UserDoc>(uid) : null))
  const [settings, setSettings] = useState<Record<string, unknown>>(DEFAULT_MERGED_SETTINGS)
  const [holdings, setHoldings] = useState<HoldingDoc[]>([])
  const [orders, setOrders] = useState<OrderDoc[]>([])
  const [trades, setTrades] = useState<TradeDoc[]>([])
  const [bots, setBots] = useState<BotDoc[]>([])
  const [inrDeposits, setInrDeposits] = useState<InrDepositDoc[]>([])
  const [inrWithdrawals, setInrWithdrawals] = useState<InrWithdrawalDoc[]>([])
  const [deposits, setDeposits] = useState<DepositDoc[]>([])
  const [withdrawals, setWithdrawals] = useState<WithdrawalDoc[]>([])
  const [transactions, setTransactions] = useState<TransactionDoc[]>([])
  const [rewards, setRewards] = useState<RewardDoc[]>([])
  const [notifications, setNotifications] = useState<NotificationDoc[]>([])
  const [activeRealReferralsCount, setActiveRealReferralsCount] = useState(0)
  const [unread, setUnread] = useState<number>(profile?.unread ?? 0)
  const [ready, setReady] = useState(false)
  const [tradingMode, setTradingModeState] = useState<TradingMode>(() =>
    getStoredTradingMode(defaultTradingModeForUser(profile)),
  )

  const unreadRef = useRef(unread)
  unreadRef.current = unread

  const setTradingMode = useCallback((next: TradingMode) => {
    setStoredTradingMode(next)
    setTradingModeState(next)
  }, [])

  useEffect(() => {
    if (!uid) return
    if (hasExplicitStoredMode()) {
      setTradingModeState(getStoredTradingMode('demo'))
      return
    }
    const candidate = userDoc ?? profile
    if (candidate) {
      setTradingModeState(defaultTradingModeForUser(candidate))
    }
  }, [uid, userDoc?.id, profile?.id])

  // Real-time platform settings listener so admin updates propagate immediately.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const unsubSettings = onSnapshot(
      collection(db, 'settings'),
      (snap) => {
        const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS }
        snap.forEach((d) => {
          merged[d.id] = d.data().value
        })
        merged.inr_withdraw_min = normalizeMinInrWithdrawal(merged.inr_withdraw_min)
        setSettings(merged)
        setCachedSettingsSnapshot(merged)
      },
      () => {},
    )
    return () => unsubSettings()
  }, [])

  // Single-instance Firestore onSnapshot listeners per authenticated uid (cleaned up on sign-out).
  useEffect(() => {
    if (typeof window === 'undefined' || !uid) {
      setUserDoc(null)
      setHoldings([])
      setOrders([])
      setTrades([])
      setBots([])
      setInrDeposits([])
      setInrWithdrawals([])
      setDeposits([])
      setWithdrawals([])
      setTransactions([])
      setRewards([])
      setNotifications([])
      setActiveRealReferralsCount(0)
      setUnread(0)
      setReady(false)
      return
    }

    const cached = getCachedUserDoc<UserDoc>(uid)
    if (cached) setUserDoc(cached)
    setUserDocStreamActive(uid, true)
    let cancelled = false

    const unsubUser = onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (cancelled) return
        if (snap.exists()) {
          const nextUser = { ...(snap.data() as UserDoc), id: uid, uid }
          setUserDoc(nextUser)
          setCachedUserDoc(uid, nextUser)
          if (firebaseUser) {
            seedMeSummary(firebaseUser, nextUser, unreadRef.current)
          }
        }
        setReady(true)
      },
      () => {
        if (!cancelled) setReady(true)
      },
    )

    const unsubHoldings = onSnapshot(
      query(collection(db, 'users', uid, 'holdings'), limit(50)),
      (snap) => {
        if (cancelled) return
        const list = snap.docs.map((d) => ({ ...(d.data() as HoldingDoc), id: d.id }))
        setHoldings(list)
        setLiveCollectionSlice(uid, 'holdings', list)
      },
      () => {},
    )

    const unsubOrders = onSnapshot(
      query(collection(db, 'users', uid, 'orders'), orderBy('createdAt', 'desc'), limit(100)),
      (snap) => {
        if (cancelled) return
        const list = sortDescCreated(snap.docs.map((d) => ({ ...(d.data() as OrderDoc), id: d.id })))
        setOrders(list)
        setLiveCollectionSlice(uid, 'orders', list)
      },
      () => {},
    )

    const unsubTrades = onSnapshot(
      query(collection(db, 'users', uid, 'trades'), orderBy('createdAt', 'desc'), limit(60)),
      (snap) => {
        if (cancelled) return
        const list = sortDescCreated(snap.docs.map((d) => ({ ...(d.data() as TradeDoc), id: d.id })))
        setTrades(list)
        setLiveCollectionSlice(uid, 'trades', list)
      },
      () => {},
    )

    const unsubBots = onSnapshot(
      query(collection(db, 'users', uid, 'bots'), orderBy('createdAt', 'desc'), limit(50)),
      (snap) => {
        if (cancelled) return
        const list = sortDescCreated(snap.docs.map((d) => ({ ...(d.data() as BotDoc), id: d.id })))
        setBots(list)
        setLiveCollectionSlice(uid, 'bots', list)
      },
      () => {},
    )

    const unsubInrDeposits = onSnapshot(
      query(collection(db, 'users', uid, 'inrDeposits'), orderBy('createdAt', 'desc'), limit(50)),
      (snap) => {
        if (cancelled) return
        const list = sortDescCreated(snap.docs.map((d) => ({ ...(d.data() as InrDepositDoc), id: d.id })))
        setInrDeposits(list)
        setLiveCollectionSlice(uid, 'inrDeposits', list)
      },
      () => {},
    )

    const unsubInrWithdrawals = onSnapshot(
      query(collection(db, 'users', uid, 'inrWithdrawals'), orderBy('createdAt', 'desc'), limit(50)),
      (snap) => {
        if (cancelled) return
        const list = sortDescCreated(snap.docs.map((d) => ({ ...(d.data() as InrWithdrawalDoc), id: d.id })))
        setInrWithdrawals(list)
        setLiveCollectionSlice(uid, 'inrWithdrawals', list)
      },
      () => {},
    )

    const unsubDeposits = onSnapshot(
      query(collection(db, 'users', uid, 'deposits'), orderBy('createdAt', 'desc'), limit(50)),
      (snap) => {
        if (cancelled) return
        const list = sortDescCreated(snap.docs.map((d) => ({ ...(d.data() as DepositDoc), id: d.id })))
        setDeposits(list)
        setLiveCollectionSlice(uid, 'deposits', list)
      },
      () => {},
    )

    const unsubWithdrawals = onSnapshot(
      query(collection(db, 'users', uid, 'withdrawals'), orderBy('createdAt', 'desc'), limit(50)),
      (snap) => {
        if (cancelled) return
        const list = sortDescCreated(snap.docs.map((d) => ({ ...(d.data() as WithdrawalDoc), id: d.id })))
        setWithdrawals(list)
        setLiveCollectionSlice(uid, 'withdrawals', list)
      },
      () => {},
    )

    const unsubTransactions = onSnapshot(
      query(collection(db, 'users', uid, 'transactions'), orderBy('createdAt', 'desc'), limit(200)),
      (snap) => {
        if (cancelled) return
        const list = sortDescCreated(snap.docs.map((d) => ({ ...(d.data() as TransactionDoc), id: d.id })))
        setTransactions(list)
        setLiveCollectionSlice(uid, 'transactions', list)
      },
      () => {},
    )

    const unsubRewards = onSnapshot(
      query(collection(db, 'users', uid, 'rewards'), limit(50)),
      (snap) => {
        if (cancelled) return
        const list = sortDescCreated(snap.docs.map((d) => ({ ...(d.data() as RewardDoc), id: d.id })))
        setRewards(list)
        setLiveCollectionSlice(uid, 'rewards', list)
      },
      () => {},
    )

    const unsubNotifications = onSnapshot(
      query(collection(db, 'users', uid, 'notifications'), orderBy('createdAt', 'desc'), limit(80)),
      (snap) => {
        if (cancelled) return
        const list = sortDescCreated(snap.docs.map((d) => ({ ...(d.data() as NotificationDoc), id: d.id })))
        const nextUnread = list.filter((n) => !n.read).length
        unreadRef.current = nextUnread
        setNotifications(list)
        setUnread(nextUnread)
        setCachedUnread(uid, nextUnread)
        setLiveCollectionSlice(uid, 'notifications', list)
      },
      () => {},
    )

    const unsubReferrals = onSnapshot(
      query(collection(db, 'referralSignups'), where('referredBy', '==', uid), limit(100)),
      (snap) => {
        if (cancelled) return
        const thirtyDaysAgo = new Date(Date.now() - 30 * 864e5).toISOString()
        let activeCount = 0
        snap.docs.forEach((d) => {
          const r = d.data() as { isDemo?: boolean; lastLoginAt?: string; createdAt?: string }
          if (!r.isDemo && (r.lastLoginAt ?? r.createdAt ?? '') >= thirtyDaysAgo) {
            activeCount += 1
          }
        })
        setActiveRealReferralsCount(activeCount)
      },
      () => {},
    )

    return () => {
      cancelled = true
      setUserDocStreamActive(uid, false)
      unsubUser()
      unsubHoldings()
      unsubOrders()
      unsubTrades()
      unsubBots()
      unsubInrDeposits()
      unsubInrWithdrawals()
      unsubDeposits()
      unsubWithdrawals()
      unsubTransactions()
      unsubRewards()
      unsubNotifications()
      unsubReferrals()
    }
  }, [uid, firebaseUser])

  const effectiveUser = userDoc ?? profile

  const getBalance = useCallback(
    (asset = 'USDT', modeOverride?: TradingMode | boolean) =>
      getAvailableBalance(effectiveUser, modeOverride ?? tradingMode, asset, holdings),
    [effectiveUser, tradingMode, holdings],
  )

  const confirmedDepositsCount = useMemo(
    () =>
      inrDeposits.filter((d) => d.status === 'confirmed').length +
      deposits.filter((d) => d.status === 'confirmed').length,
    [inrDeposits, deposits],
  )

  const hasSecondDepositBoost = useMemo(
    () => confirmedDepositsCount >= 2 || rewards.some((r) => r.programKey === 'inr_second_deposit_boost'),
    [confirmedDepositsCount, rewards],
  )

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      uid,
      userDoc,
      settings,
      holdings,
      orders,
      trades,
      bots,
      inrDeposits,
      inrWithdrawals,
      deposits,
      withdrawals,
      transactions,
      rewards,
      notifications,
      unread,
      confirmedDepositsCount,
      hasSecondDepositBoost,
      activeRealReferralsCount,
      ready,
      tradingMode,
      isDemo: isDemoMode(tradingMode),
      setTradingMode,
      getBalance,
    }),
    [
      uid,
      userDoc,
      settings,
      holdings,
      orders,
      trades,
      bots,
      inrDeposits,
      inrWithdrawals,
      deposits,
      withdrawals,
      transactions,
      rewards,
      notifications,
      unread,
      confirmedDepositsCount,
      hasSecondDepositBoost,
      activeRealReferralsCount,
      ready,
      tradingMode,
      setTradingMode,
      getBalance,
    ],
  )

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>
}

export function useWorkspace(): WorkspaceContextValue {
  return useContext(WorkspaceContext)
}
