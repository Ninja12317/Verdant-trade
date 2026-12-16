import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { Clock, ArrowRight } from 'lucide-react'
import { z } from 'zod'
import { getDepositInfo, getInrInfo, createInrDeposit, submitInrReference, cancelInrDeposit } from '../server/wallet'
import { useTheme } from '../lib/theme'
import { useWorkspace } from '../lib/workspace-store'
import { useVerdantPageContext } from '../components/VerdantAI'
import { Card, Field, fmt, fmtInr, Status, fmtDate, short, useAction, Copy, Empty, RiskNote, Tabs, DemoTag, cx } from '../components/ui'

export const Route = createFileRoute('/_app/deposit')({
  validateSearch: z.object({ rail: z.enum(['usdt', 'inr']).optional().catch(undefined) }),
  loaderDeps: ({ search }) => ({ rail: search.rail ?? 'usdt' }),
  loader: async ({ deps }) =>
    deps.rail === 'inr'
      ? { rail: 'inr' as const, inr: await getInrInfo() }
      : { rail: 'usdt' as const, usdt: await getDepositInfo() },
  component: DepositPage,
})

const COMING_SOON_NETWORKS = [
  { id: 'TRC20', name: 'TRON (TRC20)', note: 'Low-fee USDT transfers' },
  { id: 'ERC20', name: 'Ethereum (ERC20)', note: 'Standard mainnet settlement' },
  { id: 'BEP20', name: 'BNB Smart Chain (BEP20)', note: 'Fast chain confirmations' },
] as const

function DepositPage() {
  const data = Route.useLoaderData()
  const router = useRouter()
  const ws = useWorkspace()
  const go = (rail: 'usdt' | 'inr') => router.navigate({ to: '/deposit', search: { rail } })
  const liveInrDeposits = data.rail === 'inr' && ws.ready && (ws.inrDeposits.length > 0 || ws.userDoc) ? ws.inrDeposits : data.rail === 'inr' ? data.inr.deposits : []
  const liveCryptoDeposits = data.rail === 'usdt' && ws.ready && (ws.deposits.length > 0 || ws.userDoc) ? ws.deposits : data.rail === 'usdt' ? data.usdt.history : []

  useVerdantPageContext({
    depositContext: {
      rail: data.rail,
      firstDepositDone: data.rail === 'inr' ? (ws.ready ? ws.confirmedDepositsCount > 0 : data.inr.firstDepositDone) : undefined,
      inrEnabled: data.rail === 'inr' ? data.inr.enabled : undefined,
      pendingCount:
        data.rail === 'inr'
          ? liveInrDeposits.filter((x) => x.status === 'pending').length
          : liveCryptoDeposits.filter((x) => x.status === 'pending').length,
    },
  })

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={data.rail}
          onChange={go}
          tabs={[
            { id: 'usdt', label: 'USDT · crypto' },
            { id: 'inr', label: '₹ INR · UPI / Bank' },
          ]}
        />
        <span className="text-xs text-ink-500">
          {data.rail === 'inr'
            ? 'Pay in rupees, credited in rupees to your INR balance'
            : 'Direct on-chain USDT deposits are coming soon'}
        </span>
      </div>
      {data.rail === 'inr' ? <InrDeposit d={data.inr} /> : <UsdtDepositComingSoon d={data.usdt} />}
    </div>
  )
}

type UsdtInfo = Awaited<ReturnType<typeof getDepositInfo>>
type InrInfo = Awaited<ReturnType<typeof getInrInfo>>

function UsdtDepositComingSoon({ d }: { d: UsdtInfo }) {
  return (
    <div className="grid gap-5 lg:grid-cols-5">
      <div className="space-y-4 lg:col-span-3">
        <Card
          title={
            <span className="flex items-center gap-2">
              <Clock size={15} className="text-gold-400" />
              <span>On-chain USDT deposits</span>
            </span>
          }
          right={<DemoTag label="Coming Soon" />}
        >
          <p className="text-sm leading-relaxed text-ink-300">
            Automated blockchain monitoring for direct USDT transfers on TRC20, ERC20, and BEP20 is launching soon.
            In the meantime, you can fund your account via INR (UPI or Bank transfer) and convert to USDT instantly inside your Wallet.
          </p>

          <div className="mt-5 grid gap-2.5 sm:grid-cols-3">
            {COMING_SOON_NETWORKS.map((n) => (
              <div
                key={n.id}
                className="rounded-xl border border-ink-700 bg-ink-900 p-3.5 text-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-ink-100">{n.id}</span>
                  <span className="pill bg-gold-900 text-gold-300">Coming soon</span>
                </div>
                <div className="mt-1.5 text-xs text-ink-300">{n.name}</div>
                <div className="mt-0.5 text-[11px] text-ink-500">{n.note}</div>
              </div>
            ))}
          </div>

          <div className="mt-6 flex flex-wrap gap-2.5">
            <Link to="/deposit" search={{ rail: 'inr' }} className="btn btn-primary">
              <span>Deposit via INR &amp; Convert to USDT</span>
              <ArrowRight size={15} />
            </Link>
            <Link to="/wallet" className="btn btn-ghost">
              Open Wallet Convert
            </Link>
          </div>
        </Card>

        <RiskNote>
          INR deposits via UPI or bank transfer are active today, including the welcome offer on your first confirmed rupee deposit. Demo Mode (10,000 virtual USDT) is also available anytime in Trade and Bots.
        </RiskNote>
      </div>

      <Card className="lg:col-span-2" title="Deposit history" pad={false}>
        {d.history.length ? (
          <div className="divide-y divide-ink-800">
            {d.history.map((h) => (
              <div key={h.id} className="px-5 py-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className="num">{fmt(h.amount)} USDT</span>
                  <Status s={h.status} />
                </div>
                <div className="mt-1 flex justify-between text-xs text-ink-400">
                  <span>{h.network} · {fmtDate(h.createdAt)}</span>
                  <span className="num">{short(h.txHash, 8)}</span>
                </div>
                {h.reason && <div className="mt-1 text-xs text-rose-400">{h.reason}</div>}
              </div>
            ))}
          </div>
        ) : (
          <Empty
            title="Coming soon"
            body="Fund immediately via INR UPI/Bank and convert to USDT from your Wallet."
            action={
              <Link to="/deposit" search={{ rail: 'inr' }} className="btn btn-gold btn-sm">
                Switch to ₹ INR rail
              </Link>
            }
          />
        )}
      </Card>
    </div>
  )
}

const UPI_APPS = ['Google Pay', 'PhonePe', 'Paytm', 'BHIM', 'Amazon Pay']
function InrDeposit({ d }: { d: InrInfo }) {
  const { run, busy } = useAction()
  const { me } = Route.useRouteContext()
  const ws = useWorkspace()
  const { isLight } = useTheme()
  const [method, setMethod] = useState<'upi' | 'bank'>('upi')
  const [amount, setAmount] = useState('500')
  const [ref, setRef] = useState('')
  const [payer, setPayer] = useState(me.name)
  const [qr, setQr] = useState('')
  const deposits = ws.ready && (ws.inrDeposits.length > 0 || ws.userDoc) ? ws.inrDeposits : d.deposits
  const balanceInr = ws.userDoc ? ws.getBalance('INR', 'live') : d.balanceInr
  const confirmedCount = ws.ready
    ? ws.confirmedDepositsCount
    : (d.confirmedDepositsCount ?? (d.firstDepositDone ? 1 : 0))
  const isFirstDeposit = confirmedCount === 0
  const isSecondDeposit = confirmedCount === 1
  const pct = Number(ws.settings?.inr_first_deposit_bonus_pct ?? d.offer.pct)
  const max = Number(ws.settings?.inr_first_deposit_bonus_max ?? d.offer.max)
  const giftAmt = Number(ws.settings?.inr_welcome_gift ?? d.offer.gift)
  const secondPct = Number(ws.settings?.inr_second_deposit_bonus_pct ?? d.offer.secondPct ?? 100)
  const secondMax = Number(ws.settings?.inr_second_deposit_bonus_max ?? d.offer.secondMax ?? 10000)
  const secondGift = Number(ws.settings?.inr_second_deposit_gift ?? d.offer.secondGift ?? 250)
  const profitBoostPct = Number(ws.settings?.second_deposit_profit_boost_pct ?? d.offer.profitBoostPct ?? 15)
  const cur = deposits.find((x) => x.status === 'pending' && !x.reference)
  const amt = +amount || 0
  const activeBonus = isFirstDeposit
    ? Math.min(max, (amt * pct) / 100)
    : isSecondDeposit
      ? Math.min(secondMax, (amt * secondPct) / 100)
      : 0
  const activeGift = isFirstDeposit ? giftAmt : isSecondDeposit ? secondGift : 0
  const upiLink = cur
    ? `upi://pay?pa=${encodeURIComponent(d.upiId)}&pn=${encodeURIComponent(d.payeeName)}&am=${cur.amountInr.toFixed(2)}&cu=INR&tn=${encodeURIComponent(`VX-${cur.id}`)}`
    : ''

  useEffect(() => {
    if (!cur || cur.method !== 'upi') {
      setQr('')
      return
    }
    const colors = isLight ? { dark: '#0c1410', light: '#ffffff' } : { dark: '#e9edeb', light: '#0d100f' }
    import('qrcode')
      .then((q) => q.toDataURL(upiLink, { margin: 1, width: 200, color: colors }))
      .then(setQr)
      .catch(() => setQr(''))
  }, [cur?.id, cur?.method, upiLink, isLight])

  const create = async () => {
    await run(() => createInrDeposit({ data: { method, amountInr: amt } }))
  }
  const submit = async () => {
    if (!cur) return
    const r = await run(
      () => submitInrReference({ data: { id: cur.id, reference: ref.trim(), payerName: payer } }),
      'Payment reference submitted. We will confirm after matching it on our statement.',
    )
    if (r) {
      setRef('')
    }
  }
  const cancel = async () => {
    if (!cur) return
    await run(() => cancelInrDeposit({ data: { id: cur.id } }))
  }

  return (
    <div className="grid gap-5 lg:grid-cols-5">
      <div className="space-y-4 lg:col-span-3">
        {!d.enabled && <RiskNote>Rupee deposits are temporarily paused by the administrator.</RiskNote>}
        {!me.emailVerified && <RiskNote>Email verification is required before creating a deposit.</RiskNote>}
        {isFirstDeposit && (
          <div className="rounded-xl border border-gold-500/30 bg-gold-900/40 p-4">
            <div className="eyebrow text-gold-400">Welcome offer · first rupee deposit</div>
            <div className="mt-2 flex flex-wrap gap-6 text-sm">
              <div>
                <div className="num text-2xl text-gold-300">+{pct}%</div>
                <div className="text-xs text-ink-400">deposit bonus (up to {fmtInr(max)})</div>
              </div>
              <div>
                <div className="num text-2xl text-gold-300">{fmtInr(giftAmt)}</div>
                <div className="text-xs text-ink-400">free welcome gift</div>
              </div>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-ink-400">{d.offer.text} Next tier: your 2nd deposit unlocks a +{secondPct}% boost up to {fmtInr(secondMax)} + {profitBoostPct}% strategy profit boost.</p>
          </div>
        )}
        {isSecondDeposit && (
          <div className="rounded-xl border border-em-500/35 bg-em-900/35 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="eyebrow text-em-300">2nd Deposit Boost Unlocked</div>
              <span className="pill bg-em-900 text-em-300">Elevated Profit Tier</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-6 text-sm">
              <div>
                <div className="num text-2xl text-em-300">+{secondPct}%</div>
                <div className="text-xs text-ink-400">boost bonus (up to {fmtInr(secondMax)})</div>
              </div>
              <div>
                <div className="num text-2xl text-em-300">{fmtInr(secondGift)}</div>
                <div className="text-xs text-ink-400">2nd-deposit loyalty gift</div>
              </div>
              {profitBoostPct > 0 && (
                <div>
                  <div className="num text-2xl text-gold-300">+{profitBoostPct}%</div>
                  <div className="text-xs text-ink-400">automated strategy profit boost</div>
                </div>
              )}
            </div>
            <p className="mt-3 text-xs leading-relaxed text-ink-400">{d.offer.secondText}</p>
          </div>
        )}
        {!cur ? (
          <Card
            title="New rupee deposit"
            right={
              <span className="text-xs text-ink-400">
                INR balance <span className="num text-ink-100">{fmtInr(balanceInr, 2)}</span>
              </span>
            }
          >
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => setMethod('upi')}
                className={cx(
                  'rounded-xl border p-3 text-left text-sm transition',
                  method === 'upi' ? 'border-em-600 bg-em-900/40' : 'border-ink-700 hover:border-ink-500',
                )}
              >
                <div className="font-medium">UPI</div>
                <div className="mt-1 text-xs text-ink-400">{UPI_APPS.join(' · ')}</div>
                <div className="mt-1 text-xs text-ink-500">Instant · scan QR or pay to UPI ID</div>
              </button>
              <button
                onClick={() => setMethod('bank')}
                className={cx(
                  'rounded-xl border p-3 text-left text-sm transition',
                  method === 'bank' ? 'border-em-600 bg-em-900/40' : 'border-ink-700 hover:border-ink-500',
                )}
              >
                <div className="font-medium">Bank transfer</div>
                <div className="mt-1 text-xs text-ink-400">IMPS · NEFT · RTGS</div>
                <div className="mt-1 text-xs text-ink-500">Any Indian bank account</div>
              </button>
            </div>
            <div className="mt-4">
              <Field
                label="Amount (INR)"
                hint={`Minimum ${fmtInr(d.depositMin)} · Maximum ${fmtInr(d.depositMax)} per transfer`}
              >
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400">₹</span>
                  <input
                    className="input num pl-7"
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
                  />
                </div>
              </Field>
              <div className="mt-2 flex flex-wrap gap-1">
                {[500, 1000, 2000, 5000, 10000].map((v) => (
                  <button
                    key={v}
                    className="rounded-md border border-ink-700 px-2 py-1 text-xs text-ink-300 hover:border-ink-500"
                    onClick={() => setAmount(String(v))}
                  >
                    {fmtInr(v)}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-4 space-y-1 rounded-xl bg-ink-900 p-4 text-xs text-ink-400">
              <div className="flex justify-between">
                <span>You pay</span>
                <span className="num text-ink-200">{fmtInr(amt, 2)}</span>
              </div>
              <div className="flex justify-between">
                <span>Platform fee</span>
                <span className="text-ink-200">None</span>
              </div>
              <div className="flex justify-between">
                <span>Credited to INR balance after confirmation</span>
                <span className="num text-ink-100">{fmtInr(amt, 2)}</span>
              </div>
              {(isFirstDeposit || isSecondDeposit) && amt > 0 && (
                <>
                  <div className={cx('flex justify-between', isSecondDeposit ? 'text-em-300' : 'text-gold-300')}>
                    <span>{isSecondDeposit ? `2nd Deposit Boost (${secondPct}%)` : `First-deposit bonus (${pct}%)`}</span>
                    <span className="num">+{fmtInr(activeBonus, 2)}</span>
                  </div>
                  <div className={cx('flex justify-between', isSecondDeposit ? 'text-em-300' : 'text-gold-300')}>
                    <span>{isSecondDeposit ? '2nd-deposit loyalty gift' : 'Welcome gift'}</span>
                    <span className="num">+{fmtInr(activeGift)}</span>
                  </div>
                  {isSecondDeposit && profitBoostPct > 0 && (
                    <div className="flex justify-between text-gold-300">
                      <span>Strategy profit boost unlocked on confirmation</span>
                      <span className="num">+{profitBoostPct}%</span>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-ink-700 pt-1 text-sm">
                    <span className="text-ink-300">Total credited (INR)</span>
                    <span className="num text-em-300">{fmtInr(amt + activeBonus + activeGift, 2)}</span>
                  </div>
                </>
              )}
              <div className="flex justify-between border-t border-ink-700 pt-1">
                <span>Conversion to USDT</span>
                <span className="text-ink-200">Optional, from Wallet · {d.convertFeePct}% fee</span>
              </div>
            </div>
            <button
              className="btn btn-primary mt-4"
              disabled={busy || !d.enabled || !me.emailVerified || amt < d.depositMin || amt > d.depositMax}
              onClick={create}
            >
              Get payment details
            </button>
          </Card>
        ) : (
          <Card
            title={`Pay exactly ${fmtInr(cur.amountInr, 2)} via ${cur.method === 'upi' ? 'UPI' : 'bank transfer'}`}
            right={<Status s={cur.status} />}
          >
            <div className="grid gap-5 sm:grid-cols-[200px_1fr]">
              {cur.method === 'upi' ? (
                <div className="mx-auto grid h-[200px] w-[200px] place-items-center rounded-xl border border-ink-700 bg-ink-900 sm:mx-0">
                  {qr ? <img src={qr} alt="UPI payment QR" className="rounded-lg" /> : <span className="text-xs text-ink-500">QR</span>}
                </div>
              ) : (
                <div className="hidden sm:block" />
              )}
              <div className="text-sm">
                {cur.method === 'upi' ? (
                  <>
                    <div className="label">UPI ID</div>
                    <div className="num flex items-center justify-between gap-2 rounded-lg border border-ink-700 bg-ink-900 p-3 text-sm">
                      <span className="truncate">{d.upiId}</span>
                      <Copy text={d.upiId} />
                    </div>
                    <div className="mt-2 text-xs text-ink-400">
                      Payee: <span className="text-ink-200">{d.payeeName}</span> · Add note{' '}
                      <span className="num text-ink-200">VX-{cur.id}</span>
                    </div>
                    <a href={upiLink} className="btn btn-gold btn-sm mt-3 sm:hidden">
                      Open UPI app
                    </a>
                  </>
                ) : (
                  <>
                    <div className="label">Bank account</div>
                    <div className="space-y-1 rounded-lg border border-ink-700 bg-ink-900 p-3 text-xs">
                      {[
                        ['Account holder', d.bank.holder],
                        ['Bank', d.bank.bank],
                        ['Account number', d.bank.account],
                        ['IFSC', d.bank.ifsc],
                      ].map(([k, v]) => (
                        <div key={k} className="flex items-center justify-between gap-3">
                          <span className="text-ink-400">{k}</span>
                          <span className="num flex items-center gap-2 text-ink-100">
                            {v}
                            {(k === 'Account number' || k === 'IFSC') && <Copy text={v} />}
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="mt-2 text-xs text-ink-400">
                      Use remark <span className="num text-ink-200">VX-{cur.id}</span>. IMPS is instant; NEFT may take up to 2 hours.
                    </div>
                  </>
                )}
                <ul className="mt-4 space-y-1 text-xs text-ink-400">
                  <li>· Pay from an account or UPI ID in your own name (KYC name must match for withdrawals).</li>
                  <li>
                    · You receive <span className="num text-ink-200">{fmtInr(cur.amountInr, 2)}</span> in your INR balance. Nothing is converted to USDT unless you choose to (fee {d.convertFeePct}%).
                  </li>
                  <li>· Window expires {fmtDate(cur.expiresAt)}.</li>
                </ul>
              </div>
            </div>
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <Field
                label={cur.method === 'upi' ? 'UPI transaction ID (UTR)' : 'Bank reference / UTR number'}
                hint="Shown in your payment app or bank statement after paying"
              >
                <input
                  className="input num"
                  value={ref}
                  onChange={(e) => setRef(e.target.value.toUpperCase())}
                  placeholder={cur.method === 'upi' ? '12-digit UTR' : 'e.g. IMPS reference'}
                />
              </Field>
              <Field label="Name on the paying account">
                <input className="input" value={payer} onChange={(e) => setPayer(e.target.value)} />
              </Field>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                className="btn btn-primary"
                disabled={busy || ref.replace(/\s/g, '').length < 12 || payer.trim().length < 2}
                onClick={submit}
              >
                I have paid — submit reference
              </button>
              <button className="btn btn-ghost" disabled={busy} onClick={cancel}>
                Cancel
              </button>
            </div>
          </Card>
        )}
        <RiskNote>
          Rupee payments are matched manually against our UPI and bank statements by an administrator before any balance changes, usually within a few hours during business hours. Duplicate reference numbers are rejected. Rupees are credited as rupees: your INR balance is separate from USDT and is only exchanged when you explicitly convert on the Wallet page, where the {d.convertFeePct}% conversion fee is shown before you confirm.
        </RiskNote>
      </div>

      <Card className="lg:col-span-2" title="Rupee deposit history" pad={false}>
        {deposits.length ? (
          <div className="divide-y divide-ink-800">
            {deposits.map((h) => (
              <div key={h.id} className="px-5 py-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className="num">
                    {fmtInr(h.amountInr, 2)} <span className="text-xs text-ink-400">INR</span>
                  </span>
                  <Status s={h.status} />
                </div>
                <div className="mt-1 flex justify-between text-xs text-ink-400">
                  <span>
                    {h.method.toUpperCase()} · {fmtDate(h.createdAt)}
                  </span>
                  <span className="num">{h.reference ? short(h.reference, 6) : 'no reference yet'}</span>
                </div>
                {h.status === 'confirmed' && (h.bonusInr > 0 || h.giftInr > 0) && (
                  <div className="mt-1 text-xs text-em-300">
                    Deposit offer: +{fmtInr(h.bonusInr, 2)} bonus{h.giftInr > 0 && ` + ${fmtInr(h.giftInr)} gift`}
                  </div>
                )}
                {h.status === 'pending' && h.reference && (
                  <div className="mt-1 text-xs text-gold-300">Awaiting statement match</div>
                )}
                {h.reason && <div className="mt-1 text-xs text-rose-400">{h.reason}</div>}
              </div>
            ))}
          </div>
        ) : (
          <Empty title="No rupee deposits yet" body="Your first confirmed deposit unlocks the welcome offer, and your 2nd deposit unlocks the Boost." />
        )}
      </Card>
    </div>
  )
}
