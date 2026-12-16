import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useLiveInrQuote } from './live'
import { DEFAULT_SETTINGS } from './catalog'

export type DisplayCurrency = 'INR' | 'USDT' | 'USD' | 'EUR' | 'GBP'

export const CURRENCY_STORAGE_KEY = 'verdant_display_currency'

export const DISPLAY_CURRENCIES: Array<{ id: DisplayCurrency; label: string; short: string; symbol: string }> = [
  { id: 'INR', label: 'INR (₹)', short: '₹ INR', symbol: '₹' },
  { id: 'USDT', label: 'USDT', short: 'USDT', symbol: 'USDT' },
  { id: 'USD', label: 'USD ($)', short: '$ USD', symbol: '$' },
  { id: 'EUR', label: 'EUR (€)', short: '€ EUR', symbol: '€' },
  { id: 'GBP', label: 'GBP (£)', short: '£ GBP', symbol: '£' },
]

const USD_PER_EUR = 1 / 0.92
const USD_PER_GBP = 1 / 0.79

export function convertCurrencyValue(
  amount: number,
  fromUnit: 'USDT' | 'INR',
  toCurrency: DisplayCurrency,
  inrPerUsdt: number,
): number {
  const safeRate = inrPerUsdt > 0 ? inrPerUsdt : Number(DEFAULT_SETTINGS.inr_per_usdt ?? 84)
  const n = Number(amount) || 0
  const inUsdt = fromUnit === 'INR' ? n / safeRate : n
  switch (toCurrency) {
    case 'INR':
      return fromUnit === 'INR' ? n : inUsdt * safeRate
    case 'USDT':
    case 'USD':
      return inUsdt
    case 'EUR':
      return inUsdt / USD_PER_EUR
    case 'GBP':
      return inUsdt / USD_PER_GBP
  }
}

export function formatDisplayMoney(
  convertedAmount: number,
  currency: DisplayCurrency,
  opts?: { decimals?: number; signed?: boolean },
): string {
  const n = Number(convertedAmount) || 0
  const abs = Math.abs(n)
  const d = opts?.decimals ?? (abs > 0 && abs < 1 ? 4 : 2)
  const sign = opts?.signed ? (n > 0 ? '+' : n < 0 ? '−' : '') : n < 0 ? '−' : ''
  const locale = currency === 'INR' ? 'en-IN' : 'en-US'
  const formatted = abs.toLocaleString(locale, {
    minimumFractionDigits: d,
    maximumFractionDigits: Math.max(d, abs > 0 && abs < 0.01 ? 6 : d),
  })
  switch (currency) {
    case 'INR':
      return `${sign}₹${formatted}`
    case 'USD':
      return `${sign}$${formatted}`
    case 'EUR':
      return `${sign}€${formatted}`
    case 'GBP':
      return `${sign}£${formatted}`
    case 'USDT':
      return `${sign}${formatted} USDT`
  }
}

type CurrencyContextValue = {
  currency: DisplayCurrency
  setCurrency: (c: DisplayCurrency) => void
  inrRate: number
  inrLive: boolean
  convert: (amount: number, fromUnit: 'USDT' | 'INR', override?: DisplayCurrency) => number
  format: (amount: number, fromUnit: 'USDT' | 'INR', opts?: { decimals?: number; signed?: boolean; override?: DisplayCurrency }) => string
  formatPrice: (priceUsdt: number) => string
}

const DEFAULT_FALLBACK_RATE = Number(DEFAULT_SETTINGS.inr_per_usdt ?? 84)

const CurrencyContext = createContext<CurrencyContextValue>({
  currency: 'INR',
  setCurrency: () => {},
  inrRate: DEFAULT_FALLBACK_RATE,
  inrLive: false,
  convert: (a, from) => convertCurrencyValue(a, from, 'INR', DEFAULT_FALLBACK_RATE),
  format: (a, from, opts) =>
    formatDisplayMoney(convertCurrencyValue(a, from, opts?.override ?? 'INR', DEFAULT_FALLBACK_RATE), opts?.override ?? 'INR', opts),
  formatPrice: (px) => formatDisplayMoney(convertCurrencyValue(px, 'USDT', 'INR', DEFAULT_FALLBACK_RATE), 'INR'),
})

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const [currency, setCurrencyState] = useState<DisplayCurrency>('INR')
  const quote = useLiveInrQuote(DEFAULT_FALLBACK_RATE, false)

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(CURRENCY_STORAGE_KEY)
      if (saved === 'INR' || saved === 'USDT' || saved === 'USD' || saved === 'EUR' || saved === 'GBP') {
        setCurrencyState(saved)
      }
    } catch {}
  }, [])

  const setCurrency = useCallback((next: DisplayCurrency) => {
    setCurrencyState(next)
    try {
      window.localStorage.setItem(CURRENCY_STORAGE_KEY, next)
    } catch {}
  }, [])

  const inrRate = quote.rate > 0 ? quote.rate : DEFAULT_FALLBACK_RATE

  const convert = useCallback(
    (amount: number, fromUnit: 'USDT' | 'INR', override?: DisplayCurrency) =>
      convertCurrencyValue(amount, fromUnit, override ?? currency, inrRate),
    [currency, inrRate],
  )

  const format = useCallback(
    (amount: number, fromUnit: 'USDT' | 'INR', opts?: { decimals?: number; signed?: boolean; override?: DisplayCurrency }) => {
      const target = opts?.override ?? currency
      const converted = convertCurrencyValue(amount, fromUnit, target, inrRate)
      return formatDisplayMoney(converted, target, opts)
    },
    [currency, inrRate],
  )

  const formatPrice = useCallback(
    (priceUsdt: number) => {
      const converted = convertCurrencyValue(priceUsdt, 'USDT', currency, inrRate)
      const decimals = converted >= 1000 ? 2 : converted >= 1 ? 2 : 4
      return formatDisplayMoney(converted, currency, { decimals })
    },
    [currency, inrRate],
  )

  const value = useMemo<CurrencyContextValue>(
    () => ({
      currency,
      setCurrency,
      inrRate,
      inrLive: quote.live,
      convert,
      format,
      formatPrice,
    }),
    [currency, setCurrency, inrRate, quote.live, convert, format, formatPrice],
  )

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>
}

export function useDisplayCurrency() {
  return useContext(CurrencyContext)
}

export function CurrencySwitcher({ compact = false }: { compact?: boolean }) {
  const { currency, setCurrency } = useDisplayCurrency()
  return (
    <select
      aria-label="Display currency"
      value={currency}
      onChange={(e) => setCurrency(e.target.value as DisplayCurrency)}
      className={
        compact
          ? 'input h-8 w-auto min-w-[76px] px-2 text-xs font-medium'
          : 'input h-8 w-auto min-w-[92px] px-2.5 text-xs font-medium'
      }
    >
      {DISPLAY_CURRENCIES.map((c) => (
        <option key={c.id} value={c.id}>
          {c.short}
        </option>
      ))}
    </select>
  )
}
