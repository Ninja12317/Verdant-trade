import { memo, useEffect, useId, useMemo, useRef } from 'react'
import { useTheme } from '../lib/theme'
import { fmt } from './ui'

export type Candle = { time: number; open: number; high: number; low: number; close: number; volume: number }

const chartPalette = (isLight: boolean) =>
  isLight
    ? {
        text: '#4a5952',
        grid: 'rgba(12, 20, 16, 0.06)',
        border: '#ced9d3',
        up: '#1c8f5f',
        down: '#c93846',
        volUp: 'rgba(28, 143, 95, 0.24)',
        volDown: 'rgba(201, 56, 70, 0.24)',
      }
    : {
        text: '#98a39e',
        grid: 'rgba(255, 255, 255, 0.04)',
        border: '#212826',
        up: '#2fab74',
        down: '#c9505a',
        volUp: 'rgba(47, 171, 116, 0.25)',
        volDown: 'rgba(201, 80, 90, 0.25)',
      }

const volBar = (d: Candle, pal: ReturnType<typeof chartPalette>) => ({
  time: d.time,
  value: d.volume,
  color: d.close >= d.open ? pal.volUp : pal.volDown,
})

/** Candlestick + volume chart. `live` is the forming candle from a stream; it is applied with series.update so the chart never resets. */
export const CandleChart = memo(function CandleChart({
  data,
  live,
  height = 420,
}: {
  data: Candle[]
  live?: Candle | null
  height?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const chartRef = useRef<any>(null)
  const series = useRef<{ s: any; v: any } | null>(null)
  const { isLight } = useTheme()
  const palRef = useRef(chartPalette(isLight))
  palRef.current = chartPalette(isLight)

  useEffect(() => {
    if (!ref.current || !data.length) return
    let chart: any
    let dead = false
    const pal = palRef.current
    import('lightweight-charts').then((lc) => {
      if (dead || !ref.current) return
      chart = lc.createChart(ref.current, {
        height,
        layout: { background: { color: 'transparent' }, textColor: pal.text, fontFamily: 'IBM Plex Mono' },
        grid: { vertLines: { color: pal.grid }, horzLines: { color: pal.grid } },
        rightPriceScale: { borderColor: pal.border },
        timeScale: { borderColor: pal.border, timeVisible: true },
        crosshair: { mode: 0 },
        autoSize: true,
      })
      const s = chart.addSeries(lc.CandlestickSeries, {
        upColor: pal.up,
        downColor: pal.down,
        borderVisible: false,
        wickUpColor: pal.up,
        wickDownColor: pal.down,
      })
      s.setData(data as any)
      const v = chart.addSeries(lc.HistogramSeries, { priceFormat: { type: 'volume' }, priceScaleId: 'vol' })
      chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } })
      v.setData(data.map((d) => volBar(d, pal)) as any)
      chart.timeScale().fitContent()
      chartRef.current = chart
      series.current = { s, v }
    })
    return () => {
      dead = true
      chartRef.current = null
      series.current = null
      chart?.remove()
    }
  }, [data, height])

  // Apply light/dark theme colors without recreating the active chart instance.
  useEffect(() => {
    const chart = chartRef.current
    const cur = series.current
    if (!chart || !cur) return
    const pal = chartPalette(isLight)
    try {
      chart.applyOptions({
        layout: { textColor: pal.text },
        grid: { vertLines: { color: pal.grid }, horzLines: { color: pal.grid } },
        rightPriceScale: { borderColor: pal.border },
        timeScale: { borderColor: pal.border },
      })
      cur.s.applyOptions({
        upColor: pal.up,
        downColor: pal.down,
        wickUpColor: pal.up,
        wickDownColor: pal.down,
      })
    } catch {}
  }, [isLight])

  useEffect(() => {
    const cur = series.current
    const last = data[data.length - 1]
    if (!cur || !live || !last || live.time < last.time) return
    try {
      cur.s.update({ time: live.time, open: live.open, high: live.high, low: live.low, close: live.close })
      cur.v.update(volBar(live, palRef.current))
    } catch {}
  }, [live, data])

  return <div ref={ref} style={{ height }} className="w-full" />
})

export const LineChart = memo(function LineChart({
  points,
  height = 220,
  color,
}: {
  points: Array<{ t: number; v: number }>
  height?: number
  color?: string
}) {
  const { isLight } = useTheme()
  const gradId = useId()
  const stroke = color ?? (isLight ? '#1c8f5f' : '#2fab74')

  const computed = useMemo(() => {
    if (points.length < 2) return null
    const w = 800
    const pad = 8
    const min = Math.min(...points.map((p) => p.v))
    const max = Math.max(...points.map((p) => p.v))
    const t0 = points[0].t
    const t1 = points[points.length - 1].t || t0 + 1
    const x = (t: number) => pad + ((t - t0) / Math.max(1, t1 - t0)) * (w - pad * 2)
    const y = (v: number) => height - pad - ((v - min) / Math.max(1e-9, max - min)) * (height - pad * 2 - 20)
    const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join(' ')
    const last = points[points.length - 1]
    const first = points[0]
    return { w, d, lx: x(last.t), ly: y(last.v), fx: x(first.t), last, first, up: last.v >= first.v }
  }, [points, height])

  if (!computed) {
    return (
      <div style={{ height }} className="grid place-items-center text-xs text-ink-500">
        Not enough history yet. Activity on your account will draw the curve.
      </div>
    )
  }

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${computed.w} ${height}`} className="w-full" preserveAspectRatio="none">
        <defs>
          <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={stroke} stopOpacity=".28" />
            <stop offset="1" stopColor={stroke} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${computed.d} L${computed.lx} ${height} L${computed.fx} ${height} Z`} fill={`url(#${gradId})`} />
        <path d={computed.d} fill="none" stroke={stroke} strokeWidth="2" vectorEffect="non-scaling-stroke" />
        <circle cx={computed.lx} cy={computed.ly} r="4" fill={stroke} />
      </svg>
      <div className="absolute right-2 top-1 text-xs">
        <span className="num text-ink-300">{fmt(computed.last.v)}</span>{' '}
        <span className={computed.up ? 'text-em-400' : 'text-rose-400'}>
          {computed.up ? '▲' : '▼'} {fmt(Math.abs(computed.last.v - computed.first.v))}
        </span>
      </div>
    </div>
  )
})

export const Spark = memo(function Spark({ values, up }: { values: number[]; up: boolean }) {
  const { isLight } = useTheme()
  if (values.length < 2) return null
  const min = Math.min(...values)
  const max = Math.max(...values)
  const pts = values
    .map((v, i) => `${(i / (values.length - 1)) * 100},${30 - ((v - min) / Math.max(1e-9, max - min)) * 28}`)
    .join(' ')
  const stroke = up ? (isLight ? '#1c8f5f' : '#2fab74') : isLight ? '#c93846' : '#c9505a'
  return (
    <svg viewBox="0 0 100 32" className="h-8 w-24" preserveAspectRatio="none">
      <polyline points={pts} fill="none" stroke={stroke} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  )
})

export const Bars = memo(function Bars({
  rows,
  keys,
  colors,
}: {
  rows: Array<Record<string, any>>
  keys: [string, string]
  colors: [string, string]
}) {
  const max = useMemo(() => Math.max(1, ...rows.flatMap((r) => keys.map((k) => +r[k] || 0))), [rows, keys])
  return (
    <div className="flex h-40 items-end gap-1">
      {rows.map((r, i) => (
        <div key={i} className="flex flex-1 items-end gap-px" title={`${r.d}: ${fmt(r[keys[0]])} / ${fmt(r[keys[1]])}`}>
          {keys.map((k, j) => (
            <div
              key={k}
              className="flex-1 rounded-t-sm"
              style={{ height: `${Math.max(2, ((+r[k] || 0) / max) * 100)}%`, background: colors[j] }}
            />
          ))}
        </div>
      ))}
    </div>
  )
})
