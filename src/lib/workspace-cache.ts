import type { CampaignDoc, NftCollectionDoc, NftDoc, TradingPairDoc } from './catalog'

type CacheEntry<T> = {
  value: T
  fetchedAt: number
}

export type LiveTickerValue = {
  symbol: string
  price: number
  change24h: number
  high: number
  low: number
  volume: number
  quoteVolume: number
}

const SESSION_TOUCH_MS = 30 * 60_000
const USER_DOC_TTL_MS = 30_000
const UNREAD_TTL_MS = 60_000
const CATALOG_TTL_MS = 5 * 60_000

let activeUid: string | null = null
let invalidateHook: (() => void) | null = null

let userDocEntry: CacheEntry<any> | null = null
let userDocInFlight: Promise<any> | null = null
let meEntry: CacheEntry<any> | null = null
let meInFlight: Promise<any> | null = null
let unreadEntry: CacheEntry<number> | null = null
let unreadInFlight: Promise<number> | null = null

let lastSessionTouchAt = 0
let lastSessionTouchUid: string | null = null
const bgTickAt = new Map<string, number>()

let tabCache = new Map<string, CacheEntry<any>>()
const tabInFlight = new Map<string, Promise<any>>()

export type LiveWorkspaceCollections = {
  holdings?: any[]
  orders?: any[]
  trades?: any[]
  bots?: any[]
  inrDeposits?: any[]
  inrWithdrawals?: any[]
  deposits?: any[]
  withdrawals?: any[]
  transactions?: any[]
  rewards?: any[]
  notifications?: any[]
}

let liveCollections: LiveWorkspaceCollections = {}
let userDocStreamUid: string | null = null

export function setUserDocStreamActive(uid: string | null, active: boolean) {
  if (active && uid) {
    ensureActiveCacheUid(uid)
    userDocStreamUid = uid
  } else if (!active && (!uid || userDocStreamUid === uid)) {
    userDocStreamUid = null
  }
}

export function patchCachedUserDoc(uid: string, patch: Record<string, unknown>) {
  ensureActiveCacheUid(uid)
  if (userDocEntry?.value && typeof userDocEntry.value === 'object') {
    userDocEntry = { value: { ...userDocEntry.value, ...patch }, fetchedAt: Date.now() }
  }
  if (meEntry?.value && typeof meEntry.value === 'object') {
    meEntry = { value: { ...meEntry.value, ...patch }, fetchedAt: Date.now() }
  }
}

export function upsertCachedHolding(uid: string, nextHolding: { id: string; asset: string; qty: number; avgCost: number; isDemo: boolean; userId: string }) {
  ensureActiveCacheUid(uid)
  const list = [...(liveCollections.holdings ?? [])]
  const idx = list.findIndex((h: any) => h.id === nextHolding.id)
  if (idx >= 0) list[idx] = nextHolding
  else list.unshift(nextHolding)
  liveCollections = { ...liveCollections, holdings: list }
}

export function setLiveCollectionSlice<K extends keyof LiveWorkspaceCollections>(
  uid: string,
  key: K,
  value: LiveWorkspaceCollections[K],
) {
  ensureActiveCacheUid(uid)
  liveCollections = { ...liveCollections, [key]: value }
  if (key === 'holdings' || key === 'orders' || key === 'trades') {
    for (const k of [...tabCache.keys()]) {
      if (k.startsWith('trading:')) tabCache.delete(k)
    }
  }
  if (key === 'bots') tabCache.delete('bots')
  if (key === 'inrDeposits' || key === 'inrWithdrawals') tabCache.delete('inrInfo')
  if (key === 'deposits') tabCache.delete('depositInfo')
  if (key === 'withdrawals') tabCache.delete('withdrawInfo')
  if (key === 'transactions') {
    tabCache.delete('portfolio')
    for (const k of [...tabCache.keys()]) {
      if (k.startsWith('history:') || k.startsWith('tx:')) tabCache.delete(k)
    }
  }
  if (key === 'rewards') {
    tabCache.delete('rewards')
    tabCache.delete('portfolio')
  }
  if (key === 'notifications') tabCache.delete('notifications')
}

export function getLiveCollections(uid: string): LiveWorkspaceCollections {
  ensureActiveCacheUid(uid)
  return liveCollections
}

let settingsEntry: CacheEntry<Record<string, unknown>> | null = null
let settingsInFlight: Promise<Record<string, unknown>> | null = null
let pairsEntry: CacheEntry<TradingPairDoc[]> | null = null
let pairsInFlight: Promise<TradingPairDoc[]> | null = null
let nftColsEntry: CacheEntry<NftCollectionDoc[]> | null = null
let nftColsInFlight: Promise<NftCollectionDoc[]> | null = null
let nftsEntry: CacheEntry<NftDoc[]> | null = null
let nftsInFlight: Promise<NftDoc[]> | null = null
let campaignsEntry: CacheEntry<CampaignDoc[]> | null = null
let campaignsInFlight: Promise<CampaignDoc[]> | null = null

let marketsEntry: CacheEntry<Array<TradingPairDoc & { ticker: LiveTickerValue | null }>> | null = null
let marketsInFlight: Promise<Array<TradingPairDoc & { ticker: LiveTickerValue | null }>> | null = null
let inrRateEntry: { rate: number; live: boolean; fetchedAt: number } | null = null
let inrRateInFlight: Promise<{ rate: number; live: boolean }> | null = null
const tickerCache = new Map<string, CacheEntry<LiveTickerValue>>()
const tickerInFlight = new Map<string, Promise<void>>()
const inrListeners = new Set<(v: { rate: number; live: boolean }) => void>()
const marketListeners = new Set<(rows: Array<TradingPairDoc & { ticker: LiveTickerValue | null }>) => void>()

export function setInvalidateHook(fn: (() => void) | null) {
  invalidateHook = fn
}

export function notifyRouteInvalidate() {
  try {
    invalidateHook?.()
  } catch {}
}

export function ensureActiveCacheUid(uid: string | null) {
  if (uid === activeUid) return
  activeUid = uid
  userDocEntry = null
  userDocInFlight = null
  meEntry = null
  meInFlight = null
  unreadEntry = null
  unreadInFlight = null
  liveCollections = {}
  userDocStreamUid = null
  tabCache.clear()
  tabInFlight.clear()
  bgTickAt.clear()
}

export function clearAllUserCaches() {
  ensureActiveCacheUid(null)
  lastSessionTouchAt = 0
  lastSessionTouchUid = null
}

export function getCachedUserDoc<T>(uid: string): T | null {
  ensureActiveCacheUid(uid)
  if (!userDocEntry) return null
  if (userDocStreamUid !== uid && Date.now() - userDocEntry.fetchedAt > USER_DOC_TTL_MS) return null
  return userDocEntry.value as T
}

export function setCachedUserDoc<T>(uid: string, docData: T) {
  ensureActiveCacheUid(uid)
  userDocEntry = { value: docData, fetchedAt: Date.now() }
}

export async function dedupeUserDoc<T>(uid: string, fetcher: () => Promise<T>): Promise<T> {
  ensureActiveCacheUid(uid)
  const cached = getCachedUserDoc<T>(uid)
  if (cached) return cached
  if (userDocInFlight) return userDocInFlight as Promise<T>
  const p = fetcher()
    .then((res) => {
      if (activeUid === uid && res) setCachedUserDoc(uid, res)
      return res
    })
    .finally(() => {
      if (userDocInFlight === p) userDocInFlight = null
    })
  userDocInFlight = p
  return p
}

export function getCachedMe<T>(uid: string): T | null {
  ensureActiveCacheUid(uid)
  if (!meEntry) return null
  if (Date.now() - meEntry.fetchedAt > USER_DOC_TTL_MS) return null
  return meEntry.value as T
}

export function setCachedMe<T>(uid: string, me: T) {
  ensureActiveCacheUid(uid)
  meEntry = { value: me, fetchedAt: Date.now() }
}

export async function dedupeMe<T>(uid: string, fetcher: () => Promise<T>): Promise<T> {
  ensureActiveCacheUid(uid)
  const cached = getCachedMe<T>(uid)
  if (cached) return cached
  if (meInFlight) return meInFlight as Promise<T>
  const p = fetcher()
    .then((res) => {
      if (activeUid === uid && res) setCachedMe(uid, res)
      return res
    })
    .finally(() => {
      if (meInFlight === p) meInFlight = null
    })
  meInFlight = p
  return p
}

export async function readUnreadCached(uid: string, fetcher: () => Promise<number>): Promise<number> {
  ensureActiveCacheUid(uid)
  if (unreadEntry && Date.now() - unreadEntry.fetchedAt < UNREAD_TTL_MS) {
    return unreadEntry.value
  }
  if (unreadInFlight) return unreadInFlight
  const p = fetcher()
    .then((count) => {
      if (activeUid === uid) unreadEntry = { value: count, fetchedAt: Date.now() }
      return count
    })
    .finally(() => {
      if (unreadInFlight === p) unreadInFlight = null
    })
  unreadInFlight = p
  return p
}

export function setCachedUnread(uid: string, count: number) {
  ensureActiveCacheUid(uid)
  unreadEntry = { value: count, fetchedAt: Date.now() }
  if (meEntry?.value && typeof meEntry.value === 'object') {
    meEntry = { value: { ...meEntry.value, unread: count }, fetchedAt: Date.now() }
  }
}

export function invalidateUnreadCache(uid: string) {
  if (activeUid !== uid) return
  unreadEntry = null
  unreadInFlight = null
  meEntry = null
  tabCache.delete('notifications')
}

export function shouldTouchSession(uid: string): boolean {
  const now = Date.now()
  if (lastSessionTouchUid === uid && now - lastSessionTouchAt < SESSION_TOUCH_MS) {
    return false
  }
  lastSessionTouchUid = uid
  lastSessionTouchAt = now
  return true
}

export function shouldRunBgTick(uid: string, kind: string, minIntervalMs: number): boolean {
  ensureActiveCacheUid(uid)
  const now = Date.now()
  const prev = bgTickAt.get(kind) ?? 0
  if (now - prev < minIntervalMs) return false
  bgTickAt.set(kind, now)
  return true
}

export async function readThroughTab<T>(
  uid: string,
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>,
  opts?: { swr?: boolean },
): Promise<T> {
  if (typeof window === 'undefined') return fetcher()
  ensureActiveCacheUid(uid)
  const entry = tabCache.get(key)
  const now = Date.now()

  if (entry && now - entry.fetchedAt < ttlMs) {
    return entry.value as T
  }

  const runFetch = () => {
    const existing = tabInFlight.get(key)
    if (existing) return existing as Promise<T>
    const prevSerialized = entry ? safeSerialize(entry.value) : null
    const p = fetcher()
      .then((next) => {
        if (activeUid === uid) {
          tabCache.set(key, { value: next, fetchedAt: Date.now() })
          if (entry && opts?.swr !== false && prevSerialized !== safeSerialize(next)) {
            notifyRouteInvalidate()
          }
        }
        return next
      })
      .finally(() => {
        if (tabInFlight.get(key) === p) tabInFlight.delete(key)
      })
    tabInFlight.set(key, p)
    return p
  }

  // Stale-while-revalidate: serve cached tab data immediately and refresh silently in the background.
  if (entry && opts?.swr !== false) {
    void runFetch().catch(() => {})
    return entry.value as T
  }

  return runFetch()
}

export function invalidateUserCache(uid: string, prefixes?: string[]) {
  if (activeUid !== uid) return
  if (!prefixes || prefixes.length === 0) {
    userDocEntry = null
    userDocInFlight = null
    meEntry = null
    meInFlight = null
    unreadEntry = null
    unreadInFlight = null
    tabCache.clear()
    tabInFlight.clear()
    return
  }
  if (prefixes.includes('user') || prefixes.includes('portfolio')) {
    userDocEntry = null
    userDocInFlight = null
    meEntry = null
    meInFlight = null
  }
  if (prefixes.includes('notifications')) {
    unreadEntry = null
    unreadInFlight = null
  }
  for (const k of [...tabCache.keys()]) {
    if (prefixes.some((p) => k === p || k.startsWith(p))) {
      tabCache.delete(k)
      tabInFlight.delete(k)
    }
  }
}

export async function readCachedSettings(fetcher: () => Promise<Record<string, unknown>>): Promise<Record<string, unknown>> {
  if (typeof window === 'undefined') return fetcher()
  if (settingsEntry && Date.now() - settingsEntry.fetchedAt < CATALOG_TTL_MS) {
    return settingsEntry.value
  }
  if (settingsInFlight) return settingsInFlight
  const p = fetcher()
    .then((res) => {
      settingsEntry = { value: res, fetchedAt: Date.now() }
      return res
    })
    .finally(() => {
      if (settingsInFlight === p) settingsInFlight = null
    })
  settingsInFlight = p
  return p
}

export function setCachedSettingsSnapshot(val: Record<string, unknown>) {
  settingsEntry = { value: val, fetchedAt: Date.now() }
}

export function invalidateSettingsCache() {
  settingsEntry = null
  settingsInFlight = null
}

export async function readCachedPairs(fetcher: () => Promise<TradingPairDoc[]>): Promise<TradingPairDoc[]> {
  if (typeof window === 'undefined') return fetcher()
  if (pairsEntry && Date.now() - pairsEntry.fetchedAt < CATALOG_TTL_MS) {
    return pairsEntry.value
  }
  if (pairsInFlight) return pairsInFlight
  const p = fetcher()
    .then((res) => {
      pairsEntry = { value: res, fetchedAt: Date.now() }
      return res
    })
    .finally(() => {
      if (pairsInFlight === p) pairsInFlight = null
    })
  pairsInFlight = p
  return p
}

export function invalidatePairsCache() {
  pairsEntry = null
  pairsInFlight = null
}

export async function readCachedNftCollections(
  fetcher: () => Promise<NftCollectionDoc[]>,
): Promise<NftCollectionDoc[]> {
  if (typeof window === 'undefined') return fetcher()
  if (nftColsEntry && Date.now() - nftColsEntry.fetchedAt < 120_000) {
    return nftColsEntry.value
  }
  if (nftColsInFlight) return nftColsInFlight
  const p = fetcher()
    .then((res) => {
      nftColsEntry = { value: res, fetchedAt: Date.now() }
      return res
    })
    .finally(() => {
      if (nftColsInFlight === p) nftColsInFlight = null
    })
  nftColsInFlight = p
  return p
}

export async function readCachedNfts(fetcher: () => Promise<NftDoc[]>): Promise<NftDoc[]> {
  if (typeof window === 'undefined') return fetcher()
  if (nftsEntry && Date.now() - nftsEntry.fetchedAt < 120_000) {
    return nftsEntry.value
  }
  if (nftsInFlight) return nftsInFlight
  const p = fetcher()
    .then((res) => {
      nftsEntry = { value: res, fetchedAt: Date.now() }
      return res
    })
    .finally(() => {
      if (nftsInFlight === p) nftsInFlight = null
    })
  nftsInFlight = p
  return p
}

export function invalidateNftCache() {
  nftColsEntry = null
  nftColsInFlight = null
  nftsEntry = null
  nftsInFlight = null
  tabCache.delete('myNfts')
  tabInFlight.delete('myNfts')
}

export async function readCachedCampaigns(fetcher: () => Promise<CampaignDoc[]>): Promise<CampaignDoc[]> {
  if (typeof window === 'undefined') return fetcher()
  if (campaignsEntry && Date.now() - campaignsEntry.fetchedAt < 120_000) {
    return campaignsEntry.value
  }
  if (campaignsInFlight) return campaignsInFlight
  const p = fetcher()
    .then((res) => {
      campaignsEntry = { value: res, fetchedAt: Date.now() }
      return res
    })
    .finally(() => {
      if (campaignsInFlight === p) campaignsInFlight = null
    })
  campaignsInFlight = p
  return p
}

export function invalidateCampaignsCache() {
  campaignsEntry = null
  campaignsInFlight = null
}

// ---------- Non-blocking live market & rate caches ----------
export function seedLiveTickers(entries: Record<string, Partial<LiveTickerValue> & { price: number }>) {
  const now = Date.now()
  for (const [sym, t] of Object.entries(entries)) {
    const prev = tickerCache.get(sym)?.value
    tickerCache.set(sym, {
      fetchedAt: now,
      value: {
        symbol: sym,
        price: t.price,
        change24h: t.change24h ?? prev?.change24h ?? 0,
        high: t.high ?? prev?.high ?? t.price,
        low: t.low ?? prev?.low ?? t.price,
        volume: t.volume ?? prev?.volume ?? 0,
        quoteVolume: t.quoteVolume ?? prev?.quoteVolume ?? 0,
      },
    })
  }
}

export function getCachedTickersNonBlocking(
  symbols: string[],
  bgFetcher: (missingOrStale: string[]) => Promise<LiveTickerValue[]>,
): LiveTickerValue[] {
  const unique = [...new Set(symbols.filter(Boolean))]
  if (!unique.length) return []
  const now = Date.now()
  const out: LiveTickerValue[] = []
  const refresh: string[] = []
  let hadColdMiss = false

  for (const sym of unique) {
    const hit = tickerCache.get(sym)
    if (hit) {
      out.push(hit.value)
      if (now - hit.fetchedAt > 30_000) refresh.push(sym)
    } else {
      hadColdMiss = true
      refresh.push(sym)
    }
  }

  if (refresh.length && typeof window !== 'undefined') {
    const key = refresh.slice().sort().join(',')
    if (!tickerInFlight.has(key)) {
      const p = bgFetcher(refresh)
        .then((rows) => {
          const ts = Date.now()
          for (const r of rows) {
            tickerCache.set(r.symbol, { value: r, fetchedAt: ts })
          }
          if (hadColdMiss && rows.length) {
            tabCache.delete('portfolio')
            notifyRouteInvalidate()
          }
        })
        .catch(() => {})
        .finally(() => {
          tickerInFlight.delete(key)
        })
      tickerInFlight.set(key, p)
    }
  }

  return out
}

export function getCachedInrRateSnapshot(maxAgeMs = 60_000): { rate: number; live: boolean } | null {
  if (!inrRateEntry) return null
  if (Date.now() - inrRateEntry.fetchedAt > maxAgeMs) return null
  return { rate: inrRateEntry.rate, live: inrRateEntry.live }
}

export function getCachedInrRateNonBlocking(
  fallback: number,
  bgFetcher: () => Promise<{ rate: number; live: boolean }>,
): { rate: number; live: boolean } {
  const now = Date.now()
  if (inrRateEntry && now - inrRateEntry.fetchedAt < 60_000) {
    return { rate: inrRateEntry.rate, live: inrRateEntry.live }
  }
  if (typeof window !== 'undefined' && !inrRateInFlight) {
    const p = bgFetcher()
      .then((res) => {
        const changed = !inrRateEntry || inrRateEntry.rate !== res.rate || inrRateEntry.live !== res.live
        inrRateEntry = { rate: res.rate, live: res.live, fetchedAt: Date.now() }
        if (changed) {
          inrListeners.forEach((cb) => cb({ rate: res.rate, live: res.live }))
        }
        return res
      })
      .catch(() => ({ rate: fallback, live: false }))
      .finally(() => {
        inrRateInFlight = null
      })
    inrRateInFlight = p
  }
  return inrRateEntry ? { rate: inrRateEntry.rate, live: inrRateEntry.live } : { rate: fallback, live: false }
}

export function subscribeInrRate(cb: (v: { rate: number; live: boolean }) => void) {
  inrListeners.add(cb)
  return () => {
    inrListeners.delete(cb)
  }
}

export function getCachedMarketsSnapshot() {
  return marketsEntry?.value ?? null
}

export function setCachedMarketsSnapshot(rows: Array<TradingPairDoc & { ticker: LiveTickerValue | null }>) {
  marketsEntry = { value: rows, fetchedAt: Date.now() }
  const map: Record<string, LiveTickerValue> = {}
  for (const r of rows) {
    if (r.ticker) map[r.symbol] = { ...r.ticker, symbol: r.symbol }
  }
  seedLiveTickers(map)
  marketListeners.forEach((cb) => cb(rows))
}

export function readMarketsNonBlocking(
  fallbackPairs: TradingPairDoc[],
  fetcher: () => Promise<Array<TradingPairDoc & { ticker: LiveTickerValue | null }>>,
): Array<TradingPairDoc & { ticker: LiveTickerValue | null }> {
  const now = Date.now()
  if (marketsEntry && now - marketsEntry.fetchedAt < 60_000) {
    return marketsEntry.value
  }
  if (typeof window !== 'undefined' && !marketsInFlight) {
    const p = fetcher()
      .then((rows) => {
        if (rows.length) setCachedMarketsSnapshot(rows)
        return rows
      })
      .catch(() => marketsEntry?.value ?? [])
      .finally(() => {
        marketsInFlight = null
      })
    marketsInFlight = p
  }
  if (marketsEntry) return marketsEntry.value
  return fallbackPairs.map((p) => ({
    ...p,
    ticker: tickerCache.get(p.symbol)?.value ?? null,
  }))
}

export function subscribeMarketsSnapshot(cb: (rows: Array<TradingPairDoc & { ticker: LiveTickerValue | null }>) => void) {
  marketListeners.add(cb)
  return () => {
    marketListeners.delete(cb)
  }
}

export function getCachedTickerPrice(symbol: string): number | null {
  const sym = symbol.trim().toUpperCase()
  const direct = tickerCache.get(sym)?.value?.price
  if (direct && Number.isFinite(direct) && direct > 0) return direct
  const marketHit = marketsEntry?.value?.find((m) => m.symbol === sym)?.ticker?.price
  return marketHit && Number.isFinite(marketHit) && marketHit > 0 ? marketHit : null
}

export function getAiCachedSnapshot(uid: string | null) {
  const portfolio = uid && activeUid === uid ? (tabCache.get('portfolio')?.value as any) ?? null : null
  const collections = uid && activeUid === uid ? liveCollections : {}
  const markets = marketsEntry?.value ?? null
  const inr = inrRateEntry ? { rate: inrRateEntry.rate, live: inrRateEntry.live } : null
  const tickers: Record<string, LiveTickerValue> = {}
  for (const [k, v] of tickerCache.entries()) {
    tickers[k] = v.value
  }
  return { portfolio, collections, markets, inr, tickers }
}

function safeSerialize(val: unknown): string {
  try {
    return JSON.stringify(val)
  } catch {
    return String(Math.random())
  }
}
