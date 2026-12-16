import { useEffect, useRef, useState } from 'react'
import { DEFAULT_PAIRS } from './catalog'
import { getMarkets } from '../server/market'
import {
  getCachedInrRateNonBlocking,
  getCachedMarketsSnapshot,
  readMarketsNonBlocking,
  seedLiveTickers,
  setCachedMarketsSnapshot,
  subscribeInrRate,
  subscribeMarketsSnapshot,
} from './workspace-cache'

export type LiveTick = { price: number; change24h: number; high: number; low: number; volume: number; quoteVolume: number; at: number }
export type LiveMap = Record<string, LiveTick>

/**
 * Subscribes to Binance's public miniTicker stream for the given symbols and returns a live map of
 * symbol -> latest tick. Reconnects with backoff when the socket drops. Client-only (no-op during SSR).
 */
export function useLiveTickers(symbols: string[]): LiveMap {
  const [map, setMap] = useState<LiveMap>({})
  const key = symbols.slice().sort().join('/')
  useEffect(() => {
    if (!key || typeof WebSocket === 'undefined') return
    let ws: WebSocket | undefined; let dead = false; let retry = 0; let timer: ReturnType<typeof setTimeout> | undefined
    const pending: LiveMap = {}; let flush: ReturnType<typeof setTimeout> | undefined
    const connect = () => {
      if (dead) return
      const streams = key.split('/').map((s) => `${s.toLowerCase()}@miniTicker`).join('/')
      try { ws = new WebSocket(`wss://stream.binance.com:9443/stream?streams=${streams}`) } catch { return }
      ws.onopen = () => { retry = 0 }
      ws.onmessage = (e) => {
        try {
          const { data: d } = JSON.parse(e.data) as { data: { s: string; c: string; o: string; h: string; l: string; v: string; q: string; E: number } }
          pending[d.s] = { price: +d.c, change24h: ((+d.c - +d.o) / +d.o) * 100, high: +d.h, low: +d.l, volume: +d.v, quoteVolume: +d.q, at: d.E }
          // Batch UI updates to ~4 per second so dozens of pairs don't thrash React.
          if (!flush) flush = setTimeout(() => {
            flush = undefined
            seedLiveTickers(pending)
            setMap((m) => ({ ...m, ...pending }))
          }, 250)
        } catch {}
      }
      ws.onclose = () => { if (dead) return; retry++; timer = setTimeout(connect, Math.min(15000, 1000 * 2 ** Math.min(retry, 4))) }
      ws.onerror = () => ws?.close()
    }
    connect()
    return () => { dead = true; if (timer) clearTimeout(timer); if (flush) clearTimeout(flush); ws?.close() }
  }, [key])
  return map
}

export type LiveKline = { time: number; open: number; high: number; low: number; close: number; volume: number; closed: boolean }
/** Streams the forming candle for a symbol/interval so the chart's last bar moves in real time. */
export function useLiveKline(symbol: string, interval: string): LiveKline | null {
  const [k, setK] = useState<LiveKline | null>(null)
  const last = useRef<string>('')
  useEffect(() => {
    setK(null); last.current = ''
    if (typeof WebSocket === 'undefined') return
    let ws: WebSocket | undefined; let dead = false; let timer: ReturnType<typeof setTimeout> | undefined
    const connect = () => {
      if (dead) return
      try { ws = new WebSocket(`wss://stream.binance.com:9443/ws/${symbol.toLowerCase()}@kline_${interval}`) } catch { return }
      ws.onmessage = (e) => {
        try {
          const { k: d } = JSON.parse(e.data) as { k: { t: number; o: string; h: string; l: string; c: string; v: string; x: boolean } }
          const sig = `${d.t}:${d.c}:${d.h}:${d.l}:${d.v}`
          if (sig === last.current) return
          last.current = sig
          setK({ time: Math.floor(d.t / 1000), open: +d.o, high: +d.h, low: +d.l, close: +d.c, volume: +d.v, closed: d.x })
        } catch {}
      }
      ws.onclose = () => { if (!dead) timer = setTimeout(connect, 3000) }
      ws.onerror = () => ws?.close()
    }
    connect()
    return () => { dead = true; if (timer) clearTimeout(timer); ws?.close() }
  }, [symbol, interval])
  return k
}

/** Merges live ticks over server-fetched market rows so prices stay fresh without refetching. */
export function mergeLive<T extends { symbol: string; ticker: { price: number; change24h: number; high: number; low: number; volume: number; quoteVolume: number } | null }>(rows: T[], live: LiveMap): T[] {
  return rows.map((r) => { const t = live[r.symbol]; return t ? { ...r, ticker: { ...(r.ticker ?? {}), price: t.price, change24h: t.change24h, high: t.high, low: t.low, volume: t.volume, quoteVolume: t.quoteVolume } } : r })
}

export function getMarketsClient(opts?: { nonBlocking?: boolean }) {
  if (typeof window === 'undefined') {
    return getMarkets().catch(() => [])
  }
  if (opts?.nonBlocking) {
    return Promise.resolve(
      readMarketsNonBlocking(DEFAULT_PAIRS, () => getMarkets().catch(() => [])),
    )
  }
  const snap = getCachedMarketsSnapshot()
  if (snap) {
    return Promise.resolve(
      readMarketsNonBlocking(DEFAULT_PAIRS, () => getMarkets().catch(() => [])),
    )
  }
  return getMarkets()
    .then((rows) => {
      if (rows.length) setCachedMarketsSnapshot(rows)
      return rows
    })
    .catch(() => [])
}

export function useMarketsSnapshot<T extends { symbol: string; ticker: LiveTick | { price: number; change24h: number; high: number; low: number; volume: number; quoteVolume: number } | null }>(initial: T[]): T[] {
  const [rows, setRows] = useState<T[]>(initial)
  useEffect(() => {
    setRows(initial)
    return subscribeMarketsSnapshot((fresh) => setRows(fresh as unknown as T[]))
  }, [initial])
  return rows
}

export function useLiveInrQuote(initialRate: number, initialLive: boolean) {
  const [quote, setQuote] = useState({ rate: initialRate, live: initialLive })
  useEffect(() => {
    setQuote({ rate: initialRate, live: initialLive })
    return subscribeInrRate((next) => setQuote(next))
  }, [initialRate, initialLive])
  return quote
}

export function warmMarketCache(inrFallback = 86.5) {
  if (typeof window === 'undefined') return
  readMarketsNonBlocking(DEFAULT_PAIRS, () => getMarkets().catch(() => []))
  getCachedInrRateNonBlocking(inrFallback, async () => {
    const { getLiveInrRate } = await import('../server/market')
    return getLiveInrRate({ data: { fallback: inrFallback } }).catch(() => ({ rate: inrFallback, live: false }))
  })
}
