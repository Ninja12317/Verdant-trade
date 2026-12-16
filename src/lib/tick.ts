import { runMarketTickForUser } from './firestore-ops'

/**
 * Periodic client-side market tick replacing Netlify's scheduled worker on the free Spark plan.
 * Matches open limit orders against live prices, marks running bots to market, and expires stale deposit intents.
 */
export function startMarketTicker(uid: string, onTick?: () => void) {
  let stopped = false
  let running = false

  const tick = async () => {
    if (stopped || running) return
    running = true
    try {
      const res = await runMarketTickForUser(uid)
      if (!stopped && res.matched > 0) onTick?.()
    } catch {
      // Best-effort periodic tick; errors are ignored until next interval.
    } finally {
      running = false
    }
  }

  const initialTimer = setTimeout(() => {
    void tick()
  }, 4000)
  const interval = setInterval(() => {
    void tick()
  }, 60_000)

  return () => {
    stopped = true
    clearTimeout(initialTimer)
    clearInterval(interval)
  }
}
