import type { VerdantAiAction } from './verdant-ai-types'

export type StoredChatMessage = {
  id: string
  role: 'user' | 'assistant'
  content: string
  actions?: VerdantAiAction[]
  error?: string
  at: number
}

export type VerdantAiMemory = {
  uid: string
  preferredPairs: string[]
  riskAppetite?: 'conservative' | 'balanced' | 'aggressive'
  tradingFocus?: 'demo' | 'live'
  currencyPref?: 'INR' | 'USDT' | 'both'
  responseStyle?: 'brief' | 'detailed'
  goals: string[]
  notes: string[]
  messages: StoredChatMessage[]
  sessionId: string
  updatedAt: number
}

const MEMORY_KEY_PREFIX = 'verdant_ai_memory_'
const MAX_MESSAGES = 24
const KNOWN_ASSETS = ['BTC', 'ETH', 'BNB', 'SOL', 'XRP', 'ADA', 'DOGE', 'AVAX', 'LINK', 'DOT', 'MATIC', 'LTC'] as const

export function aiMemoryStorageKey(uid: string): string {
  return `${MEMORY_KEY_PREFIX}${uid}`
}

export function makeAiSessionId(uid?: string | null): string {
  const cleanUid = uid ? uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18) : 'usr'
  return `verdant_${cleanUid}_${Date.now().toString(36)}`
}

export function createEmptyAiMemory(uid: string): VerdantAiMemory {
  return {
    uid,
    preferredPairs: [],
    goals: [],
    notes: [],
    messages: [],
    sessionId: makeAiSessionId(uid),
    updatedAt: Date.now(),
  }
}

export function loadAiMemory(uid: string | null | undefined): VerdantAiMemory | null {
  if (!uid || typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(aiMemoryStorageKey(uid))
    if (!raw) return createEmptyAiMemory(uid)
    const parsed = JSON.parse(raw) as Partial<VerdantAiMemory>
    return {
      uid,
      preferredPairs: Array.isArray(parsed.preferredPairs) ? parsed.preferredPairs.slice(0, 6) : [],
      riskAppetite: parsed.riskAppetite,
      tradingFocus: parsed.tradingFocus,
      currencyPref: parsed.currencyPref,
      responseStyle: parsed.responseStyle,
      goals: Array.isArray(parsed.goals) ? parsed.goals.slice(0, 6) : [],
      notes: Array.isArray(parsed.notes) ? parsed.notes.slice(0, 8) : [],
      messages: Array.isArray(parsed.messages) ? parsed.messages.slice(-MAX_MESSAGES) : [],
      sessionId: typeof parsed.sessionId === 'string' && parsed.sessionId.length >= 4 ? parsed.sessionId : makeAiSessionId(uid),
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    }
  } catch {
    return createEmptyAiMemory(uid)
  }
}

export function saveAiMemory(memory: VerdantAiMemory): void {
  if (!memory.uid || typeof window === 'undefined') return
  try {
    const trimmed: VerdantAiMemory = {
      ...memory,
      preferredPairs: memory.preferredPairs.slice(0, 6),
      goals: memory.goals.slice(0, 6),
      notes: memory.notes.slice(0, 8),
      messages: memory.messages.slice(-MAX_MESSAGES),
      updatedAt: Date.now(),
    }
    window.localStorage.setItem(aiMemoryStorageKey(memory.uid), JSON.stringify(trimmed))
  } catch {
    // Ignore quota or storage restrictions cleanly.
  }
}

export function clearAiMemory(uid: string | null | undefined): VerdantAiMemory | null {
  if (!uid) return null
  const fresh = createEmptyAiMemory(uid)
  saveAiMemory(fresh)
  return fresh
}

/**
 * Extracts lasting preferences/goals from a user message without calling external APIs or Firestore.
 */
export function extractPreferencesFromText(text: string, current: VerdantAiMemory): VerdantAiMemory {
  const lower = text.toLowerCase()
  const upper = text.toUpperCase()
  let changed = false
  const next: VerdantAiMemory = {
    ...current,
    preferredPairs: [...current.preferredPairs],
    goals: [...current.goals],
    notes: [...current.notes],
  }

  // Extract preferred pairs mentioned by ticker symbol.
  for (const asset of KNOWN_ASSETS) {
    const re = new RegExp(`\\b${asset}(USDT)?\\b`)
    if (re.test(upper)) {
      const sym = `${asset}USDT`
      if (!next.preferredPairs.includes(sym)) {
        next.preferredPairs = [sym, ...next.preferredPairs].slice(0, 6)
        changed = true
      }
    }
  }

  if (/\b(conservative|low risk|low-risk|capital preservation|safe)\b/.test(lower)) {
    next.riskAppetite = 'conservative'
    changed = true
  } else if (/\b(aggressive|high risk|high-risk|high return|volatile)\b/.test(lower)) {
    next.riskAppetite = 'aggressive'
    changed = true
  } else if (/\b(balanced|moderate)\b/.test(lower)) {
    next.riskAppetite = 'balanced'
    changed = true
  }

  if (/\b(demo mode|virtual usdt|practice account|paper trading|demo funds)\b/.test(lower)) {
    next.tradingFocus = 'demo'
    changed = true
  } else if (/\b(real funds|live mode|real money|live account)\b/.test(lower)) {
    next.tradingFocus = 'live'
    changed = true
  }

  if (/\b(inr|upi|rupee|rupees|bank transfer)\b/.test(lower)) {
    next.currencyPref = /\busdt\b/.test(lower) ? 'both' : 'INR'
    changed = true
  } else if (/\busdt\b/.test(lower) && !next.currencyPref) {
    next.currencyPref = 'USDT'
    changed = true
  }

  if (/\b(keep it short|be brief|short answer|concise|tldr|bullet points)\b/.test(lower)) {
    next.responseStyle = 'brief'
    changed = true
  } else if (/\b(detailed|deep dive|in-depth|step by step|comprehensive)\b/.test(lower)) {
    next.responseStyle = 'detailed'
    changed = true
  }

  const goalMatch = text.match(/(?:my goal is|i want to|i'd like to|i prefer|focus on|remember that)\s+([^.!?\n]{6,120})/i)
  if (goalMatch?.[1]) {
    const snippet = goalMatch[1].trim()
    if (snippet && !next.goals.some((g) => g.toLowerCase() === snippet.toLowerCase())) {
      next.goals = [snippet, ...next.goals].slice(0, 6)
      changed = true
    }
  }

  return changed ? { ...next, updatedAt: Date.now() } : current
}

/** Classifies whether a user question merits deep reasoning (`high`) or fast Q&A (`low`). */
export function inferReasoningMode(text: string): 'quick' | 'deep' {
  const lower = text.toLowerCase()
  if (
    /\b(analyze|analysis|compare|comparison|portfolio|allocation|risk check|risk review|strategy|strategies|bot|pnl|p&l|trend|technical|support|resistance|outlook|deep dive|breakdown|evaluate|summarize.*market)\b/.test(
      lower,
    )
  ) {
    return 'deep'
  }
  return 'quick'
}
