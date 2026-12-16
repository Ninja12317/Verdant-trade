export type VerdantAiMode = 'quick' | 'deep'

export const ALLOWED_AI_ROUTES = [
  '/dashboard',
  '/wallet',
  '/deposit',
  '/withdraw',
  '/history',
  '/trade',
  '/markets',
  '/bots',
  '/bounties',
  '/nft',
  '/my-nfts',
  '/rewards',
  '/referral',
  '/kyc',
  '/profile',
  '/notifications',
  '/help',
  '/about',
] as const

export type AllowedAiRoute = (typeof ALLOWED_AI_ROUTES)[number]

export type VerdantAiAction = {
  label: string
  to: AllowedAiRoute
  search?: Record<string, string | boolean>
  variant?: 'primary' | 'gold' | 'ghost'
}

export type VerdantMarketItem = {
  symbol: string
  base: string
  price: number
  change24h: number
  high?: number
  low?: number
  quoteVolume?: number
}

export type VerdantPortfolioSummary = {
  totalUsdt: number
  availableUsdt: number
  lockedUsdt: number
  availableInr: number
  lockedInr: number
  demoBalance: number
  investedUsdt: number
  unrealizedPnl: number
  realizedPnl: number
  tier: string
  points: number
  activeBots: number
  nftCount: number
  positions: Array<{ asset: string; qty: number; avgCost: number; price: number; value: number; unrealized: number }>
  recentTypes: string[]
}

export type VerdantAiContext = {
  pathname: string
  signedIn: boolean
  user?: {
    name: string
    emailVerified: boolean
    kycStatus: string
    twoFactorEnabled?: boolean
    tier: string
    role: string
  } | null
  activeSymbol?: string
  tradeDraft?: {
    symbol: string
    demo: boolean
    side: 'buy' | 'sell'
    type: 'market' | 'limit'
    qty: string
    limitPrice: string
    marketPrice: number
    feeRate: number
    quoteAvailable?: number
    baseAvailable?: number
    candleSummary?: { interval: string; close: number; high: number; low: number; changePct: number }
  }
  depositContext?: {
    rail: 'usdt' | 'inr'
    firstDepositDone?: boolean
    inrEnabled?: boolean
    pendingCount?: number
  }
  nftContext?: {
    id: number
    name: string
    collection: string
    rarity: string
    price: number
    floor: number
    listed: boolean
    feePct: number
  }
  inrQuote?: { rate: number; live: boolean }
  markets?: VerdantMarketItem[]
  portfolio?: VerdantPortfolioSummary | null
  workspace?: {
    mode: 'demo' | 'live'
    demoBalance: number
    liveBalance: number
    balanceInr: number
    openOrdersCount: number
    activeBotsCount: number
    holdings: Array<{ asset: string; qty: number; isDemo: boolean }>
    activeBots?: Array<{ name: string; pair: string; strategy: string; capital: number; pnl: number; isDemo: boolean }>
  }
  memory?: {
    preferredPairs?: string[]
    riskAppetite?: 'conservative' | 'balanced' | 'aggressive'
    tradingFocus?: 'demo' | 'live'
    currencyPref?: 'INR' | 'USDT' | 'both'
    responseStyle?: 'brief' | 'detailed'
    goals?: string[]
  }
  note?: string
}

const ACTION_OPEN = '[[ACTIONS]]'
const ACTION_CLOSE = '[[/ACTIONS]]'

export function stripPartialActionsBlock(raw: string): string {
  const openIdx = raw.indexOf(ACTION_OPEN)
  if (openIdx === -1) return raw
  return raw.slice(0, openIdx).trimEnd()
}

export function parseAiActions(raw: string): { text: string; actions: VerdantAiAction[] } {
  const openIdx = raw.indexOf(ACTION_OPEN)
  if (openIdx === -1) return { text: raw.trim(), actions: [] }

  const cleanText = raw.slice(0, openIdx).trim()
  const closeIdx = raw.indexOf(ACTION_CLOSE, openIdx)
  if (closeIdx === -1) return { text: cleanText, actions: [] }

  const jsonBody = raw.slice(openIdx + ACTION_OPEN.length, closeIdx).trim()
  try {
    const parsed = JSON.parse(jsonBody)
    if (!Array.isArray(parsed)) return { text: cleanText, actions: [] }
    const allowedSet = new Set<string>(ALLOWED_AI_ROUTES)
    const actions: VerdantAiAction[] = []
    for (const item of parsed.slice(0, 4)) {
      if (!item || typeof item !== 'object') continue
      const label = typeof item.label === 'string' ? item.label.trim().slice(0, 48) : ''
      const to = typeof item.to === 'string' ? item.to.trim() : ''
      if (!label || !allowedSet.has(to)) continue
      const variant =
        item.variant === 'primary' || item.variant === 'gold' || item.variant === 'ghost'
          ? item.variant
          : 'ghost'
      let search: Record<string, string | boolean> | undefined
      if (item.search && typeof item.search === 'object' && !Array.isArray(item.search)) {
        const cleanSearch: Record<string, string | boolean> = {}
        for (const [k, v] of Object.entries(item.search)) {
          if (typeof v === 'string' || typeof v === 'boolean') cleanSearch[k] = v
        }
        if (Object.keys(cleanSearch).length) search = cleanSearch
      }
      actions.push({ label, to: to as AllowedAiRoute, search, variant })
    }
    return { text: cleanText, actions }
  } catch {
    return { text: cleanText, actions: [] }
  }
}
