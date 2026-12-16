import { DEFAULT_PAIRS, type TradingPairDoc } from '../lib/catalog'

const BASES = ['https://data-api.binance.vision', 'https://api.binance.com']
const cache = new Map<string, { at: number; data: unknown }>()

export async function bget<T>(path: string, ttlMs: number): Promise<T> {
  const hit = cache.get(path)
  if (hit && Date.now() - hit.at < ttlMs) return hit.data as T
  let lastErr: unknown
  for (const b of BASES) {
    try {
      const r = await fetch(b + path, { signal: AbortSignal.timeout(6000) })
      if (!r.ok) throw new Error(`${r.status}`)
      const data = await r.json()
      cache.set(path, { at: Date.now(), data })
      return data as T
    } catch (e) {
      lastErr = e
    }
  }
  if (hit) return hit.data as T
  throw lastErr
}

export type Ticker = {
  symbol: string
  price: number
  change24h: number
  high: number
  low: number
  volume: number
  quoteVolume: number
}

export async function fetchTickers(symbols: string[]): Promise<Ticker[]> {
  if (!symbols.length) return []
  const raw = await bget<Array<Record<string, string>>>(
    `/api/v3/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(symbols))}`,
    5000,
  )
  return raw.map((r) => ({
    symbol: r.symbol,
    price: +r.lastPrice,
    change24h: +r.priceChangePercent,
    high: +r.highPrice,
    low: +r.lowPrice,
    volume: +r.volume,
    quoteVolume: +r.quoteVolume,
  }))
}

export async function fetchPrice(symbol: string) {
  const [t] = await fetchTickers([symbol])
  if (!t) throw new Error('No price')
  return t.price
}

export const listDefaultPairs = (): TradingPairDoc[] =>
  DEFAULT_PAIRS.filter((p) => p.enabled).sort((a, b) => a.sort - b.sort)

let inrCache: { at: number; rate: number } | null = null
export async function fetchInrRate(fallback: number): Promise<{ rate: number; live: boolean }> {
  if (inrCache && Date.now() - inrCache.at < 60000) return { rate: inrCache.rate, live: true }
  try {
    const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=tether&vs_currencies=inr', {
      signal: AbortSignal.timeout(5000),
    })
    if (!r.ok) throw new Error(String(r.status))
    const j = (await r.json()) as { tether?: { inr?: number } }
    const rate = j.tether?.inr
    if (rate && rate > 50 && rate < 200) {
      inrCache = { at: Date.now(), rate }
      return { rate, live: true }
    }
    throw new Error('bad rate')
  } catch {
    if (inrCache) return { rate: inrCache.rate, live: true }
    return { rate: fallback, live: false }
  }
}
