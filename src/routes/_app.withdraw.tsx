import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { getWithdrawInfo, createWithdrawal, requestWithdrawCode, getInrInfo, createInrWithdrawal } from '../server/wallet'
import { z } from 'zod'
import { isValidAddress, isValidUpi, isValidIfsc, isValidAccountNumber } from '../lib/validate'
import { useWorkspace } from '../lib/workspace-store'
import {
  DAILY_COUNT_LIMIT_ERROR,
  compute24hWithdrawalQuota,
  type Withdrawal24hQuota,
} from '../lib/withdraw-limits'
import { Card, Field, fmt, fmtInr, Status, fmtDate, short, useAction, Empty, RiskNote, Modal, useToast, Tabs, cx } from '../components/ui'
export const Route = createFileRoute('/_app/withdraw')({ validateSearch: z.object({ rail: z.enum(['usdt', 'inr']).optional().catch(undefined) }), loaderDeps: ({ search }) => ({ rail: search.rail ?? 'usdt' }), loader: async ({ deps }) => deps.rail === 'inr' ? { rail: 'inr' as const, inr: await getInrInfo() } : { rail: 'usdt' as const, usdt: await getWithdrawInfo() }, component: WithdrawPage })
const STEPS = ['pending', 'under_review', 'approved', 'processing', 'completed']

function useWithdrawalQuota(fallbackCrypto: Array<{ status?: string; createdAt?: string }> = [], fallbackInr: Array<{ status?: string; createdAt?: string }> = []) {
  const ws = useWorkspace()
  return useMemo(() => {
    const cryptoList = ws.ready && (ws.withdrawals.length > 0 || ws.userDoc) ? ws.withdrawals : fallbackCrypto
    const inrList = ws.ready && (ws.inrWithdrawals.length > 0 || ws.userDoc) ? ws.inrWithdrawals : fallbackInr
    return compute24hWithdrawalQuota(cryptoList, inrList)
  }, [ws.ready, ws.withdrawals, ws.inrWithdrawals, ws.userDoc, fallbackCrypto, fallbackInr])
}

function QuotaNotice({ quota }: { quota: Withdrawal24hQuota }) {
  return (
    <div
      className={cx(
        'flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs',
        quota.remaining > 0
          ? 'border-ink-700 bg-ink-900/70 text-ink-300'
          : 'border-rose-500/35 bg-rose-900/35 text-rose-400',
      )}
    >
      <span className="font-medium">
        24h Withdrawals:{' '}
        <span className={cx('num', quota.remaining > 0 ? 'text-em-300' : 'text-rose-400')}>
          {quota.remaining} / {quota.limit} remaining
        </span>
      </span>
      <span className="text-[11px] opacity-85">
        {quota.remaining === 0 && quota.resetLabel
          ? `${DAILY_COUNT_LIMIT_ERROR} Resets in ${quota.resetLabel}.`
          : 'Max 2 requests per rolling 24 hours'}
      </span>
    </div>
  )
}

type OtpUiState = {
  sent: boolean
  fallback: boolean
  maskedEmail?: string
  devCode?: string
  cooldown: number
}

function WithdrawConfirmModal({
  open,
  onClose,
  title,
  summary,
  twoFactorEnabled,
  busy,
  code,
  setCode,
  otp,
  onSendOtp,
  onSubmit,
}: {
  open: boolean
  onClose: () => void
  title: string
  summary: ReactNode
  twoFactorEnabled?: boolean
  busy: boolean
  code: string
  setCode: (v: string) => void
  otp: OtpUiState
  onSendOtp: () => void
  onSubmit: () => void
}) {
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div className="space-y-1 text-sm text-ink-300">{summary}</div>
      {otp.sent && (
        <div className="mt-3 rounded-xl border border-em-500/30 bg-em-900/35 px-3 py-2 text-xs text-em-300">
          Verification code emailed to <span className="font-medium">{otp.maskedEmail}</span> (valid 10 minutes).
        </div>
      )}
      {otp.fallback && otp.devCode && (
        <div className="mt-3 rounded-xl border border-gold-500/30 bg-gold-900/40 px-3 py-2 text-xs text-gold-300">
          In-app security inbox code: <span className="num font-semibold">{otp.devCode}</span> (expires in 10 minutes).
        </div>
      )}
      <div className="mt-4">
        <Field
          label={twoFactorEnabled && !otp.sent && !otp.fallback ? 'Authenticator code' : '6-digit email verification code'}
          hint={twoFactorEnabled ? 'Enter your 6-digit authenticator code or request an email code below' : 'Expires 10 minutes after issue'}
        >
          <input
            className="input num"
            maxLength={6}
            inputMode="numeric"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            autoFocus
          />
        </Field>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2 text-xs">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={busy || otp.cooldown > 0}
          onClick={onSendOtp}
        >
          {otp.cooldown > 0
            ? `Resend code (${otp.cooldown}s)`
            : otp.sent || otp.fallback
              ? 'Resend email code'
              : 'Send email OTP'}
        </button>
        <span className="text-[11px] text-ink-500">Single-use 6-digit security code</span>
      </div>
      <button className="btn btn-primary mt-4 w-full" disabled={busy || code.length !== 6} onClick={onSubmit}>
        {busy ? 'Submitting…' : 'Confirm withdrawal'}
      </button>
    </Modal>
  )
}

function WithdrawPage() {
  const data = Route.useLoaderData(); const router = useRouter()
  const go = (rail: 'usdt' | 'inr') => router.navigate({ to: '/withdraw', search: { rail } })
  return <div className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-3"><Tabs value={data.rail} onChange={go} tabs={[{ id: 'usdt', label: 'USDT · crypto' }, { id: 'inr', label: '₹ INR · UPI / Bank' }]} /><span className="text-xs text-ink-500">{data.rail === 'inr' ? 'Paid out in rupees to your UPI ID or bank account' : 'On-chain USDT to your wallet'}</span></div>{data.rail === 'inr' ? <InrWithdraw d={data.inr} /> : <UsdtWithdraw d={data.usdt} />}</div>
}
type UsdtInfo = Awaited<ReturnType<typeof getWithdrawInfo>>
type InrInfo = Awaited<ReturnType<typeof getInrInfo>>
function UsdtWithdraw({ d }: { d: UsdtInfo }) {
  const { me } = Route.useRouteContext(); const ws = useWorkspace(); const { run, busy } = useAction(); const toast = useToast()
  const [net, setNet] = useState<'TRC20' | 'ERC20' | 'BEP20'>('TRC20'); const [addr, setAddr] = useState(''); const [amount, setAmount] = useState(''); const [confirm, setConfirm] = useState(false); const [code, setCode] = useState('')
  const [otp, setOtp] = useState<OtpUiState>({ sent: false, fallback: false, cooldown: 0 })
  useEffect(() => {
    if (otp.cooldown <= 0) return
    const id = window.setInterval(() => setOtp((o) => ({ ...o, cooldown: Math.max(0, o.cooldown - 1) })), 1000)
    return () => window.clearInterval(id)
  }, [otp.cooldown])
  const amt = +amount || 0; const nf = d.networkFee[net]; const comm = amt * d.commissionPct / 100; const recv = amt - nf - comm; const addrOk = addr ? isValidAddress(net, addr) : null
  const history = ws.ready && (ws.withdrawals.length > 0 || ws.userDoc) ? ws.withdrawals : d.history
  const quota = useWithdrawalQuota(d.history, [])
  const blocked = quota.remaining <= 0
    ? DAILY_COUNT_LIMIT_ERROR
    : !me.emailVerified
      ? 'Verify your email first.'
      : me.kycStatus !== 'approved'
        ? 'KYC approval is required before withdrawing.'
        : null
  const sendOtp = async () => {
    const r = await run(() => requestWithdrawCode({ amountLabel: `${fmt(amt)} USDT`, currency: net, destination: short(addr, 8) }))
    if (!r) return false
    setOtp({ sent: r.sent, fallback: r.fallback, maskedEmail: r.maskedEmail, devCode: r.devCode, cooldown: r.cooldownSec })
    if (r.sent) toast('ok', `Verification code sent to ${r.maskedEmail}`)
    else if (r.devCode) toast('info', `Verification code added to your Security Inbox: ${r.devCode}`)
    return true
  }
  const openConfirm = async () => {
    if (quota.remaining <= 0) {
      toast('err', DAILY_COUNT_LIMIT_ERROR)
      return
    }
    if (!me.twoFactorEnabled) {
      const sentOk = await sendOtp()
      if (!sentOk) return
    }
    setConfirm(true)
  }
  const submit = async () => {
    if (quota.remaining <= 0) {
      toast('err', DAILY_COUNT_LIMIT_ERROR)
      return
    }
    const r = await run(() => createWithdrawal({ data: { network: net, address: addr, amount: amt, code } }), 'Withdrawal submitted')
    if (r) { setConfirm(false); setAmount(''); setCode(''); setOtp({ sent: false, fallback: false, cooldown: 0 }) }
  }
  return <div className="grid gap-5 lg:grid-cols-5"><div className="space-y-4 lg:col-span-3">
    <QuotaNotice quota={quota} />
    {blocked && quota.remaining > 0 && <RiskNote>{blocked} {me.kycStatus !== 'approved' && <Link to="/kyc" className="underline">Start verification</Link>}</RiskNote>}
    <Card title="Withdraw USDT"><div className="grid grid-cols-3 gap-2">{(['TRC20', 'BEP20', 'ERC20'] as const).map((n) => <button key={n} onClick={() => setNet(n)} className={cx('rounded-xl border p-3 text-left text-sm', net === n ? 'border-em-600 bg-em-900/40' : 'border-ink-700 hover:border-ink-500')}><div className="font-medium">{n}</div><div className="mt-1 text-xs text-ink-400">Fee {fmt(d.networkFee[n])}</div></button>)}</div>
      <div className="mt-4 space-y-4"><Field label="Destination address" error={addrOk === false ? `Not a valid ${net} address` : undefined}><input className="input num" value={addr} onChange={(e) => setAddr(e.target.value.trim())} placeholder={net === 'TRC20' ? 'T…' : '0x…'} /></Field><Field label="Amount (USDT)" hint={`Min ${d.min} · Daily limit ${fmt(d.dailyLimit, 0)} · Used today ${fmt(d.usedToday)}`}><input className="input num" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field></div>
      <div className="mt-4 space-y-1 rounded-xl bg-ink-900 p-4 text-xs text-ink-400"><div className="flex justify-between"><span>Network fee</span><span className="num text-ink-200">{fmt(nf)} USDT</span></div><div className="flex justify-between"><span>Platform commission ({d.commissionPct}%)</span><span className="num text-ink-200">{fmt(comm)} USDT</span></div><div className="flex justify-between border-t border-ink-700 pt-1 text-sm"><span>You receive</span><span className={cx('num', recv > 0 ? 'text-ink-100' : 'text-rose-400')}>{fmt(Math.max(0, recv))} USDT</span></div></div>
      <button className="btn btn-primary mt-4 w-full sm:w-auto" disabled={busy || !!blocked || !addrOk || amt < d.min || recv <= 0} onClick={openConfirm}>Continue</button></Card>
    <RiskNote>Withdrawals move through Pending → Under review → Approved → Processing → Completed (maximum 2 withdrawals per 24 hours). Large amounts, new accounts and accounts without 2FA are routed to review. Funds are locked immediately and returned in full if a request is rejected or fails.</RiskNote></div>
  <Card className="lg:col-span-2" title="Withdrawal history" pad={false}>{history.length ? <div className="divide-y divide-ink-800">{history.map((w) => <div key={w.id} className="px-5 py-3 text-sm"><div className="flex items-center justify-between"><span className="num">{fmt(w.amount)} USDT</span><Status s={w.status} /></div><div className="mt-1 flex justify-between text-xs text-ink-400"><span>{w.network} · {fmtDate(w.createdAt)}</span><span className="num">{short(w.address, 6)}</span></div>{!['rejected', 'failed'].includes(w.status) && <div className="mt-2 flex gap-1">{STEPS.map((s, i) => <span key={s} className={cx('h-1 flex-1 rounded', i <= STEPS.indexOf(w.status) ? 'bg-em-500' : 'bg-ink-700')} />)}</div>}{w.txHash && <div className="num mt-1 text-xs text-em-300">Tx {short(w.txHash, 10)}</div>}{w.reason && <div className="mt-1 text-xs text-rose-400">{w.reason}</div>}</div>)}</div> : <Empty title="No withdrawals yet" />}</Card>
  <WithdrawConfirmModal
    open={confirm}
    onClose={() => setConfirm(false)}
    title="Confirm withdrawal"
    twoFactorEnabled={me.twoFactorEnabled}
    busy={busy}
    code={code}
    setCode={setCode}
    otp={otp}
    onSendOtp={sendOtp}
    onSubmit={submit}
    summary={
      <>
        <div className="flex justify-between"><span>Send</span><span className="num">{fmt(amt)} USDT via {net}</span></div>
        <div className="flex justify-between"><span>To</span><span className="num text-xs">{addr}</span></div>
        <div className="flex justify-between"><span>Receivable</span><span className="num text-ink-100">{fmt(recv)} USDT</span></div>
      </>
    }
  /></div>
}

const INR_STEPS = ['pending', 'under_review', 'approved', 'processing', 'completed']
const INR_WITHDRAW_PRESETS = [1000, 2000, 5000, 10000]
function InrWithdraw({ d }: { d: InrInfo }) {
  const { me } = Route.useRouteContext(); const ws = useWorkspace(); const { run, busy } = useAction(); const toast = useToast()
  const [method, setMethod] = useState<'upi' | 'bank'>('upi'); const [amount, setAmount] = useState(''); const [upi, setUpi] = useState(''); const [bank, setBank] = useState({ holder: me.name, account: '', ifsc: '', bank: '' }); const [confirm, setConfirm] = useState(false); const [code, setCode] = useState('')
  const [otp, setOtp] = useState<OtpUiState>({ sent: false, fallback: false, cooldown: 0 })
  useEffect(() => {
    if (otp.cooldown <= 0) return
    const id = window.setInterval(() => setOtp((o) => ({ ...o, cooldown: Math.max(0, o.cooldown - 1) })), 1000)
    return () => window.clearInterval(id)
  }, [otp.cooldown])
  const liveBalanceInr = ws.userDoc ? ws.getBalance('INR', 'live') : d.balanceInr
  const liveBalanceUsdt = ws.userDoc ? ws.getBalance('USDT', 'live') : d.balanceUsdt
  const liveWithdrawals = ws.ready && (ws.inrWithdrawals.length > 0 || ws.userDoc) ? ws.inrWithdrawals : d.withdrawals
  const quota = useWithdrawalQuota([], d.withdrawals)
  const effectiveMin = Math.max(1000, Number(ws.settings?.inr_withdraw_min ?? d.withdrawMin ?? 1000))
  const amt = +amount || 0; const fee = amt * d.withdrawFeePct / 100; const recv = amt - fee; const maxInr = Math.floor(liveBalanceInr * 100) / 100
  const minError = amt > 0 && amt < effectiveMin ? (effectiveMin === 1000 ? 'Minimum withdrawal amount is ₹1,000.' : `Minimum withdrawal amount is ${fmtInr(effectiveMin)}.`) : amt > liveBalanceInr ? 'Amount exceeds your available INR balance.' : undefined
  const upiOk = upi ? isValidUpi(upi) : null; const accOk = bank.account ? isValidAccountNumber(bank.account) : null; const ifscOk = bank.ifsc ? isValidIfsc(bank.ifsc) : null
  const destOk = method === 'upi' ? upiOk === true : accOk === true && ifscOk === true && bank.holder.trim().length >= 2
  const blocked = quota.remaining <= 0
    ? DAILY_COUNT_LIMIT_ERROR
    : !d.enabled
      ? 'Rupee withdrawals are temporarily paused.'
      : !me.emailVerified
        ? 'Verify your email first.'
        : me.kycStatus !== 'approved'
          ? 'KYC approval is required before withdrawing.'
          : null
  const sendOtp = async () => {
    const dest = method === 'upi' ? upi : `${bank.holder} · …${bank.account.slice(-4)}`
    const r = await run(() => requestWithdrawCode({ amountLabel: fmtInr(amt, 2), currency: `INR (${method.toUpperCase()})`, destination: dest }))
    if (!r) return false
    setOtp({ sent: r.sent, fallback: r.fallback, maskedEmail: r.maskedEmail, devCode: r.devCode, cooldown: r.cooldownSec })
    if (r.sent) toast('ok', `Verification code sent to ${r.maskedEmail}`)
    else if (r.devCode) toast('info', `Verification code added to your Security Inbox: ${r.devCode}`)
    return true
  }
  const openConfirm = async () => {
    if (quota.remaining <= 0) {
      toast('err', DAILY_COUNT_LIMIT_ERROR)
      return
    }
    if (amt < effectiveMin) {
      toast('err', effectiveMin === 1000 ? 'Minimum withdrawal amount is ₹1,000.' : `Minimum withdrawal amount is ${fmtInr(effectiveMin)}.`)
      return
    }
    if (!me.twoFactorEnabled) {
      const sentOk = await sendOtp()
      if (!sentOk) return
    }
    setConfirm(true)
  }
  const submit = async () => {
    if (quota.remaining <= 0) {
      toast('err', DAILY_COUNT_LIMIT_ERROR)
      return
    }
    if (amt < effectiveMin) {
      toast('err', effectiveMin === 1000 ? 'Minimum withdrawal amount is ₹1,000.' : `Minimum withdrawal amount is ${fmtInr(effectiveMin)}.`)
      return
    }
    const r = await run(() => createInrWithdrawal({ data: { method, amountInr: amt, code, upiId: method === 'upi' ? upi : undefined, ...(method === 'bank' ? bank : {}) } }), 'Withdrawal submitted')
    if (r) { setConfirm(false); setAmount(''); setCode(''); setOtp({ sent: false, fallback: false, cooldown: 0 }) }
  }
  return <div className="grid gap-5 lg:grid-cols-5"><div className="space-y-4 lg:col-span-3">
    <QuotaNotice quota={quota} />
    {blocked && quota.remaining > 0 && <RiskNote>{blocked} {me.kycStatus !== 'approved' && d.enabled && me.emailVerified && <Link to="/kyc" className="underline">Start verification</Link>}</RiskNote>}
    <Card title="Withdraw rupees" right={<span className="text-xs text-ink-400">INR balance <span className="num text-ink-100">{fmtInr(liveBalanceInr, 2)}</span></span>}>
      <div className="grid grid-cols-2 gap-2">{(['upi', 'bank'] as const).map((m) => <button key={m} onClick={() => setMethod(m)} className={cx('rounded-xl border p-3 text-left text-sm', method === m ? 'border-em-600 bg-em-900/40' : 'border-ink-700 hover:border-ink-500')}><div className="font-medium">{m === 'upi' ? 'UPI' : 'Bank (IMPS / NEFT)'}</div><div className="mt-1 text-xs text-ink-400">{m === 'upi' ? 'To any UPI ID' : 'To Indian bank account'}</div></button>)}</div>
      <div className="mt-4 space-y-4">{method === 'upi' ? <Field label="Your UPI ID" error={upiOk === false ? 'Not a valid UPI ID (name@bank)' : undefined}><input className="input num" value={upi} onChange={(e) => setUpi(e.target.value.trim())} placeholder="yourname@upi" /></Field> : <div className="grid gap-3 sm:grid-cols-2"><Field label="Account holder name"><input className="input" value={bank.holder} onChange={(e) => setBank({ ...bank, holder: e.target.value })} /></Field><Field label="Bank name (optional)"><input className="input" value={bank.bank} onChange={(e) => setBank({ ...bank, bank: e.target.value })} /></Field><Field label="Account number" error={accOk === false ? '9–18 digits' : undefined}><input className="input num" inputMode="numeric" value={bank.account} onChange={(e) => setBank({ ...bank, account: e.target.value.replace(/\D/g, '') })} /></Field><Field label="IFSC code" error={ifscOk === false ? 'Format: ABCD0123456' : undefined}><input className="input num uppercase" value={bank.ifsc} onChange={(e) => setBank({ ...bank, ifsc: e.target.value.toUpperCase().trim() })} /></Field></div>}
        <Field label="Amount (INR)" hint={`Min ${fmtInr(effectiveMin)} · Available ${fmtInr(liveBalanceInr, 2)} · Daily limit ${fmtInr(d.withdrawDailyLimit)} · Used today ${fmtInr(d.usedToday)}`} error={minError}>
          <div className="relative"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400">₹</span><input type="number" min={effectiveMin} step="0.01" className="input num pl-7 pr-14" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} placeholder={String(effectiveMin)} /><button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md border border-ink-700 px-2 py-0.5 text-xs text-ink-300 hover:border-ink-500" onClick={() => setAmount(String(Math.max(0, maxInr)))}>Max</button></div>
          <div className="mt-2 flex flex-wrap gap-1.5">{INR_WITHDRAW_PRESETS.filter((p) => p >= effectiveMin).map((p) => <button key={p} type="button" onClick={() => setAmount(String(p))} className={cx('rounded-lg border px-2.5 py-1 text-xs num', amt === p ? 'border-em-500 bg-em-900/40 text-em-300' : 'border-ink-700 text-ink-300 hover:border-ink-500')}>{fmtInr(p)}</button>)}</div>
        </Field></div>
      {liveBalanceInr < effectiveMin && liveBalanceUsdt > 0 && <div className="mt-4 rounded-xl border border-ink-700 bg-ink-900 p-3 text-xs text-ink-400">Rupee payouts are made from your INR balance only (min {fmtInr(effectiveMin)}). You hold <span className="num text-ink-200">{fmt(liveBalanceUsdt)} USDT</span>; <Link to="/wallet" className="text-em-300">convert USDT to INR</Link> on the Wallet page first ({d.convertFeePct}% conversion fee).</div>}
      <div className="mt-4 space-y-1 rounded-xl bg-ink-900 p-4 text-xs text-ink-400"><div className="flex justify-between"><span>Debited from INR balance</span><span className="num text-ink-200">{fmtInr(amt, 2)}</span></div><div className="flex justify-between"><span>Payout fee ({d.withdrawFeePct}%)</span><span className="num text-ink-200">{fmtInr(fee, 2)}</span></div><div className="flex justify-between border-t border-ink-700 pt-1 text-sm"><span>You receive</span><span className={cx('num', recv > 0 ? 'text-ink-100' : 'text-rose-400')}>{fmtInr(Math.max(0, recv), 2)}</span></div></div>
      <button className="btn btn-primary mt-4 w-full sm:w-auto" disabled={busy || !!blocked || !destOk || amt < effectiveMin || recv <= 0 || amt > liveBalanceInr} onClick={openConfirm}>Continue</button></Card>
    <RiskNote>Minimum rupee withdrawal is {fmtInr(effectiveMin)} (maximum 2 requests per rolling 24 hours). Payouts follow staged review and are sent via UPI or IMPS/NEFT. The rupee amount is reserved from your INR balance immediately and returned in full if a request is rejected or fails. The payout account must be in your KYC-verified name.</RiskNote></div>
  <Card className="lg:col-span-2" title="Rupee withdrawal history" pad={false}>{liveWithdrawals.length ? <div className="divide-y divide-ink-800">{liveWithdrawals.map((w) => <div key={w.id} className="px-5 py-3 text-sm"><div className="flex items-center justify-between"><span className="num">{fmtInr(w.receivableInr, 2)} <span className="text-xs text-ink-400">INR</span></span><Status s={w.status} /></div><div className="mt-1 flex justify-between text-xs text-ink-400"><span>{w.method.toUpperCase()} · {fmtDate(w.createdAt)}</span><span className="num">{w.payout.upiId ?? (w.payout.account ? `…${w.payout.account.slice(-4)}` : '')}</span></div>{!['rejected', 'failed'].includes(w.status) && <div className="mt-2 flex gap-1">{INR_STEPS.map((s, i) => <span key={s} className={cx('h-1 flex-1 rounded', i <= INR_STEPS.indexOf(w.status) ? 'bg-em-500' : 'bg-ink-700')} />)}</div>}{w.reference && <div className="num mt-1 text-xs text-em-300">Ref {w.reference}</div>}{w.reason && <div className="mt-1 text-xs text-rose-400">{w.reason}</div>}</div>)}</div> : <Empty title="No rupee withdrawals yet" />}</Card>
  <WithdrawConfirmModal
    open={confirm}
    onClose={() => setConfirm(false)}
    title="Confirm rupee withdrawal"
    twoFactorEnabled={me.twoFactorEnabled}
    busy={busy}
    code={code}
    setCode={setCode}
    otp={otp}
    onSendOtp={sendOtp}
    onSubmit={submit}
    summary={
      <>
        <div className="flex justify-between"><span>Payout</span><span className="num">{fmtInr(recv, 2)} via {method.toUpperCase()}</span></div>
        <div className="flex justify-between"><span>To</span><span className="num text-xs">{method === 'upi' ? upi : `${bank.holder} · …${bank.account.slice(-4)} · ${bank.ifsc}`}</span></div>
        <div className="flex justify-between"><span>Debited from INR balance</span><span className="num text-ink-100">{fmtInr(amt, 2)}</span></div>
      </>
    }
  /></div>
}
