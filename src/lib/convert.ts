// Isomorphic conversion quote shared by the wallet page preview and the server. INR and USDT are separate balances;
// this is the only place an exchange between them is priced, and it always charges the platform fee.
export type Currency = 'USDT' | 'INR'
export type ConvertQuote = { from: Currency; to: Currency; amount: number; fee: number; net: number; receive: number; rate: number; feePct: number }
export function convertQuote(from: Currency, amount: number, rate: number, feePct: number): ConvertQuote {
  const to: Currency = from === 'INR' ? 'USDT' : 'INR'
  const amt = +Math.max(0, amount).toFixed(from === 'INR' ? 2 : 8)
  const fee = +(amt * feePct / 100).toFixed(from === 'INR' ? 2 : 8)
  const net = +(amt - fee).toFixed(8)
  const receive = from === 'INR' ? +(net / rate).toFixed(8) : +(net * rate).toFixed(2)
  return { from, to, amount: amt, fee, net, receive, rate, feePct }
}
