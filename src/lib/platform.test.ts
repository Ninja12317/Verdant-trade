import { describe, it, expect } from 'vitest'
import { totp, verifyTotp, base32Encode, hashPassword, verifyPassword } from '../server/core'
import { isValidAddress, isValidUpi, isValidIfsc, isValidAccountNumber, isValidUtr } from './validate'
import { convertQuote } from './convert'

describe('security primitives', () => {
  it('hashes and verifies passwords with scrypt', () => { const h = hashPassword('Correct Horse 9!'); expect(h).not.toContain('Correct'); expect(verifyPassword('Correct Horse 9!', h)).toBe(true); expect(verifyPassword('wrong', h)).toBe(false) })
  it('generates RFC 6238 TOTP codes that verify within the window', () => { const secret = base32Encode(Buffer.from('12345678901234567890')); const code = totp(secret); expect(code).toMatch(/^\d{6}$/); expect(verifyTotp(secret, code)).toBe(true); expect(verifyTotp(secret, '000000') && code !== '000000').toBe(false) })
  it('matches the RFC 6238 SHA-1 test vector', () => { const secret = base32Encode(Buffer.from('12345678901234567890')); expect(totp(secret, Math.floor(59 / 30))).toBe('287082') })
})
describe('withdrawal address validation', () => {
  it('accepts valid TRC20 / EVM addresses and rejects malformed ones', () => {
    expect(isValidAddress('TRC20', 'TJRabPrwbZy45sbavfcjinPJC18kjpRTv8')).toBe(true)
    expect(isValidAddress('TRC20', '0x52908400098527886E0F7030069857D2E4169EE7')).toBe(false)
    expect(isValidAddress('ERC20', '0x52908400098527886E0F7030069857D2E4169EE7')).toBe(true)
    expect(isValidAddress('BEP20', '0x1234')).toBe(false)
  })
})
describe('fee mathematics', () => {
  it('computes withdrawal receivable transparently', () => { const amount = 250, networkFee = 1, pct = 0.5; const commission = +(amount * pct / 100).toFixed(8); expect(commission).toBe(1.25); expect(+(amount - networkFee - commission).toFixed(8)).toBe(247.75) })
})
describe('Indian payment identifiers', () => {
  it('validates UPI IDs, IFSC codes, account numbers and UTRs', () => {
    expect(isValidUpi('rahul.sharma@okaxis')).toBe(true); expect(isValidUpi('9876543210@ybl')).toBe(true); expect(isValidUpi('not-an-upi')).toBe(false); expect(isValidUpi('a@')).toBe(false)
    expect(isValidIfsc('HDFC0001234')).toBe(true); expect(isValidIfsc('hdfc0001234')).toBe(false); expect(isValidIfsc('HDFC1001234')).toBe(false)
    expect(isValidAccountNumber('50100123456789')).toBe(true); expect(isValidAccountNumber('1234')).toBe(false)
    expect(isValidUtr('312345678901')).toBe(true); expect(isValidUtr('IMPS2345678901234')).toBe(true); expect(isValidUtr('123')).toBe(false)
  })
})
describe('rupee welcome offer mathematics', () => {
  it('applies the first-deposit bonus percentage with a cap and converts at the locked rate', () => {
    const pct = 50, cap = 5000, gift = 100, rate = 84
    const bonus = (amt: number) => Math.min(cap, +(amt * pct / 100).toFixed(2))
    expect(bonus(1000)).toBe(500); expect(bonus(20000)).toBe(5000)
    expect(+((1000 + bonus(1000) + gift) / rate).toFixed(2)).toBe(19.05)
  })
})
describe('INR ⇄ USDT conversion quotes', () => {
  it('keeps balances separate and always charges the fee on the converted amount', () => {
    const q = convertQuote('INR', 8400, 84, 1)
    expect(q.to).toBe('USDT'); expect(q.fee).toBe(84); expect(q.net).toBe(8316); expect(q.receive).toBe(99)
    const r = convertQuote('USDT', 100, 84, 1)
    expect(r.to).toBe('INR'); expect(r.fee).toBe(1); expect(r.receive).toBe(8316)
    expect(convertQuote('INR', 0, 84, 1).receive).toBe(0)
    expect(convertQuote('USDT', 50, 84, 0.5).fee).toBe(0.25)
  })
})

import { planLegacyInrRepair } from './inr-repair'
describe('legacy rupee-as-USDT repair planner', () => {
  const t0 = new Date('2026-11-05T09:17:21Z'), t1 = new Date('2026-11-05T09:22:12Z')
  const dep = { id: 1, userId: 10, amountInr: 500, bonusInr: 250, giftInr: 100, createdAt: t0, updatedAt: t1 }
  const row = (id: number, type: string, amount: number, currency: string, key: string | null, at = t1, status = 'completed') => ({ id, userId: 10, type, amount, currency, status, idempotencyKey: key, createdAt: at })
  it('reverses the converted USDT rows, the hand-keyed USDT adjustment, and re-credits the full rupee amounts', () => {
    const plan = planLegacyInrRepair(dep, [
      row(135, 'adjustment', 500, 'USDT', null, new Date('2026-11-05T09:21:36Z')),
      row(143, 'deposit', 5.30110263, 'USDT', 'inrdep_1'), row(144, 'reward', 2.65055131, 'USDT', 'inrbonus_1'), row(145, 'reward', 1.06022053, 'USDT', 'inrgift_1'),
    ])!
    expect(plan.reversals.map((r) => r.txId).sort()).toEqual([135, 143, 144, 145])
    expect(plan.reversals.reduce((a, r) => a + r.amount, 0)).toBeCloseTo(509.01187447, 6)
    expect(plan.credits.map((c) => [c.type, c.amount])).toEqual([['deposit', 500], ['reward', 250], ['reward', 100]])
    expect(plan.credits.reduce((a, c) => a + c.amount, 0)).toBe(850)
  })
  it('leaves deposits that were already credited in rupees alone', () => {
    expect(planLegacyInrRepair(dep, [row(1, 'deposit', 500, 'INR', 'inrdep_1')])).toBeNull()
    expect(planLegacyInrRepair(dep, [row(1, 'deposit', 5.3, 'USDT', 'inrdep_1', t1, 'reversed')])).toBeNull()
  })
  it('does not treat unrelated USDT adjustments as the mistaken rupee credit', () => {
    const plan = planLegacyInrRepair(dep, [row(143, 'deposit', 5.3, 'USDT', 'inrdep_1'), row(200, 'adjustment', 500, 'USDT', null, new Date('2026-11-06T00:00:00Z')), row(201, 'adjustment', 120, 'USDT', null, t0)])!
    expect(plan.reversals.map((r) => r.txId)).toEqual([143])
  })
})

import { parseAiActions, stripPartialActionsBlock } from './verdant-ai-types'
describe('Verdant AI action parser', () => {
  it('strips partial action tags while streaming and extracts only allowed internal routes', () => {
    const partial = 'Here is your summary.\n\n[[ACTIONS]]\n[{"label":"Open Wallet'
    expect(stripPartialActionsBlock(partial)).toBe('Here is your summary.')

    const complete =
      'Review completed.\n\n[[ACTIONS]]\n[{"label":"Deposit INR","to":"/deposit","search":{"rail":"inr"},"variant":"gold"},{"label":"Evil","to":"https://evil.test","variant":"primary"}]\n[[/ACTIONS]]'
    const res = parseAiActions(complete)
    expect(res.text).toBe('Review completed.')
    expect(res.actions).toEqual([
      { label: 'Deposit INR', to: '/deposit', search: { rail: 'inr' }, variant: 'gold' },
    ])
  })
})

import { getAvailableBalance, validateBotCapital, validateTradeOrderBalance } from './balance'
describe('unified demo vs live balance engine', () => {
  const user = { balance: 25, balanceInr: 4200, demoBalance: 10000, isDemo: false, emailVerified: true }
  const holdings = [
    { id: 'demo_BTC', asset: 'BTC', qty: 0.25, avgCost: 80000, isDemo: true },
    { id: 'real_BTC', asset: 'BTC', qty: 0.01, avgCost: 82000, isDemo: false },
  ]

  it('keeps demo and live balances and holdings strictly isolated', () => {
    expect(getAvailableBalance(user, 'demo', 'USDT', holdings)).toBe(10000)
    expect(getAvailableBalance(user, 'live', 'USDT', holdings)).toBe(25)
    expect(getAvailableBalance(user, 'demo', 'INR', holdings)).toBe(0)
    expect(getAvailableBalance(user, 'live', 'INR', holdings)).toBe(4200)
    expect(getAvailableBalance(user, 'demo', 'BTC', holdings)).toBe(0.25)
    expect(getAvailableBalance(user, 'live', 'BTC', holdings)).toBe(0.01)
  })

  it('validates demo buys, sells, and bot allocations accurately without false rejections', () => {
    const okDemoBuy = validateTradeOrderBalance({
      user,
      mode: 'demo',
      side: 'buy',
      baseAsset: 'BTC',
      qty: 0.1,
      price: 85000,
      holdings,
      feeRatePct: 0.1,
    })
    expect(okDemoBuy.ok).toBe(true)

    const badLiveBuy = validateTradeOrderBalance({
      user,
      mode: 'live',
      side: 'buy',
      baseAsset: 'BTC',
      qty: 0.1,
      price: 85000,
      holdings,
      feeRatePct: 0.1,
    })
    expect(badLiveBuy.ok).toBe(false)

    const okDemoSell = validateTradeOrderBalance({
      user,
      mode: 'demo',
      side: 'sell',
      baseAsset: 'BTC',
      qty: 0.2,
      price: 85000,
      holdings,
    })
    expect(okDemoSell.ok).toBe(true)

    const badLiveSell = validateTradeOrderBalance({
      user,
      mode: 'live',
      side: 'sell',
      baseAsset: 'BTC',
      qty: 0.2,
      price: 85000,
      holdings,
    })
    expect(badLiveSell.ok).toBe(false)

    expect(validateBotCapital({ user, mode: 'demo', capital: 500 }).ok).toBe(true)
    expect(validateBotCapital({ user, mode: 'live', capital: 500 }).ok).toBe(false)
  })
})

import {
  aiMemoryStorageKey,
  createEmptyAiMemory,
  extractPreferencesFromText,
  inferReasoningMode,
} from './verdant-ai-memory'
describe('Verdant AI per-user memory and reasoning', () => {
  it('keys per-user memory safely by uid and extracts preferences cleanly', () => {
    expect(aiMemoryStorageKey('user_123')).toBe('verdant_ai_memory_user_123')
    const base = createEmptyAiMemory('user_123')
    const next = extractPreferencesFromText(
      'I prefer a conservative strategy focused on BTC and SOL with INR deposits. Keep it short please. My goal is to grow steady yield in demo mode.',
      base,
    )
    expect(next.preferredPairs).toContain('BTCUSDT')
    expect(next.preferredPairs).toContain('SOLUSDT')
    expect(next.riskAppetite).toBe('conservative')
    expect(next.tradingFocus).toBe('demo')
    expect(next.currencyPref).toBe('INR')
    expect(next.responseStyle).toBe('brief')
    expect(next.goals.length).toBeGreaterThan(0)
  })

  it('auto-escalates deep analysis vs fast Q&A queries', () => {
    expect(inferReasoningMode('Analyze BTCUSDT portfolio allocation and risk')).toBe('deep')
    expect(inferReasoningMode('What is my verification status?')).toBe('quick')
  })
})

import { DEFAULT_SETTINGS } from './catalog'
import { MIN_INR_WITHDRAWAL_FLOOR, normalizeMinInrWithdrawal } from './firestore-core'
import { convertCurrencyValue, formatDisplayMoney } from './currency'

describe('minimum INR withdrawal and 2nd deposit boost rules', () => {
  it('enforces a ₹1,000 minimum INR withdrawal floor even if lower values are supplied', () => {
    expect(MIN_INR_WITHDRAWAL_FLOOR).toBe(1000)
    expect(Number(DEFAULT_SETTINGS.inr_withdraw_min)).toBeGreaterThanOrEqual(1000)
    expect(normalizeMinInrWithdrawal(undefined)).toBe(1000)
    expect(normalizeMinInrWithdrawal(100)).toBe(1000)
    expect(normalizeMinInrWithdrawal('999')).toBe(1000)
    expect(normalizeMinInrWithdrawal(1500)).toBe(1500)
  })

  it('provides strictly higher bonus and profit boost value on the 2nd deposit than the 1st', () => {
    const firstPct = Number(DEFAULT_SETTINGS.inr_first_deposit_bonus_pct)
    const firstMax = Number(DEFAULT_SETTINGS.inr_first_deposit_bonus_max)
    const firstGift = Number(DEFAULT_SETTINGS.inr_welcome_gift)
    const secondPct = Number(DEFAULT_SETTINGS.inr_second_deposit_bonus_pct)
    const secondMax = Number(DEFAULT_SETTINGS.inr_second_deposit_bonus_max)
    const secondGift = Number(DEFAULT_SETTINGS.inr_second_deposit_gift)
    const profitBoost = Number(DEFAULT_SETTINGS.second_deposit_profit_boost_pct)

    expect(secondPct).toBeGreaterThan(firstPct)
    expect(secondMax).toBeGreaterThan(firstMax)
    expect(secondGift).toBeGreaterThan(firstGift)
    expect(profitBoost).toBeGreaterThan(0)

    const depositAmt = 2000
    const firstBonusTotal = Math.min(firstMax, +((depositAmt * firstPct) / 100).toFixed(2)) + firstGift
    const secondBonusTotal = Math.min(secondMax, +((depositAmt * secondPct) / 100).toFixed(2)) + secondGift
    expect(secondBonusTotal).toBeGreaterThan(firstBonusTotal)
  })
})

describe('display currency conversion and INR formatting', () => {
  it('converts losslessly to INR and converts accurately across INR, USDT, USD, EUR, and GBP', () => {
    expect(convertCurrencyValue(125000, 'INR', 'INR', 85)).toBe(125000)
    expect(convertCurrencyValue(100, 'USDT', 'INR', 85)).toBe(8500)
    expect(convertCurrencyValue(8500, 'INR', 'USDT', 85)).toBe(100)
    expect(convertCurrencyValue(100, 'USDT', 'USD', 85)).toBe(100)
    expect(convertCurrencyValue(100, 'USDT', 'EUR', 85)).toBeCloseTo(92, 6)
    expect(convertCurrencyValue(100, 'USDT', 'GBP', 85)).toBeCloseTo(79, 6)

    expect(formatDisplayMoney(125000, 'INR')).toBe('₹1,25,000.00')
    expect(formatDisplayMoney(100, 'USDT')).toBe('100.00 USDT')
    expect(formatDisplayMoney(100, 'USD')).toBe('$100.00')
    expect(formatDisplayMoney(-25, 'INR', { signed: true })).toBe('−₹25.00')
  })
})

import {
  MIN_BOUNTY_ENTRY_INR,
  computeClaimableShareInr,
  evaluateBountyEligibility,
  inrToUsdtEntry,
  usdtToInrEntry,
} from './bounties'
import { createInitialSimulationState, stepSimulationState } from './bountySimulation'

describe('Bounty Rewards domain logic & ambient simulation', () => {
  it('enforces ₹10 minimum entry and converts INR ⇄ USDT/USD accurately', () => {
    expect(MIN_BOUNTY_ENTRY_INR).toBe(10)
    const usdt = inrToUsdtEntry(10, 92.16)
    expect(usdt).toBeCloseTo(0.108507, 5)
    expect(usdtToInrEntry(usdt, 92.16)).toBeCloseTo(10, 1)
  })

  it('enforces all 4 legitimate bounty criteria without 2FA or KYC gates', () => {
    const blocked = evaluateBountyEligibility({
      user: { emailVerified: false, demoBalance: 0 },
      isDemo: false,
      inrRate: 92.16,
      confirmedInrDeposits: [{ amountInr: 300, status: 'confirmed' }],
      confirmedCryptoDeposits: [],
      trades: [{ price: 5, qty: 1, isDemo: false }],
      activeRealReferralsCount: 0,
    })
    expect(blocked.completedCount).toBe(0)
    expect(blocked.allMet).toBe(false)

    const liveEligible = evaluateBountyEligibility({
      user: { emailVerified: true, demoBalance: 0 },
      isDemo: false,
      inrRate: 92.16,
      confirmedInrDeposits: [{ amountInr: 500, status: 'confirmed' }],
      confirmedCryptoDeposits: [],
      trades: [{ price: 10, qty: 1.5, isDemo: false }],
      activeRealReferralsCount: 1,
    })
    expect(liveEligible.completedCount).toBe(4)
    expect(liveEligible.allMet).toBe(true)

    const demoEligible = evaluateBountyEligibility({
      user: { emailVerified: true, demoBalance: 10000 },
      isDemo: true,
      inrRate: 92.16,
      confirmedInrDeposits: [],
      confirmedCryptoDeposits: [],
      trades: [{ price: 20, qty: 1, isDemo: true }],
      activeRealReferralsCount: 0,
    })
    expect(demoEligible.completedCount).toBe(4)
    expect(demoEligible.allMet).toBe(true)
  })

  it('caps 2x doubling claimable shares cleanly while guaranteeing at least 2x entry up to cap', () => {
    expect(
      computeClaimableShareInr({ currentPoolInr: 3200, participantCount: 4, maxCapInr: 50000 }, { amountInr: 100 }),
    ).toBe(800)
    expect(
      computeClaimableShareInr({ currentPoolInr: 120000, participantCount: 2, maxCapInr: 50000 }, { amountInr: 100 }),
    ).toBe(50000)
  })

  it('steps simulated ambient pools cleanly client-side within caps and appends live ticker items', () => {
    const t0 = Date.now()
    const s0 = createInitialSimulationState(t0)
    const s1 = stepSimulationState(s0, t0 + 3400)
    expect(s1.ticker.length).toBeGreaterThanOrEqual(s0.ticker.length)
    expect(s1.totalAmbientParticipants).toBeGreaterThanOrEqual(s0.totalAmbientParticipants)
    for (const ov of Object.values(s1.overlays)) {
      expect(ov.simMultiplier).toBeLessThanOrEqual(256)
      expect(ov.simPoolInr).toBeGreaterThanOrEqual(0)
    }
  })
})

import { compute24hWithdrawalQuota, computeOtpCooldownRemainingSec } from './withdraw-limits'
import { randomCode } from './firestore-core'

describe('24-hour withdrawal limits and OTP cooldown', () => {
  it('limits total withdrawals across INR and Crypto to 2 per rolling 24 hours', () => {
    const now = Date.parse('2026-12-16T12:00:00Z')
    const oneHrAgo = new Date(now - 3600_000).toISOString()
    const twoHrsAgo = new Date(now - 2 * 3600_000).toISOString()
    const old26h = new Date(now - 26 * 3600_000).toISOString()

    const q1 = compute24hWithdrawalQuota(
      [{ status: 'completed', createdAt: oneHrAgo }],
      [{ status: 'rejected', createdAt: twoHrsAgo }, { status: 'completed', createdAt: old26h }],
      now,
    )
    expect(q1.used).toBe(1)
    expect(q1.remaining).toBe(1)

    const q2 = compute24hWithdrawalQuota(
      [{ status: 'completed', createdAt: oneHrAgo }],
      [{ status: 'pending', createdAt: twoHrsAgo }],
      now,
    )
    expect(q2.used).toBe(2)
    expect(q2.remaining).toBe(0)
    expect(q2.resetLabel).toBeTruthy()
  })

  it('enforces a 60-second resend cooldown and generates 6-digit codes in 100000-999999', () => {
    const now = Date.parse('2026-12-16T12:00:00Z')
    const twentySecAgo = new Date(now - 20_000).toISOString()
    const seventySecAgo = new Date(now - 70_000).toISOString()

    expect(computeOtpCooldownRemainingSec([{ kind: 'withdrawal', createdAt: twentySecAgo }], 'withdrawal', now)).toBe(40)
    expect(computeOtpCooldownRemainingSec([{ kind: 'withdrawal', createdAt: seventySecAgo }], 'withdrawal', now)).toBe(0)

    for (let i = 0; i < 20; i++) {
      const code = Number(randomCode(6))
      expect(code).toBeGreaterThanOrEqual(100000)
      expect(code).toBeLessThanOrEqual(999999)
    }
  })
})
