// Pure planner for repairing rupee deposits that an earlier build credited in USDT.
//
// Before the INR balance existed, a confirmed UPI/bank deposit was converted at the quoted rate and paid as USDT
// (deposit + first-deposit bonus + welcome gift). The platform now keeps rupees as rupees, so those historical
// credits are reversed in USDT and re-posted in INR at face value. The plan is computed from ledger rows only, so it
// can be unit-tested and replayed safely; the server applies it through postLedger with idempotency keys.
export type LegacyDeposit = { id: number; userId: number; amountInr: number; bonusInr: number; giftInr: number; createdAt: Date; updatedAt: Date }
export type LedgerRow = { id: number; userId: number; type: string; amount: number; currency: string; status: string; idempotencyKey: string | null; createdAt: Date }
export type RepairPlan = {
  /** USDT rows to reverse (amount is what was credited; reversal posts the negative). */
  reversals: Array<{ txId: number; amount: number; key: string; reason: string }>
  /** INR rows to post at face value. */
  credits: Array<{ type: 'deposit' | 'reward'; amount: number; key: string; note: string }>
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6

export function planLegacyInrRepair(dep: LegacyDeposit, rows: LedgerRow[]): RepairPlan | null {
  const byKey = (k: string) => rows.find((r) => r.idempotencyKey === k && r.userId === dep.userId)
  const legacyDeposit = byKey(`inrdep_${dep.id}`)
  // Only deposits whose ledger entry is still a *completed USDT* row need repair; INR rows are already correct.
  if (!legacyDeposit || legacyDeposit.currency !== 'USDT' || legacyDeposit.status !== 'completed') return null
  const reversals: RepairPlan['reversals'] = [{ txId: legacyDeposit.id, amount: legacyDeposit.amount, key: `inrfix_rev_${legacyDeposit.id}`, reason: `Reversal: ₹${dep.amountInr} deposit was credited as USDT by an earlier version` }]
  const credits: RepairPlan['credits'] = [{ type: 'deposit', amount: dep.amountInr, key: `inrfix_dep_${dep.id}`, note: `₹${dep.amountInr} deposit re-credited in rupees` }]
  for (const [suffix, amountInr, label] of [['bonus', dep.bonusInr, 'First deposit bonus'], ['gift', dep.giftInr, 'Welcome gift']] as const) {
    const row = byKey(`inr${suffix}_${dep.id}`)
    if (row && row.currency === 'USDT' && row.status === 'completed') {
      reversals.push({ txId: row.id, amount: row.amount, key: `inrfix_rev_${row.id}`, reason: `Reversal: ${label.toLowerCase()} was credited as USDT by an earlier version` })
      if (amountInr > 0) credits.push({ type: 'reward', amount: amountInr, key: `inrfix_${suffix}_${dep.id}`, note: `${label} ₹${amountInr} re-credited in rupees` })
    }
  }
  // A manual USDT "adjustment" for exactly the rupee amount, made by an administrator while this deposit was awaiting
  // confirmation, is the rupee payment keyed in as USDT by hand. It duplicates the deposit and is reversed too.
  for (const r of rows) {
    if (r.userId === dep.userId && r.type === 'adjustment' && r.currency === 'USDT' && r.status === 'completed' && near(r.amount, dep.amountInr) && r.createdAt >= dep.createdAt && r.createdAt <= dep.updatedAt)
      reversals.push({ txId: r.id, amount: r.amount, key: `inrfix_rev_${r.id}`, reason: `Reversal: manual ${r.amount} USDT credit entered for the ₹${dep.amountInr} rupee deposit` })
  }
  return { reversals, credits }
}
