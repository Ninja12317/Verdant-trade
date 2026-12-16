export const MAX_WITHDRAWALS_PER_24H = 2
export const WITHDRAWAL_OTP_COOLDOWN_SEC = 60
export const DAILY_COUNT_LIMIT_ERROR =
  'Daily limit reached: You can submit up to 2 withdrawals every 24 hours.'

export type WithdrawalRecordLike = {
  status?: string
  createdAt?: string
}

export type Withdrawal24hQuota = {
  limit: number
  used: number
  remaining: number
  resetAtMs: number | null
  resetInMs: number
  resetLabel: string | null
}

export function formatResetCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000))
  const hours = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  if (hours > 0) return `${hours}h ${mins}m`
  if (mins > 0) return `${mins}m`
  return '< 1m'
}

export function compute24hWithdrawalQuota(
  cryptoWithdrawals: WithdrawalRecordLike[] = [],
  inrWithdrawals: WithdrawalRecordLike[] = [],
  nowMs = Date.now(),
): Withdrawal24hQuota {
  const sinceIso = new Date(nowMs - 86_400_000).toISOString()
  const active = [...cryptoWithdrawals, ...inrWithdrawals]
    .filter((w) => {
      if (!w?.createdAt) return false
      const st = String(w.status ?? '')
      return w.createdAt >= sinceIso && st !== 'rejected' && st !== 'failed'
    })
    .sort((a, b) => ((a.createdAt ?? '') > (b.createdAt ?? '') ? 1 : -1))

  const used = active.length
  const remaining = Math.max(0, MAX_WITHDRAWALS_PER_24H - used)
  if (remaining > 0 || !active[0]?.createdAt) {
    return {
      limit: MAX_WITHDRAWALS_PER_24H,
      used,
      remaining,
      resetAtMs: null,
      resetInMs: 0,
      resetLabel: null,
    }
  }
  const oldestMs = Date.parse(active[0].createdAt)
  const resetAtMs = Number.isFinite(oldestMs) ? oldestMs + 86_400_000 : nowMs + 86_400_000
  const resetInMs = Math.max(0, resetAtMs - nowMs)
  return {
    limit: MAX_WITHDRAWALS_PER_24H,
    used,
    remaining: 0,
    resetAtMs,
    resetInMs,
    resetLabel: formatResetCountdown(resetInMs),
  }
}

export function computeOtpCooldownRemainingSec(
  tokens: Array<{ kind?: string; createdAt?: string }> = [],
  kind = 'withdrawal',
  nowMs = Date.now(),
): number {
  const matching = tokens
    .filter((t) => t?.kind === kind && t?.createdAt)
    .sort((a, b) => ((b.createdAt ?? '') > (a.createdAt ?? '') ? 1 : -1))
  if (!matching.length || !matching[0].createdAt) return 0
  const createdMs = Date.parse(matching[0].createdAt)
  if (!Number.isFinite(createdMs)) return 0
  const elapsedMs = nowMs - createdMs
  const leftMs = WITHDRAWAL_OTP_COOLDOWN_SEC * 1000 - elapsedMs
  return leftMs > 0 ? Math.ceil(leftMs / 1000) : 0
}
