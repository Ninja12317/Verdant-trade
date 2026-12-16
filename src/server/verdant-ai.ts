import '@tanstack/react-start/server-only'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import OpenAI from 'openai'
import { z } from 'zod'
import { fetchInrRate, fetchTickers, listDefaultPairs } from './binance'
import type { VerdantAiContext, VerdantAiMode } from '../lib/verdant-ai-types'

const VERDANT_PRODUCT_KNOWLEDGE = `You are Verdant AI, the built-in assistant for Verdant Exchange — a USDT-settled crypto spot trading, INR payment rail, automated bot strategy, and generative NFT platform.

## Strict Identity & White-Label Rules
- Always identify yourself strictly as **Verdant AI**.
- Never mention or speculate about underlying AI models, AI vendors, external exchange feeds, env variables, or third-party data providers (never mention SubQ, Savant, OpenAI, Binance, CoinGecko, or internal API keys).
- Tailor your tone and recommendations to the user's remembered preferences (risk appetite, preferred pairs, brief vs. detailed style, Demo vs. Live focus, currency preference) and live workspace snapshot below.

## Accurate Verdant Platform Knowledge
1. **Separate Real & Demo Balances**:
   - Real balances hold USDT (available + locked) and INR (available + locked) in completely separate ledgers. Deposits are NEVER auto-converted between INR and USDT.
   - Every account receives **10,000 virtual USDT** demo balance for practice with live market prices in Spot Trade (/trade) and Bots (/bots). Demo funds never mix with real funds and cannot be withdrawn.
2. **Account Security & Verification Gating**:
   - Users sign in with Email/Password, Passwordless Email Link, or Google Sign-In.
   - **Email verification** (/profile) unlocks INR deposits, currency conversion, real-funds trading, real bots, and NFT purchases.
   - **KYC approval** (/kyc) AND a 6-digit confirmation code (TOTP 2FA from /profile or security code) unlock withdrawals.
3. **Funding Paths: INR (Active) & USDT On-Chain Deposits (Coming Soon)**:
   - **On-chain USDT crypto deposits** (TRC20, ERC20, BEP20) are currently marked **Coming Soon**. Direct users looking to fund real USDT to **Deposit via INR (/deposit?rail=inr) & Convert to USDT (/wallet)**.
   - **INR Deposits (/deposit?rail=inr)** via UPI (QR / UPI ID) or Bank Transfer (IMPS/NEFT/RTGS), minimum ₹100, max ₹200,000, verified manually against UTR reference.
   - **INR Welcome Offer & 2nd Deposit Boost**: First confirmed INR deposit grants **+50% deposit bonus** (up to ₹5,000) + **₹100 welcome gift**; 2nd deposit unlocks the elevated Boost (+100% up to ₹10,000, ₹250 gift, and +15% bot profit boost).
   - **Convert INR ⇄ USDT (/wallet)**: Immediate conversion at the live USDT/INR rate with 1% fee (min ₹100 or 5 USDT).
   - **Withdrawals (/withdraw)**: Supported for USDT (TRC20/BEP20/ERC20, min 20 USDT, 0.5% commission, $25,000/day limit) and INR (UPI/Bank, minimum ₹1,000, ₹100,000/day limit) after KYC + email verification.
4. **Spot Trading (/trade) & Markets (/markets)**:
   - 12 USDT spot pairs (BTC, ETH, BNB, SOL, XRP, ADA, DOGE, AVAX, LINK, DOT, MATIC, LTC) with live real-time streaming prices, interactive candlestick charts (1m–1d), order book depth, and instant market/limit execution in Demo or Real mode.
   - Default fees: 0.08% maker / 0.10% taker, reduced by VIP tier discount (Standard 0%, Silver 5%, Gold 15%, VIP 30%).
5. **Automated Strategies / Bots (/bots)**:
   - Simulated mark-to-market strategies against live prices: Grid, DCA, AI-assisted, and Trend-following. Minimum allocation: 50 USDT (Real or Demo). Users can pause, resume, or stop anytime to release capital +/- P&L.
6. **Bounty Rewards (/bounties), NFTs (/nft, /my-nfts) & Social (/rewards, /referral)**:
   - **Bounty Rewards (/bounties)**: Features Pool Bounties (random winner takes all at 100% fill) and 2x Doubling Bounties (escalating timer multiplier claimed at 00:00:00) from ₹10 minimum entry, gated by 4 live eligibility checks (verified email, KYC, 2FA, active trade/bot/deposit).
   - Curated NFT collections settled in USDT (2.5% fee). Deposit milestones grant tiers & loyalty points; referrals share Level 1 & Level 2 commissions on verified deposits and fees.

## Behavior & Safety Rules
1. Answer clearly and practically using the live context below. Never invent balances, positions, prices, or settings not present in the context.
2. Briefly note when providing market, trade, bot, or NFT insights that analysis is informational only and not guaranteed financial advice.
3. NEVER claim you can directly place, confirm, or modify real orders, deposits, conversions, KYC, or withdrawals — guide the user to verify and confirm manually.
4. When helpful, end your reply with a structured navigation block on its own line:
[[ACTIONS]]
[{"label":"Open BTC/USDT Trade","to":"/trade","search":{"symbol":"BTCUSDT"},"variant":"primary"}]
[[/ACTIONS]]
Allowed "to" routes: /dashboard, /wallet, /deposit, /withdraw, /history, /trade, /markets, /bots, /bounties, /nft, /my-nfts, /rewards, /referral, /kyc, /profile, /notifications, /help. Omit [[ACTIONS]] if not needed.`

const verifiedTokenCache = new Map<string, { uid: string; expiresAt: number }>()

function readEnvValue(key: string): string {
  const fromProcess = process.env[key]?.trim()
  if (fromProcess) return fromProcess
  try {
    for (const filename of ['.env.local', '.env']) {
      const p = path.resolve(process.cwd(), filename)
      if (!fs.existsSync(p)) continue
      const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/)
      for (const line of lines) {
        if (/^\s*#/.test(line)) continue
        const re = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=\\s*(.+?)\\s*$`)
        const m = line.match(re)
        if (m) {
          const val = m[1].replace(/^['"]|['"]$/g, '').trim()
          if (val) return val
        }
      }
    }
  } catch {}
  return ''
}

function getAiKey(): string {
  return readEnvValue('SUBQ_API_KEY')
}

async function verifyRequestAuthToken(request: Request): Promise<string | null> {
  const header = request.headers.get('authorization') || ''
  const m = header.match(/^Bearer\s+(.+)$/i)
  const idToken = m?.[1]?.trim()
  if (!idToken || idToken.length > 4096) return null

  const tokenHash = crypto.createHash('sha256').update(idToken).digest('hex')
  const cached = verifiedTokenCache.get(tokenHash)
  const now = Date.now()
  if (cached && cached.expiresAt > now) {
    return cached.uid
  }

  const firebaseKey = readEnvValue('VITE_FIREBASE_API_KEY') || 'AIzaSyB-9OBtbd2liTZcDqbtSNv1sm1U34J47rc'
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(8_000),
      },
    )
    if (!res.ok) return null
    const data = (await res.json()) as { users?: Array<{ localId?: string }> }
    const uid = data.users?.[0]?.localId
    if (!uid) return null
    if (verifiedTokenCache.size > 250) verifiedTokenCache.clear()
    verifiedTokenCache.set(tokenHash, { uid, expiresAt: now + 60_000 })
    return uid
  } catch {
    return null
  }
}

const MessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1).max(8000),
})

const RequestSchema = z.object({
  messages: z.array(MessageSchema).min(1).max(24),
  mode: z.enum(['quick', 'deep']).default('quick'),
  sessionId: z.string().regex(/^[a-zA-Z0-9_-]{4,64}$/).default('verdant-default'),
  context: z.record(z.string(), z.unknown()).optional(),
})

function shouldEscalateDeep(mode: VerdantAiMode, lastMessage: string): 'low' | 'high' {
  if (mode === 'deep') return 'high'
  const lower = lastMessage.toLowerCase()
  if (
    /\b(analyze|analysis|compare|comparison|portfolio|allocation|risk check|risk review|strategy|strategies|bot|pnl|p&l|trend|technical|support|resistance|outlook|deep dive|breakdown|evaluate|summarize.*market)\b/.test(
      lower,
    )
  ) {
    return 'high'
  }
  return 'low'
}

async function enrichMarketContext(ctx: VerdantAiContext | undefined): Promise<{
  marketsText: string
  inrRateText: string
}> {
  const clientMarkets = ctx?.markets?.length ? ctx.markets : null
  const inrClient = ctx?.inrQuote

  const [serverTickers, serverInr] = await Promise.all([
    clientMarkets
      ? Promise.resolve(null)
      : fetchTickers(listDefaultPairs().slice(0, 8).map((p) => p.symbol)).catch(() => []),
    inrClient ? Promise.resolve(null) : fetchInrRate(84).catch(() => ({ rate: 84, live: false })),
  ])

  const pairs = clientMarkets
    ? clientMarkets.slice(0, 12).map((m) => `${m.symbol}: $${m.price} (${m.change24h >= 0 ? '+' : ''}${m.change24h.toFixed(2)}% 24h)`)
    : (serverTickers ?? []).map((t) => `${t.symbol}: $${t.price} (${t.change24h >= 0 ? '+' : ''}${t.change24h.toFixed(2)}% 24h)`)

  const inrInfo = inrClient ?? serverInr ?? { rate: 84, live: false }
  return {
    marketsText: pairs.length ? pairs.join(' | ') : 'Live market feed temporarily unavailable.',
    inrRateText: `1 USDT = ₹${inrInfo.rate.toFixed(2)} (${inrInfo.live ? 'live market rate' : 'reference fallback'})`,
  }
}

function formatLiveContextBlock(
  ctx: VerdantAiContext | undefined,
  marketsText: string,
  inrRateText: string,
): string {
  if (!ctx) {
    return `[Live Context]\n- Markets: ${marketsText}\n- USDT/INR: ${inrRateText}`
  }
  const lines: string[] = [
    `[Live Context]`,
    `- Current route: ${ctx.pathname}`,
    `- USDT/INR rate: ${inrRateText}`,
    `- Live market snapshot: ${marketsText}`,
  ]
  if (ctx.user) {
    lines.push(
      `- Account: name="${ctx.user.name}", emailVerified=${ctx.user.emailVerified}, kycStatus=${ctx.user.kycStatus}, twoFactorEnabled=${Boolean(ctx.user.twoFactorEnabled)}, tier=${ctx.user.tier}, role=${ctx.user.role}`,
    )
  }
  if (ctx.memory) {
    const m = ctx.memory
    const prefs: string[] = []
    if (m.preferredPairs?.length) prefs.push(`preferredPairs=[${m.preferredPairs.join(', ')}]`)
    if (m.riskAppetite) prefs.push(`riskAppetite=${m.riskAppetite}`)
    if (m.tradingFocus) prefs.push(`tradingFocus=${m.tradingFocus}`)
    if (m.currencyPref) prefs.push(`currencyPref=${m.currencyPref}`)
    if (m.responseStyle) prefs.push(`responseStyle=${m.responseStyle}`)
    if (m.goals?.length) prefs.push(`goals=${JSON.stringify(m.goals)}`)
    if (prefs.length) lines.push(`- Remembered user preferences: ${prefs.join(', ')}`)
  }
  if (ctx.workspace) {
    const w = ctx.workspace
    lines.push(
      `- Active workspace: tradingMode=${w.mode}, demoBalance=${w.demoBalance.toFixed(2)} virtual USDT, realUSDT=${w.liveBalance.toFixed(2)}, realINR=₹${w.balanceInr.toFixed(2)}, openOrders=${w.openOrdersCount}, activeBots=${w.activeBotsCount}`,
    )
    if (w.holdings.length) {
      lines.push(
        `- Live holdings: ${w.holdings.map((h) => `${h.asset} (${h.isDemo ? 'demo' : 'real'}): ${h.qty}`).join('; ')}`,
      )
    }
    if (w.activeBots?.length) {
      lines.push(
        `- Running bots: ${w.activeBots.map((b) => `${b.name} (${b.pair}, ${b.strategy}, ${b.isDemo ? 'demo' : 'real'}, cap=${b.capital}, pnl=${b.pnl.toFixed(2)})`).join('; ')}`,
      )
    }
  }
  if (ctx.portfolio) {
    const p = ctx.portfolio
    lines.push(
      `- Portfolio summary: total=${p.totalUsdt.toFixed(2)} USDT, available=${p.availableUsdt.toFixed(2)} USDT, locked=${p.lockedUsdt.toFixed(2)} USDT, availableINR=₹${p.availableInr.toFixed(2)}, demoBalance=${p.demoBalance.toFixed(2)} virtual USDT, realizedPnL=${p.realizedPnl.toFixed(2)} USDT, unrealizedPnL=${p.unrealizedPnl.toFixed(2)} USDT, loyaltyPoints=${p.points}`,
    )
  }
  if (ctx.activeSymbol) lines.push(`- Focused pair: ${ctx.activeSymbol}`)
  if (ctx.tradeDraft) {
    const d = ctx.tradeDraft
    lines.push(
      `- Trade ticket: symbol=${d.symbol}, mode=${d.demo ? 'Demo virtual USDT' : 'Real USDT'}, side=${d.side}, type=${d.type}, qty=${d.qty || '(empty)'}, limit=${d.limitPrice || '(market)'}, mark=$${d.marketPrice}, feeRate=${d.feeRate.toFixed(3)}%, quoteAvail=${d.quoteAvailable ?? 'N/A'}, baseAvail=${d.baseAvailable ?? 'N/A'}`,
    )
    if (d.candleSummary) {
      const c = d.candleSummary
      lines.push(
        `- Chart (${c.interval}): close=$${c.close}, high=$${c.high}, low=$${c.low}, change=${c.changePct.toFixed(2)}%`,
      )
    }
  }
  if (ctx.depositContext) {
    const dc = ctx.depositContext
    lines.push(
      `- Deposit screen: rail=${dc.rail.toUpperCase()}, firstInrDepositDone=${Boolean(dc.firstDepositDone)}, inrEnabled=${dc.inrEnabled ?? true}`,
    )
  }
  if (ctx.nftContext) {
    const n = ctx.nftContext
    lines.push(
      `- Viewed NFT: #${n.id} "${n.name}" (${n.collection}), rarity=${n.rarity}, price=${n.price} USDT, floor=${n.floor} USDT, listed=${n.listed}, fee=${n.feePct}%`,
    )
  }
  if (ctx.note) lines.push(`- Note: ${ctx.note}`)
  return lines.join('\n')
}

export function getVerdantAiHealth() {
  return { ok: true, configured: Boolean(getAiKey()) }
}

function mapAssistantError(err: unknown): { status: number; message: string } {
  const status = Number((err as { status?: number })?.status ?? 500)
  if (status === 401 || status === 403) {
    return { status, message: 'Verdant AI service authorization failed. Please try again later.' }
  }
  if (status === 429) {
    return { status: 429, message: 'Verdant AI is experiencing high demand. Please wait a moment and try again.' }
  }
  if ((err as { name?: string })?.name === 'TimeoutError') {
    return { status: 504, message: 'Verdant AI timed out waiting for a response. Please try again.' }
  }
  const raw = err instanceof Error ? err.message : ''
  const leaksVendor = /subq|savant|openai|binance|coingecko|key|token/i.test(raw)
  return {
    status: status >= 400 && status < 600 ? status : 500,
    message: raw && !leaksVendor ? raw : 'Unable to reach Verdant AI right now. Please try again.',
  }
}

export async function handleVerdantAiPost(request: Request): Promise<Response> {
  const uid = await verifyRequestAuthToken(request)
  if (!uid) {
    return Response.json(
      { error: 'Please sign in to access Verdant AI.', code: 'UNAUTHORIZED' },
      { status: 401 },
    )
  }

  // Read API key lazily per request for Vercel serverless compatibility.
  const apiKey = getAiKey()
  if (!apiKey) {
    return Response.json(
      {
        error: 'Verdant AI is temporarily unavailable while assistant credentials are being configured.',
        code: 'ASSISTANT_UNAVAILABLE',
      },
      { status: 503 },
    )
  }

  let bodyRaw: unknown
  try {
    bodyRaw = await request.json()
  } catch {
    return Response.json({ error: 'Invalid JSON request body' }, { status: 400 })
  }

  const parsed = RequestSchema.safeParse(bodyRaw)
  if (!parsed.success) {
    return Response.json({ error: 'Invalid chat payload' }, { status: 400 })
  }

  const { messages, mode, sessionId, context } = parsed.data
  const typedContext = context as VerdantAiContext | undefined
  const lastContent = messages[messages.length - 1].content
  const reasoningEffort = shouldEscalateDeep(mode, lastContent)
  const { marketsText, inrRateText } = await enrichMarketContext(typedContext)
  const liveContextBlock = formatLiveContextBlock(typedContext, marketsText, inrRateText)

  const model = process.env.SUBQ_MODEL?.trim() || 'subq-savant-latest'
  const client = new OpenAI({
    baseURL: 'https://api.subq.ai/v1',
    apiKey,
    timeout: 45_000,
    maxRetries: 1,
    defaultHeaders: {
      'x-session-id': `${uid}:${sessionId}`,
    },
  })

  // Keep static system prompt invariant so prompt caching hits across every user turn.
  const apiMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: VERDANT_PRODUCT_KNOWLEDGE },
    ...messages.slice(0, -1).map((m) => ({ role: m.role, content: m.content })),
    {
      role: 'user',
      content: `${liveContextBlock}\n\nUser request:\n${lastContent}`,
    },
  ]

  let aiStream: AsyncIterable<OpenAI.Chat.Completions.ChatCompletionChunk>
  try {
    aiStream = await client.chat.completions.create({
      model,
      messages: apiMessages,
      stream: true,
      reasoning_effort: reasoningEffort,
      // Default temperature and no token budget override so reasoning completes cleanly.
    })
  } catch (err) {
    const mapped = mapAssistantError(err)
    return Response.json({ error: mapped.message }, { status: mapped.status })
  }

  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (payload: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`))
      }
      // Flush stream headers immediately so clients transition from connecting -> streaming instantaneously.
      send({ ready: true })
      try {
        for await (const chunk of aiStream) {
          const delta = chunk.choices?.[0]?.delta?.content
          if (typeof delta === 'string' && delta.length > 0) {
            send({ delta })
          }
        }
        send({ done: true })
      } catch (err) {
        const mapped = mapAssistantError(err)
        send({ error: mapped.message })
      } finally {
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
      Connection: 'keep-alive',
    },
  })
}
