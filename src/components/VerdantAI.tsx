import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useRouter, useRouterState } from '@tanstack/react-router'
import { Sparkles, X, Send, RotateCcw, Trash2, ArrowRight, Square, Brain } from 'lucide-react'
import { cx } from './ui'
import { useAuth } from '../lib/auth'
import { auth } from '../lib/firebase'
import { useWorkspace } from '../lib/workspace-store'
import { getAiCachedSnapshot } from '../lib/workspace-cache'
import {
  clearAiMemory,
  createEmptyAiMemory,
  extractPreferencesFromText,
  inferReasoningMode,
  loadAiMemory,
  makeAiSessionId,
  saveAiMemory,
  type StoredChatMessage,
  type VerdantAiMemory,
} from '../lib/verdant-ai-memory'
import {
  parseAiActions,
  stripPartialActionsBlock,
  type VerdantAiAction,
  type VerdantAiContext,
  type VerdantAiMode,
} from '../lib/verdant-ai-types'

export type ChatMessage = StoredChatMessage

type OpenOptions = {
  mode?: VerdantAiMode
  autoSend?: boolean
}

type VerdantAIContextValue = {
  isOpen: boolean
  mode: VerdantAiMode
  setMode: (mode: VerdantAiMode) => void
  streaming: boolean
  messages: ChatMessage[]
  memory: VerdantAiMemory | null
  open: () => void
  close: () => void
  toggle: () => void
  resetChat: () => void
  clearMemoryAndChat: () => void
  sendPrompt: (prompt: string, extraContext?: Partial<VerdantAiContext>, modeOverride?: VerdantAiMode) => Promise<void>
  openVerdantAI: (prompt?: string, extraContext?: Partial<VerdantAiContext>, options?: OpenOptions) => void
  setPageContext: (ctx: Partial<VerdantAiContext> | null) => void
  enabled: boolean
}

const VerdantAICtx = createContext<VerdantAIContextValue | null>(null)

export function useVerdantAI() {
  const ctx = useContext(VerdantAICtx)
  if (!ctx) throw new Error('useVerdantAI must be used inside VerdantAIProvider')
  return ctx
}

/** Publishes current screen state (selected asset, trade ticket draft, NFT view) into Verdant AI context. */
export function useVerdantPageContext(ctx: Partial<VerdantAiContext>) {
  const { setPageContext } = useVerdantAI()
  const serialized = JSON.stringify(ctx)
  useEffect(() => {
    setPageContext(ctx)
    return () => setPageContext(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serialized, setPageContext])
}

function toPortfolioSummary(raw: any): VerdantAiContext['portfolio'] {
  if (!raw) return null
  return {
    totalUsdt: Number(raw.total ?? 0),
    availableUsdt: Number(raw.available ?? 0),
    lockedUsdt: Number(raw.locked ?? 0),
    availableInr: Number(raw.availableInr ?? 0),
    lockedInr: Number(raw.lockedInr ?? 0),
    demoBalance: Number(raw.demoBalance ?? 0),
    investedUsdt: Number(raw.invested ?? 0),
    unrealizedPnl: Array.isArray(raw.positions)
      ? raw.positions.reduce((a: number, x: any) => a + Number(x.unrealized ?? 0), 0)
      : 0,
    realizedPnl: Number(raw.realized ?? 0),
    tier: String(raw.tier ?? 'Standard'),
    points: Number(raw.points ?? 0),
    activeBots: Number(raw.activeBots ?? 0),
    nftCount: Number(raw.nftCount ?? 0),
    positions: Array.isArray(raw.positions)
      ? raw.positions.slice(0, 12).map((x: any) => ({
          asset: String(x.asset),
          qty: Number(x.qty ?? 0),
          avgCost: Number(x.avgCost ?? 0),
          price: Number(x.price ?? 0),
          value: Number(x.value ?? 0),
          unrealized: Number(x.unrealized ?? 0),
        }))
      : [],
    recentTypes: Array.isArray(raw.recent) ? raw.recent.slice(0, 5).map((r: any) => String(r.type)) : [],
  }
}

export function VerdantAIProvider({ children }: { children: ReactNode }) {
  const router = useRouter()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const { firebaseUser, profile } = useAuth()
  const ws = useWorkspace()

  const uid = firebaseUser?.uid ?? null
  const isWorkspaceEligible = Boolean(
    uid && profile && pathname !== '/' && pathname !== '/login' && pathname !== '/register',
  )

  const [isOpen, setIsOpen] = useState(false)
  const [mode, setMode] = useState<VerdantAiMode>('quick')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [memory, setMemory] = useState<VerdantAiMemory | null>(null)
  const [draft, setDraft] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [sessionId, setSessionId] = useState<string>(() => makeAiSessionId(uid))
  const [pageContext, setPageContextState] = useState<Partial<VerdantAiContext> | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const hydratedUidRef = useRef<string | null>(null)

  const setPageContext = useCallback((ctx: Partial<VerdantAiContext> | null) => {
    setPageContextState(ctx)
  }, [])

  const open = useCallback(() => setIsOpen(true), [])
  const close = useCallback(() => setIsOpen(false), [])
  const toggle = useCallback(() => setIsOpen((v) => !v), [])

  // Load per-user memory + conversation history cleanly on sign-in, and clear active state on sign-out.
  useEffect(() => {
    if (!uid || !profile) {
      abortRef.current?.abort()
      abortRef.current = null
      hydratedUidRef.current = null
      setStreaming(false)
      setIsOpen(false)
      setMessages([])
      setMemory(null)
      setDraft('')
      setSessionId(makeAiSessionId(null))
      return
    }

    if (hydratedUidRef.current !== uid) {
      hydratedUidRef.current = uid
      const stored = loadAiMemory(uid) ?? createEmptyAiMemory(uid)
      setMemory(stored)
      setMessages(stored.messages)
      setSessionId(stored.sessionId)
    }

    if (!isWorkspaceEligible) {
      setIsOpen(false)
    }
  }, [uid, profile, isWorkspaceEligible])

  // Persist memory + chat history to localStorage whenever idle updates settle (Spark-safe, zero Firestore writes).
  useEffect(() => {
    if (!uid || !memory || streaming) return
    saveAiMemory({ ...memory, uid, messages, sessionId })
  }, [uid, memory, messages, sessionId, streaming])

  const resetChat = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    const nextSid = makeAiSessionId(uid)
    setStreaming(false)
    setMessages([])
    setSessionId(nextSid)
    if (uid && memory) {
      const updated = { ...memory, messages: [], sessionId: nextSid, updatedAt: Date.now() }
      setMemory(updated)
      saveAiMemory(updated)
    }
  }, [uid, memory])

  const clearMemoryAndChat = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setStreaming(false)
    setMessages([])
    if (uid) {
      const fresh = clearAiMemory(uid) ?? createEmptyAiMemory(uid)
      setMemory(fresh)
      setSessionId(fresh.sessionId)
    } else {
      setMemory(null)
      setSessionId(makeAiSessionId(null))
    }
  }, [uid])

  // Keyboard shortcuts: Cmd/Ctrl + K or Cmd/Ctrl + J toggles Verdant AI; Escape closes when open (signed-in workspace only).
  useEffect(() => {
    if (!isWorkspaceEligible) return
    const onKeyDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase()
      if ((e.metaKey || e.ctrlKey) && (k === 'k' || k === 'j')) {
        e.preventDefault()
        setIsOpen((v) => !v)
        return
      }
      if (e.key === 'Escape' && isOpen) {
        setIsOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, isWorkspaceEligible])

  const buildContextPayload = useCallback(
    (extra?: Partial<VerdantAiContext>, memOverride?: VerdantAiMemory | null): VerdantAiContext => {
      const snap = getAiCachedSnapshot(profile?.uid ?? null)
      const activeMem = memOverride ?? memory
      const marketsFromSnap = snap.markets
        ? snap.markets
            .filter((m) => m.ticker)
            .map((m) => ({
              symbol: m.symbol,
              base: m.base,
              price: m.ticker!.price,
              change24h: m.ticker!.change24h,
              high: m.ticker!.high,
              low: m.ticker!.low,
              quoteVolume: m.ticker!.quoteVolume,
            }))
        : Object.values(snap.tickers).map((t) => ({
            symbol: t.symbol,
            base: t.symbol.replace('USDT', ''),
            price: t.price,
            change24h: t.change24h,
            high: t.high,
            low: t.low,
            quoteVolume: t.quoteVolume,
          }))

      return {
        pathname,
        signedIn: Boolean(profile),
        user: profile
          ? {
              name: profile.name,
              emailVerified: profile.emailVerified,
              kycStatus: profile.kycStatus,
              twoFactorEnabled: profile.twoFactorEnabled,
              tier: ws.userDoc?.tier ?? profile.tier,
              role: profile.role,
            }
          : null,
        workspace: ws.userDoc
          ? {
              mode: ws.tradingMode,
              demoBalance: ws.getBalance('USDT', 'demo'),
              liveBalance: ws.getBalance('USDT', 'live'),
              balanceInr: ws.getBalance('INR', 'live'),
              openOrdersCount: ws.orders.filter((o) => o.status === 'open').length,
              activeBotsCount: ws.bots.filter((b) => b.status !== 'stopped').length,
              holdings: ws.holdings
                .filter((h) => h.qty > 0)
                .slice(0, 12)
                .map((h) => ({ asset: h.asset, qty: h.qty, isDemo: h.isDemo })),
              activeBots: ws.bots
                .filter((b) => b.status !== 'stopped')
                .slice(0, 6)
                .map((b) => ({
                  name: b.name,
                  pair: b.pair,
                  strategy: b.strategy,
                  capital: b.capital,
                  pnl: b.pnl,
                  isDemo: b.isDemo,
                })),
            }
          : undefined,
        memory: activeMem
          ? {
              preferredPairs: activeMem.preferredPairs,
              riskAppetite: activeMem.riskAppetite,
              tradingFocus: activeMem.tradingFocus,
              currencyPref: activeMem.currencyPref,
              responseStyle: activeMem.responseStyle,
              goals: activeMem.goals,
            }
          : undefined,
        inrQuote: snap.inr ?? undefined,
        markets: marketsFromSnap.length ? marketsFromSnap : undefined,
        portfolio: toPortfolioSummary(snap.portfolio),
        ...pageContext,
        ...extra,
      }
    },
    [memory, pageContext, pathname, profile, ws],
  )

  const sendPrompt = useCallback(
    async (promptText: string, extraContext?: Partial<VerdantAiContext>, modeOverride?: VerdantAiMode) => {
      const text = promptText.trim()
      if (!text || streaming || !isWorkspaceEligible || !uid) return
      const idToken = await auth.currentUser?.getIdToken().catch(() => null)
      if (!idToken) return

      // Auto-escalate to deep reasoning on market/portfolio/risk analysis queries.
      const effectiveMode: VerdantAiMode = modeOverride ?? (mode === 'deep' ? 'deep' : inferReasoningMode(text))

      const baseMem = memory ?? createEmptyAiMemory(uid)
      const nextMem = extractPreferencesFromText(text, baseMem)
      setMemory(nextMem)

      const userMsg: ChatMessage = {
        id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        content: text,
        at: Date.now(),
      }
      const assistantId = `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      const placeholder: ChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        at: Date.now(),
      }

      const historyPayload = [...messages.slice(-14), userMsg]
        .filter((m) => m.content.trim().length > 0 && !m.error)
        .map((m) => ({
          role: m.role,
          content: m.content,
        }))

      const nextList = [...messages, userMsg, placeholder]
      setMessages(nextList)
      saveAiMemory({ ...nextMem, messages: nextList, sessionId })
      setDraft('')
      setStreaming(true)

      const controller = new AbortController()
      abortRef.current = controller
      let rawAccum = ''

      try {
        const res = await fetch('/api/verdant-ai', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          signal: controller.signal,
          body: JSON.stringify({
            messages: historyPayload,
            mode: effectiveMode,
            sessionId,
            context: buildContextPayload(extraContext, nextMem),
          }),
        })

        if (!res.ok) {
          const errJson = (await res.json().catch(() => null)) as { error?: string } | null
          const errText = errJson?.error || `Unable to complete request (${res.status}).`
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, error: errText, content: errText } : m)),
          )
          return
        }

        const reader = res.body?.getReader()
        if (!reader) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId ? { ...m, error: 'Empty response stream', content: 'No response received.' } : m,
            ),
          )
          return
        }

        const decoder = new TextDecoder()
        let buffer = ''

        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const events = buffer.split('\n\n')
          buffer = events.pop() ?? ''

          for (const evt of events) {
            for (const line of evt.split('\n')) {
              if (!line.startsWith('data: ')) continue
              const jsonStr = line.slice(6).trim()
              if (!jsonStr) continue
              try {
                const payload = JSON.parse(jsonStr) as { delta?: string; done?: boolean; error?: string; ready?: boolean }
                if (payload.error) {
                  setMessages((prev) =>
                    prev.map((m) =>
                      m.id === assistantId ? { ...m, error: payload.error, content: m.content || payload.error! } : m,
                    ),
                  )
                }
                if (payload.delta) {
                  rawAccum += payload.delta
                  const visible = stripPartialActionsBlock(rawAccum)
                  setMessages((prev) =>
                    prev.map((m) => (m.id === assistantId ? { ...m, content: visible } : m)),
                  )
                }
              } catch {}
            }
          }
        }

        const parsed = parseAiActions(rawAccum)
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: parsed.text || m.content || (m.error ? m.error : 'No response generated.'),
                  actions: parsed.actions,
                }
              : m,
          ),
        )
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return
        const msg = err instanceof Error ? err.message : 'Unable to connect to Verdant AI.'
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantId ? { ...m, error: msg, content: msg } : m)),
        )
      } finally {
        if (abortRef.current === controller) abortRef.current = null
        setStreaming(false)
      }
    },
    [buildContextPayload, isWorkspaceEligible, memory, messages, mode, sessionId, streaming, uid],
  )

  const openVerdantAI = useCallback(
    (prompt?: string, extraContext?: Partial<VerdantAiContext>, options?: OpenOptions) => {
      if (!isWorkspaceEligible) return
      if (options?.mode) setMode(options.mode)
      setIsOpen(true)
      if (prompt) {
        if (options?.autoSend && !streaming) {
          void sendPrompt(prompt, extraContext, options.mode)
        } else {
          setDraft(prompt)
        }
      }
    },
    [isWorkspaceEligible, sendPrompt, streaming],
  )

  const value = useMemo<VerdantAIContextValue>(
    () => ({
      isOpen,
      mode,
      setMode,
      streaming,
      messages,
      memory,
      open,
      close,
      toggle,
      resetChat,
      clearMemoryAndChat,
      sendPrompt,
      openVerdantAI,
      setPageContext,
      enabled: isWorkspaceEligible,
    }),
    [
      clearMemoryAndChat,
      close,
      isOpen,
      isWorkspaceEligible,
      memory,
      messages,
      mode,
      open,
      openVerdantAI,
      resetChat,
      sendPrompt,
      setPageContext,
      streaming,
      toggle,
    ],
  )

  return (
    <VerdantAICtx.Provider value={value}>
      {children}
      {isWorkspaceEligible && (
        <>
          <VerdantAIDrawer
            draft={draft}
            setDraft={setDraft}
            onStop={() => {
              abortRef.current?.abort()
              abortRef.current = null
              setStreaming(false)
            }}
            onNavigate={(a) => {
              void router.navigate({ to: a.to as never, search: (a.search ?? {}) as never })
              if (typeof window !== 'undefined' && window.innerWidth < 768) {
                setIsOpen(false)
              }
            }}
            activeContext={pageContext}
            pathname={pathname}
          />
          {!isOpen && (
            <button
              type="button"
              onClick={open}
              aria-label="Open Verdant AI"
              className="glass fixed bottom-4 right-4 z-40 flex h-11 w-11 items-center justify-center gap-2 rounded-full border border-em-500/40 text-xs font-medium text-ink-100 shadow-xl transition hover:border-em-500/70 hover:text-em-300 sm:bottom-5 sm:right-5 sm:h-10 sm:w-auto sm:border-ink-700 sm:px-3.5"
            >
              <Sparkles size={16} className="text-em-400 sm:h-[14px] sm:w-[14px]" />
              <span className="hidden sm:inline">Verdant AI</span>
              <kbd className="hidden rounded border border-ink-700 bg-ink-900 px-1.5 py-0.5 text-[10px] text-ink-400 sm:inline">
                ⌘K
              </kbd>
            </button>
          )}
        </>
      )}
    </VerdantAICtx.Provider>
  )
}

function getDynamicSuggestions(pathname: string, activeContext: Partial<VerdantAiContext> | null) {
  const sym = activeContext?.activeSymbol || activeContext?.tradeDraft?.symbol || 'BTCUSDT'
  if (pathname.startsWith('/dashboard')) {
    return [
      { label: 'What should my next step be?', mode: 'quick' as const },
      { label: "Summarize today's market", mode: 'deep' as const },
      { label: 'Review my portfolio & P&L', mode: 'deep' as const },
      { label: 'How does Verdant work?', mode: 'quick' as const },
    ]
  }
  if (pathname.startsWith('/trade')) {
    return [
      { label: `Analyze ${sym}'s trend`, mode: 'deep' as const },
      { label: 'Check order draft & risk', mode: 'deep' as const },
      { label: 'Market vs Limit & fees', mode: 'quick' as const },
      { label: 'How does Verdant work?', mode: 'quick' as const },
    ]
  }
  if (pathname.startsWith('/markets')) {
    return [
      { label: 'Analyze top market movers', mode: 'deep' as const },
      { label: 'Compare BTC vs ETH trend', mode: 'deep' as const },
      { label: 'How does spot trading work?', mode: 'quick' as const },
    ]
  }
  if (pathname.startsWith('/wallet')) {
    return [
      { label: 'Check my allocation & risk', mode: 'deep' as const },
      { label: 'Explain INR to USDT conversion', mode: 'quick' as const },
      { label: 'How does Verdant work?', mode: 'quick' as const },
    ]
  }
  if (pathname.startsWith('/deposit') || pathname.startsWith('/withdraw')) {
    return [
      { label: 'How do INR deposits & USDT conversion work?', mode: 'quick' as const },
      { label: 'Explain INR welcome bonus & payouts', mode: 'quick' as const },
      { label: 'Check withdrawal requirements', mode: 'quick' as const },
    ]
  }
  if (pathname.startsWith('/nft')) {
    return [
      { label: 'Explain NFT fees & collections', mode: 'quick' as const },
      { label: 'Analyze collection floor trends', mode: 'deep' as const },
      { label: 'How does Verdant work?', mode: 'quick' as const },
    ]
  }
  return [
    { label: 'What should my next step be?', mode: 'quick' as const },
    { label: 'Summarize live crypto markets', mode: 'deep' as const },
    { label: 'How does Verdant work?', mode: 'quick' as const },
  ]
}

function renderFormattedText(text: string) {
  const lines = text.split('\n')
  return lines.map((line, i) => {
    const trimmed = line.trim()
    if (!trimmed) return <div key={i} className="h-2" />
    if (trimmed.startsWith('### ') || trimmed.startsWith('## ')) {
      return (
        <div key={i} className="mt-2 font-semibold text-ink-100">
          {renderInline(trimmed.replace(/^#{2,3}\s+/, ''))}
        </div>
      )
    }
    const isBullet = /^[-*•]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)
    if (isBullet) {
      return (
        <div key={i} className="flex gap-2 pl-1">
          <span className="text-em-400">·</span>
          <span className="flex-1">{renderInline(trimmed.replace(/^([-*•]|\d+\.)\s+/, ''))}</span>
        </div>
      )
    }
    return <p key={i}>{renderInline(line)}</p>
  })
}

function renderInline(line: string) {
  const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
  return parts.map((p, idx) => {
    if (p.startsWith('**') && p.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold text-ink-100">
          {p.slice(2, -2)}
        </strong>
      )
    }
    if (p.startsWith('`') && p.endsWith('`')) {
      return (
        <code key={idx} className="num rounded bg-ink-800 px-1 py-0.5 text-[11px] text-em-300">
          {p.slice(1, -1)}
        </code>
      )
    }
    return <span key={idx}>{p}</span>
  })
}

function formatMemoryBadges(memory: VerdantAiMemory | null): string[] {
  if (!memory) return []
  const badges: string[] = []
  if (memory.preferredPairs.length) badges.push(memory.preferredPairs.slice(0, 3).map((p) => p.replace('USDT', '')).join(' · '))
  if (memory.riskAppetite) badges.push(`${memory.riskAppetite} risk`)
  if (memory.tradingFocus) badges.push(`${memory.tradingFocus} focus`)
  if (memory.currencyPref) badges.push(memory.currencyPref === 'both' ? 'INR + USDT' : memory.currencyPref)
  if (memory.responseStyle) badges.push(`${memory.responseStyle} style`)
  return badges
}

function VerdantAIDrawer({
  draft,
  setDraft,
  onStop,
  onNavigate,
  activeContext,
  pathname,
}: {
  draft: string
  setDraft: (v: string) => void
  onStop: () => void
  onNavigate: (a: VerdantAiAction) => void
  activeContext: Partial<VerdantAiContext> | null
  pathname: string
}) {
  const { isOpen, close, mode, setMode, messages, memory, streaming, sendPrompt, resetChat, clearMemoryAndChat } =
    useVerdantAI()
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 60)
    }
  }, [isOpen])

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [messages, streaming, isOpen])

  if (!isOpen) return null

  const contextBadge = activeContext?.activeSymbol
    ? `${pathname} · ${activeContext.activeSymbol}`
    : pathname === '/dashboard'
      ? 'Overview'
      : pathname
  const suggestions = getDynamicSuggestions(pathname, activeContext)
  const memoryBadges = formatMemoryBadges(memory)
  const hasMemory = memoryBadges.length > 0 || (memory?.goals.length ?? 0) > 0

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Verdant AI assistant">
      <div className="backdrop-scrim fade-enter fixed inset-0 backdrop-blur-[2px]" onClick={close} aria-hidden="true" />
      <aside className="relative z-10 flex h-dvh w-full flex-col border-l border-ink-800 bg-ink-850 shadow-2xl sm:w-[440px]">
        {/* Header */}
        <header className="flex items-center justify-between gap-2 border-b border-ink-800 bg-ink-900/70 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-em-600/40 bg-em-900 text-em-300">
              <Sparkles size={15} />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-ink-100">Verdant AI</span>
                <span className="pill truncate bg-ink-800 text-em-300">{contextBadge}</span>
              </div>
              <div className="truncate text-[11px] text-ink-400">Personalized workspace guidance · Never auto-executes</div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={resetChat}
              title="New chat"
              aria-label="New chat"
              className="rounded-lg p-1.5 text-ink-400 hover:bg-ink-800 hover:text-ink-100"
            >
              <RotateCcw size={15} />
            </button>
            <button
              type="button"
              onClick={clearMemoryAndChat}
              title="Clear memory & chat"
              aria-label="Clear memory and chat"
              className="rounded-lg p-1.5 text-ink-400 hover:bg-ink-800 hover:text-rose-400"
            >
              <Trash2 size={15} />
            </button>
            <button
              type="button"
              onClick={close}
              title="Close (Esc)"
              aria-label="Close Verdant AI"
              className="rounded-lg p-1.5 text-ink-400 hover:bg-ink-800 hover:text-ink-100"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {/* Reasoning Mode + Remembered Preferences */}
        <div className="space-y-2 border-b border-ink-800 bg-ink-900/40 px-4 py-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-ink-400">Reasoning</span>
            <div className="inline-flex rounded-lg border border-ink-700 bg-ink-900 p-0.5">
              <button
                type="button"
                onClick={() => setMode('quick')}
                className={cx(
                  'rounded-md px-2.5 py-1 transition',
                  mode === 'quick' ? 'bg-ink-700 text-ink-100' : 'text-ink-400 hover:text-ink-200',
                )}
              >
                Auto · Quick
              </button>
              <button
                type="button"
                onClick={() => setMode('deep')}
                className={cx(
                  'rounded-md px-2.5 py-1 transition',
                  mode === 'deep' ? 'bg-em-900 text-em-300' : 'text-ink-400 hover:text-ink-200',
                )}
              >
                Deep Analysis
              </button>
            </div>
          </div>
          {hasMemory && (
            <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5 text-[11px]">
              <span className="flex items-center gap-1 text-ink-400">
                <Brain size={11} className="text-em-400" />
                <span>{memoryBadges.join(' · ') || `${memory?.goals.length} saved goal`}</span>
              </span>
              <button
                type="button"
                onClick={clearMemoryAndChat}
                className="text-ink-500 underline-offset-2 hover:text-ink-200 hover:underline"
              >
                Clear memory
              </button>
            </div>
          )}
        </div>

        {/* Messages */}
        <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {messages.length === 0 ? (
            <div className="space-y-4 pt-4">
              <div className="card p-4">
                <div className="eyebrow">Verdant AI</div>
                <p className="mt-2 text-xs leading-relaxed text-ink-300">
                  Ask anything about Verdant, live market prices, INR ⇄ USDT flows, order risks, bots, or your
                  portfolio. Suggested actions never run automatically.
                </p>
              </div>
              <div>
                <div className="mb-2 text-xs font-medium text-ink-400">Quick prompts for this page</div>
                <div className="flex flex-wrap gap-2">
                  {suggestions.map((s) => (
                    <button
                      key={s.label}
                      type="button"
                      onClick={() => void sendPrompt(s.label, undefined, s.mode)}
                      className="rounded-xl border border-ink-700 bg-ink-900 px-3 py-2 text-left text-xs text-ink-200 transition hover:border-em-600/60 hover:bg-ink-800"
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((m) => (
              <div key={m.id} className={cx('flex flex-col', m.role === 'user' ? 'items-end' : 'items-start')}>
                <div
                  className={cx(
                    'max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed',
                    m.role === 'user'
                      ? 'border border-em-600/30 bg-em-900 text-ink-100'
                      : m.error
                        ? 'border border-rose-500/25 bg-rose-900 text-rose-400'
                        : 'border border-ink-700 bg-ink-900 text-ink-200',
                  )}
                >
                  {m.role === 'assistant' && !m.content && streaming ? (
                    <span className="flex items-center gap-2 text-ink-400">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-em-400" />
                      {mode === 'deep' ? 'Analyzing live market & account data…' : 'Thinking…'}
                    </span>
                  ) : (
                    <div className="space-y-1">{renderFormattedText(m.content)}</div>
                  )}
                </div>
                {m.actions && m.actions.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {m.actions.map((a, idx) => (
                      <button
                        key={`${a.to}-${idx}`}
                        type="button"
                        onClick={() => onNavigate(a)}
                        className={cx(
                          'btn btn-sm',
                          a.variant === 'primary'
                            ? 'btn-primary'
                            : a.variant === 'gold'
                              ? 'btn-gold'
                              : 'btn-ghost',
                        )}
                      >
                        <span>{a.label}</span>
                        <ArrowRight size={12} />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void sendPrompt(draft)
          }}
          className="border-t border-ink-800 bg-ink-900/60 p-3"
        >
          <div className="flex items-end gap-2">
            <textarea
              ref={inputRef}
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void sendPrompt(draft)
                }
              }}
              placeholder="Ask Verdant AI about markets, INR rails, orders, or steps…"
              className="input min-h-[44px] max-h-28 resize-none py-2 text-xs leading-relaxed"
            />
            {streaming ? (
              <button
                type="button"
                onClick={onStop}
                aria-label="Stop response"
                className="btn btn-danger h-[44px] px-3"
              >
                <Square size={14} />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!draft.trim()}
                aria-label="Send message"
                className="btn btn-primary h-[44px] px-3.5"
              >
                <Send size={14} />
              </button>
            )}
          </div>
        </form>
      </aside>
    </div>
  )
}
