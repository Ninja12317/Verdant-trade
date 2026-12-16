export type TradingMode = 'demo' | 'live'

export const TRADING_MODE_STORAGE_KEY = 'verdant_trading_mode'

export type BalanceUserLike = {
  balance?: number | null
  locked?: number | null
  balanceInr?: number | null
  lockedInr?: number | null
  demoBalance?: number | null
  emailVerified?: boolean | null
  isDemo?: boolean | null
}

export type HoldingLike = {
  id?: string | null
  asset: string
  qty: number
  avgCost?: number | null
  isDemo: boolean
}

export function isDemoMode(mode: TradingMode | boolean): boolean {
  return typeof mode === 'boolean' ? mode : mode === 'demo'
}

export function normalizeTradingMode(value: unknown, fallback: TradingMode = 'demo'): TradingMode {
  if (value === 'demo' || value === 'live') return value
  if (value === 'real') return 'live'
  if (value === true) return 'demo'
  if (value === false) return 'live'
  return fallback
}

export function defaultTradingModeForUser(user?: BalanceUserLike | null): TradingMode {
  if (!user) return 'demo'
  if (user.isDemo || !user.emailVerified || (Number(user.balance ?? 0) || 0) <= 0) {
    return 'demo'
  }
  return 'live'
}

export function getStoredTradingMode(fallback: TradingMode = 'demo'): TradingMode {
  if (typeof window === 'undefined') return fallback
  try {
    const raw = window.localStorage.getItem(TRADING_MODE_STORAGE_KEY)
    if (raw === 'demo' || raw === 'live') return raw
  } catch {
    // Ignore storage read failures in restricted contexts.
  }
  return fallback
}

export function setStoredTradingMode(mode: TradingMode): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(TRADING_MODE_STORAGE_KEY, mode)
  } catch {
    // Ignore storage write failures in restricted contexts.
  }
}

export function holdingDocId(asset: string, mode: TradingMode | boolean): string {
  const sym = String(asset || '').trim().toUpperCase()
  return `${isDemoMode(mode) ? 'demo' : 'real'}_${sym}`
}

export function getHolding(
  holdings: HoldingLike[] | null | undefined,
  asset: string,
  mode: TradingMode | boolean,
): HoldingLike | null {
  if (!holdings?.length) return null
  const demo = isDemoMode(mode)
  const sym = String(asset || '').trim().toUpperCase()
  if (!sym) return null
  const expectedId = holdingDocId(sym, demo)
  return (
    holdings.find((h) => h.id === expectedId) ??
    holdings.find((h) => String(h.asset || '').trim().toUpperCase() === sym && Boolean(h.isDemo) === demo) ??
    null
  )
}

/**
 * Single source of truth for spendable balances in both Demo Mode and Live Mode.
 * - Demo Mode: reads user.demoBalance for USDT and demo_{ASSET} holdings (INR is 0).
 * - Live Mode: reads user.balance / user.balanceInr and real_{ASSET} holdings.
 */
export function getAvailableBalance(
  user: BalanceUserLike | null | undefined,
  mode: TradingMode | boolean,
  asset = 'USDT',
  holdings: HoldingLike[] = [],
): number {
  if (!user) return 0
  const demo = isDemoMode(mode)
  const sym = String(asset || 'USDT').trim().toUpperCase()
  if (sym === 'USDT') {
    const raw = demo ? user.demoBalance : user.balance
    return Math.max(0, Number(raw ?? 0) || 0)
  }
  if (sym === 'INR') {
    if (demo) return 0
    return Math.max(0, Number(user.balanceInr ?? 0) || 0)
  }
  const match = getHolding(holdings, sym, demo)
  return Math.max(0, Number(match?.qty ?? 0) || 0)
}

export function validateTradeOrderBalance(opts: {
  user: BalanceUserLike | null | undefined
  mode: TradingMode | boolean
  side: 'buy' | 'sell'
  baseAsset: string
  qty: number
  price: number
  holdings: HoldingLike[]
  /** Percentage taker fee, e.g. 0.1 for 0.1%. */
  feeRatePct?: number
}):
  | { ok: true; asset: string; available: number; required: number }
  | { ok: false; asset: string; available: number; required: number; message: string } {
  const { user, mode, side, baseAsset, qty, price, holdings, feeRatePct = 0 } = opts
  const demo = isDemoMode(mode)
  const sym = side === 'buy' ? 'USDT' : String(baseAsset || '').trim().toUpperCase()
  const available = getAvailableBalance(user, demo, sym, holdings)
  const baseRequired = side === 'buy' ? +(qty * price * (1 + feeRatePct / 100)).toFixed(8) : +qty.toFixed(8)

  if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) {
    return {
      ok: false,
      asset: sym,
      available,
      required: 0,
      message: 'Enter a valid quantity and price.',
    }
  }
  if (available + 1e-8 < baseRequired) {
    const modeLabel = demo ? 'demo ' : ''
    return {
      ok: false,
      asset: sym,
      available,
      required: baseRequired,
      message: `Insufficient ${modeLabel}${sym} balance (available: ${available.toFixed(sym === 'USDT' ? 2 : 6)} ${sym})`,
    }
  }
  return { ok: true, asset: sym, available, required: baseRequired }
}

export function validateBotCapital(opts: {
  user: BalanceUserLike | null | undefined
  mode: TradingMode | boolean
  capital: number
}):
  | { ok: true; available: number; required: number }
  | { ok: false; available: number; required: number; message: string } {
  const { user, mode, capital } = opts
  const demo = isDemoMode(mode)
  const available = getAvailableBalance(user, demo, 'USDT')
  if (!Number.isFinite(capital) || capital < 50) {
    return { ok: false, available, required: 50, message: 'Minimum bot allocation is 50 USDT.' }
  }
  if (available + 1e-8 < capital) {
    const modeLabel = demo ? 'demo ' : ''
    return {
      ok: false,
      available,
      required: capital,
      message: `Insufficient ${modeLabel}USDT balance (available: ${available.toFixed(2)} USDT)`,
    }
  }
  return { ok: true, available, required: capital }
}
