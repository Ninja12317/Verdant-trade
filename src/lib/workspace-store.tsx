import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { collection, doc, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore'
import { db } from './firebase'
import { useAuth } from './auth'
import { seedMeSummary, type UserDoc } from './firestore-core'
import type { BotDoc, HoldingDoc, OrderDoc, TradeDoc } from './firestore-ops'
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
  setCachedUnread,
  setCachedUserDoc,
  setLiveCollectionSlice,
  setUserDocStreamActive,
} from './workspace-cache'

export type WorkspaceContextValue = {
  uid: string | null
  userDoc: UserDoc | null
  holdings: HoldingDoc[]
  orders: OrderDoc[]
  trades: TradeDoc[]
  bots: BotDoc[]
  unread: number
  ready: boolean
  tradingMode: TradingMode
  isDemo: boolean
  setTradingMode: (mode: TradingMode) => void
  getBalance: (asset?: string, modeOverride?: TradingMode | boolean) => number
}

const DEFAULT_CONTEXT: WorkspaceContextValue = {
  uid: null,
  userDoc: null,
  holdings: [],
  orders: [],
  trades: [],
  bots: [],
  unread: 0,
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
  const [holdings, setHoldings] = useState<HoldingDoc[]>([])
  const [orders, setOrders] = useState<OrderDoc[]>([])
  const [trades, setTrades] = useState<TradeDoc[]>([])
  const [bots, setBots] = useState<BotDoc[]>([])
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

  // Keep default mode aligned on first load if user has never stored a preference.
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

  // Single-instance Firestore onSnapshot listeners per authenticated uid.
  useEffect(() => {
    if (typeof window === 'undefined' || !uid) {
      setUserDoc(null)
      setHoldings([])
      setOrders([])
      setTrades([])
      setBots([])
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

    const unsubUnread = onSnapshot(
      query(collection(db, 'users', uid, 'notifications'), where('read', '==', false), limit(50)),
      (snap) => {
        if (cancelled) return
        unreadRef.current = snap.size
        setUnread(snap.size)
        setCachedUnread(uid, snap.size)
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
      unsubUnread()
    }
  }, [uid, firebaseUser])

  const effectiveUser = userDoc ?? profile

  const getBalance = useCallback(
    (asset = 'USDT', modeOverride?: TradingMode | boolean) =>
      getAvailableBalance(effectiveUser, modeOverride ?? tradingMode, asset, holdings),
    [effectiveUser, tradingMode, holdings],
  )

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      uid,
      userDoc,
      holdings,
      orders,
      trades,
      bots,
      unread,
      ready,
      tradingMode,
      isDemo: isDemoMode(tradingMode),
      setTradingMode,
      getBalance,
    }),
    [uid, userDoc, holdings, orders, trades, bots, unread, ready, tradingMode, setTradingMode, getBalance],
  )

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>
}

export function useWorkspace(): WorkspaceContextValue {
  return useContext(WorkspaceContext)
}
