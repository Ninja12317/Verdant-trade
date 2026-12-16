import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { bget, fetchInrRate, fetchTickers, listDefaultPairs, type Ticker } from './binance'

export const getMarkets = createServerFn({ method: 'GET' }).handler(async () => {
  const pairs = listDefaultPairs()
  const tickers = await fetchTickers(pairs.map((p) => p.symbol)).catch(() => [] as Ticker[])
  return pairs.map((p) => ({ ...p, ticker: tickers.find((t) => t.symbol === p.symbol) ?? null }))
})

export const getLiveTickers = createServerFn({ method: 'GET' })
  .validator(z.object({ symbols: z.array(z.string().regex(/^[A-Z]{5,12}$/)).max(50) }))
  .handler(async ({ data }) => fetchTickers(data.symbols))

export const getLiveInrRate = createServerFn({ method: 'GET' })
  .validator(z.object({ fallback: z.number().positive() }))
  .handler(async ({ data }) => fetchInrRate(data.fallback))

export const getKlines = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      symbol: z.string().regex(/^[A-Z]{5,12}$/),
      interval: z.enum(['1m', '5m', '15m', '1h', '4h', '1d']),
      limit: z.number().int().min(10).max(500).default(300),
    }),
  )
  .handler(async ({ data }) => {
    const raw = await bget<Array<Array<string | number>>>(
      `/api/v3/klines?symbol=${data.symbol}&interval=${data.interval}&limit=${data.limit}`,
      15000,
    )
    return raw.map((k) => ({
      time: Math.floor(+k[0] / 1000),
      open: +k[1],
      high: +k[2],
      low: +k[3],
      close: +k[4],
      volume: +k[5],
    }))
  })

export const getDepth = createServerFn({ method: 'GET' })
  .validator(z.object({ symbol: z.string().regex(/^[A-Z]{5,12}$/) }))
  .handler(async ({ data }) => {
    const raw = await bget<{ bids: [string, string][]; asks: [string, string][] }>(
      `/api/v3/depth?symbol=${data.symbol}&limit=12`,
      2000,
    )
    return {
      bids: raw.bids.map(([p, q]) => [+p, +q] as [number, number]),
      asks: raw.asks.map(([p, q]) => [+p, +q] as [number, number]),
    }
  })

export const getRecentTrades = createServerFn({ method: 'GET' })
  .validator(z.object({ symbol: z.string().regex(/^[A-Z]{5,12}$/) }))
  .handler(async ({ data }) => {
    const raw = await bget<Array<{ price: string; qty: string; time: number; isBuyerMaker: boolean }>>(
      `/api/v3/trades?symbol=${data.symbol}&limit=20`,
      2000,
    )
    return raw.reverse().map((t) => ({ price: +t.price, qty: +t.qty, time: t.time, sell: t.isBuyerMaker }))
  })
