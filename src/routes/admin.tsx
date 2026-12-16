import { Link, createFileRoute, redirect, useRouter } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { z } from 'zod'
import { adminAction } from '../server/admin'
import { AdminRealtimeProvider, useAdminRealtime } from '../lib/admin-store'
import { AppShell } from '../components/Shell'
import { Stat, Card, fmt, fmtInr, Status, fmtDate, short, useAction, Empty, Modal, Field, DemoTag, Tabs, cx, useToast } from '../components/ui'
import { Bars } from '../components/Charts'
const KINDS = ['overview', 'users', 'kyc', 'deposits', 'withdrawals', 'inr_deposits', 'inr_withdrawals', 'pairs', 'bots', 'orders', 'nfts', 'campaigns', 'settings', 'audit'] as const
type Kind = (typeof KINDS)[number]
export const Route = createFileRoute('/admin')({
  ssr: false,
  validateSearch: z.object({ tab: z.enum(KINDS).optional().catch(undefined), q: z.string().optional() }),
  beforeLoad: ({ context, location }) => {
    if (typeof window === 'undefined') return { me: context.me as NonNullable<typeof context.me> }
    if (!context.me) throw redirect({ to: '/login', search: { redirect: location.pathname } })
    if (context.me.role !== 'admin') throw redirect({ to: '/dashboard' })
    return { me: context.me }
  },
  component: AdminRoot,
})

function AdminRoot() {
  const { me } = Route.useRouteContext()
  if (!me || me.role !== 'admin') return null
  return (
    <AdminRealtimeProvider enabled={true}>
      <Admin me={me} />
    </AdminRealtimeProvider>
  )
}

function Admin({ me }: { me: NonNullable<ReturnType<typeof Route.useRouteContext>['me']> }) {
  const { tab: tabQ, q } = Route.useSearch()
  const tab: Kind = tabQ ?? 'overview'
  const router = useRouter()
  const admin = useAdminRealtime()
  const { run, busy } = useAction()
  const toast = useToast()
  const [modal, setModal] = useState<{
    action: string
    id?: number | string
    userId?: string
    fields: Array<{ k: string; label: string; type?: string }>
    title: string
  } | null>(null)
  const [vals, setVals] = useState<Record<string, string>>({})
  const [search, setSearch] = useState(q ?? '')
  useEffect(() => {
    setSearch(q ?? '')
  }, [q])

  const act = (action: string, id?: number | string, payload: Record<string, unknown> = {}, userId?: string) =>
    run(() => adminAction({ data: { action, id, userId, payload } }), 'Done')

  const go = (t: Kind) => router.navigate({ to: '/admin', search: { tab: t, q: undefined } })
  const submitModal = async () => {
    if (!modal) return
    const payload: Record<string, unknown> = {}
    for (const f of modal.fields) payload[f.k] = f.type === 'number' ? Number(vals[f.k]) : vals[f.k]
    await act(modal.action, modal.id, payload, modal.userId)
    setModal(null)
    setVals({})
  }

  const [sv, setSv] = useState<Record<string, string>>({})
  useEffect(() => {
    if (tab === 'settings') {
      setSv(
        Object.fromEntries(
          Object.entries(admin.settings)
            .filter(([k]) => k !== 'seeded' && k !== 'demo_logins_disabled')
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)]),
        ),
      )
    }
  }, [tab, admin.settings])

  const o = admin.overview
  const filteredUsers = useMemo(() => {
    const term = (q ?? search).trim().toLowerCase()
    if (!term) return admin.users
    return admin.users.filter(
      (u) =>
        u.email.toLowerCase().includes(term) ||
        u.name.toLowerCase().includes(term) ||
        u.referralCode.toLowerCase().includes(term),
    )
  }, [admin.users, q, search])
  const kycQueue = useMemo(() => admin.users.filter((u) => u.kycStatus === 'pending'), [admin.users])
  const nftCollectionMap = useMemo(
    () => new Map(admin.nftCollections.map((c) => [c.id, c.name])),
    [admin.nftCollections],
  )
  const formatDepositRow = (d: (typeof admin.deposits)[number]) => ({
    d,
    email: admin.usersById.get(d.userId)?.email ?? '',
  })
  const formatWithdrawalRow = (w: (typeof admin.withdrawals)[number]) => ({
    w,
    email: admin.usersById.get(w.userId)?.email ?? '',
    kyc: admin.usersById.get(w.userId)?.kycStatus ?? 'none',
  })
  const formatInrDepositRow = (d: (typeof admin.inrDeposits)[number]) => ({
    d,
    email: admin.usersById.get(d.userId)?.email ?? '',
    name: admin.usersById.get(d.userId)?.name ?? '',
  })
  const formatInrWithdrawalRow = (w: (typeof admin.inrWithdrawals)[number]) => ({
    w,
    email: admin.usersById.get(w.userId)?.email ?? '',
    kyc: admin.usersById.get(w.userId)?.kycStatus ?? 'none',
  })
  const formatBotRow = (b: (typeof admin.bots)[number]) => ({
    b,
    email: admin.usersById.get(b.userId)?.email ?? '',
  })
  const formatNftRow = (n: (typeof admin.nfts)[number]) => ({
    n,
    c: nftCollectionMap.get(n.collectionId) ?? 'Collection',
  })

  return (
    <AppShell
      me={me}
      title="Administration"
      actions={
        <div className="flex items-center gap-1.5">
          <span className={cx('pill', admin.ready ? 'bg-em-900 text-em-300' : 'bg-ink-800 text-ink-400')}>
            {admin.ready ? 'live' : 'syncing'}
          </span>
          <span className="pill bg-gold-900 text-gold-300">admin</span>
        </div>
      }
    >
      <div className="space-y-5">
        <div className="overflow-x-auto">
          <Tabs
            small
            value={tab}
            onChange={go}
            tabs={KINDS.map((k) => ({
              id: k,
              label:
                k === 'kyc'
                  ? `KYC (${o.pendingKyc})`
                  : k === 'deposits'
                    ? `Deposits (${o.pendingDeposits})`
                    : k === 'withdrawals'
                      ? `Withdrawals (${o.pendingWithdrawals})`
                      : k === 'inr_deposits'
                        ? `₹ Deposits (${admin.inrDeposits.filter((x) => x.status === 'pending').length})`
                        : k === 'inr_withdrawals'
                          ? `₹ Withdrawals (${admin.inrWithdrawals.filter((x) => !['completed', 'rejected', 'failed'].includes(x.status)).length})`
                          : k[0].toUpperCase() + k.slice(1),
            }))}
          />
        </div>

        {tab === 'overview' && (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Stat accent="em" label="Registered users" value={o.users.total} sub={`${o.users.verified} KYC verified · ${o.users.active} active 7d · ${o.users.demo} demo`} />
              <Stat label="Total deposits (real)" value={`${fmt(o.deposits)} USDT`} sub={`${fmtInr(o.depositsInr, 2)} in rupees (separate balance)`} />
              <Stat label="Total withdrawals (real)" value={`${fmt(o.withdrawals)} USDT`} sub={`${fmtInr(o.withdrawalsInr, 2)} paid out in rupees`} />
              <Stat accent="gold" label="Platform revenue" value={`${fmt(o.revenue)} USDT`} sub={`+ ${fmtInr(o.revenueInr, 2)} · trading, NFT, payout and conversion fees`} />
              <Stat label="Trading volume (real)" value={`${fmt(o.tradingVolume)} USDT`} />
              <Stat label="NFT sales" value={`${fmt(o.nftSales)} USDT`} />
              <Stat label="Referral commissions paid" value={`${fmt(o.referralPaid, 4)} USDT`} />
              <Stat label="Queues" value={`${o.pendingDeposits} / ${o.pendingWithdrawals} / ${o.pendingKyc}`} sub="deposits / withdrawals / KYC" />
            </div>
            <div className="grid gap-3 lg:grid-cols-2">
              <Card title="USDT deposits vs withdrawals · last 30 days">
                {o.daily.length ? (
                  <>
                    <Bars rows={o.daily} keys={['dep', 'wd']} colors={['#2fab74', '#b8963f']} />
                    <div className="mt-2 flex gap-4 text-xs text-ink-400">
                      <span><span className="inline-block h-2 w-2 rounded-sm bg-em-500" /> Deposits</span>
                      <span><span className="inline-block h-2 w-2 rounded-sm bg-gold-500" /> Withdrawals</span>
                    </div>
                  </>
                ) : (
                  <Empty title="No USDT flows yet" body="Demo activity is excluded from platform statistics." />
                )}
              </Card>
              <Card title="₹ Rupee deposits vs payouts · last 30 days">
                {o.dailyInr.length ? (
                  <>
                    <Bars rows={o.dailyInr} keys={['dep', 'wd']} colors={['#2fab74', '#b8963f']} />
                    <div className="mt-2 flex gap-4 text-xs text-ink-400">
                      <span><span className="inline-block h-2 w-2 rounded-sm bg-em-500" /> Deposits (INR)</span>
                      <span><span className="inline-block h-2 w-2 rounded-sm bg-gold-500" /> Payouts (INR)</span>
                    </div>
                  </>
                ) : (
                  <Empty title="No rupee flows yet" body="INR is a separate balance; it is never mixed with USDT figures." />
                )}
              </Card>
            </div>
          </>
        )}

        {tab === 'users' && (
          <Card
            title="Users"
            right={
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  router.navigate({ to: '/admin', search: { tab, q: search || undefined } })
                }}
              >
                <input
                  className="input h-8 w-56 text-xs"
                  placeholder="Search name or email"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </form>
            }
            pad={false}
          >
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>User</th><th>Role</th><th>KYC</th><th className="text-right">USDT</th><th className="text-right">Locked</th><th className="text-right">INR</th><th>Tier</th><th>Status</th><th>Joined</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUsers.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <div className="flex items-center gap-2">{u.name}{u.isDemo && <DemoTag />}</div>
                        <div className="text-xs text-ink-400">{u.email}</div>
                      </td>
                      <td>
                        <select className="input h-7 w-auto text-xs" value={u.role} onChange={(e) => act('user.role', u.id, { role: e.target.value })}>
                          <option>user</option>
                          <option>support</option>
                          <option>admin</option>
                        </select>
                      </td>
                      <td><Status s={u.kycStatus} /></td>
                      <td className="num text-right">{fmt(u.balance)}</td>
                      <td className="num text-right text-ink-400">{fmt(u.locked)}</td>
                      <td className="num text-right">
                        {fmtInr(u.balanceInr, 2)}
                        {u.lockedInr > 0 && <div className="text-[10px] text-ink-500">{fmtInr(u.lockedInr, 2)} locked</div>}
                      </td>
                      <td className="text-gold-300">{u.tier}</td>
                      <td><Status s={u.status} /></td>
                      <td className="text-xs text-ink-400">{fmtDate(u.createdAt)}</td>
                      <td className="text-right whitespace-nowrap">
                        <button className="btn btn-ghost btn-sm" onClick={() => setModal({ action: 'user.adjust', id: u.id, title: `Adjust balance · ${u.email}`, fields: [{ k: 'amount', label: 'Amount (negative to debit)', type: 'number' }, { k: 'currency', label: 'Currency — type INR for rupees or USDT (blank = USDT)' }, { k: 'reason', label: 'Reason (audited)' }] })}>Adjust</button>{' '}
                        <button className="btn btn-ghost btn-sm" onClick={() => setModal({ action: 'notify.user', id: u.id, title: 'Send notification', fields: [{ k: 'title', label: 'Title' }, { k: 'body', label: 'Message' }] })}>Notify</button>{' '}
                        {u.status === 'active' ? (
                          <button className="btn btn-danger btn-sm" disabled={busy || u.id === me.id} onClick={() => act('user.suspend', u.id)}>Suspend</button>
                        ) : (
                          <button className="btn btn-primary btn-sm" onClick={() => act('user.activate', u.id)}>Activate</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {tab === 'kyc' && (
          <Card title="KYC review queue" pad={false}>
            {kycQueue.length ? (
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead><tr><th>User</th><th>Submitted data</th><th></th></tr></thead>
                  <tbody>
                    {kycQueue.map((u) => (
                      <tr key={u.id}>
                        <td>{u.name}<div className="text-xs text-ink-400">{u.email}</div></td>
                        <td className="text-xs text-ink-300">
                          {u.kycData && Object.entries(u.kycData).map(([k, v]) => (
                            <div key={k}><span className="text-ink-500">{k}:</span> {String(v)}</div>
                          ))}
                        </td>
                        <td className="text-right whitespace-nowrap">
                          <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => act('kyc.approve', u.id)}>Approve</button>{' '}
                          <button className="btn btn-danger btn-sm" onClick={() => setModal({ action: 'kyc.reject', id: u.id, title: 'Reject KYC', fields: [{ k: 'reason', label: 'Reason shown to user' }] })}>Reject</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="Queue is empty" />
            )}
          </Card>
        )}

        {tab === 'deposits' && (
          <Card title="Deposits" pad={false}>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>ID</th><th>User</th><th>Network</th><th className="text-right">Amount</th><th>Tx hash</th><th>Status</th><th>Created</th><th></th></tr></thead>
                <tbody>
                  {admin.deposits.map(formatDepositRow).map(({ d, email }) => (
                    <tr key={d.id}>
                      <td className="num">{d.id}</td>
                      <td className="text-xs">{email}</td>
                      <td>{d.network}</td>
                      <td className="num text-right">{fmt(d.amount)}</td>
                      <td className="num text-xs">{short(d.txHash, 10)}</td>
                      <td><Status s={d.status} /></td>
                      <td className="text-xs text-ink-400">{fmtDate(d.createdAt)}</td>
                      <td className="text-right whitespace-nowrap">
                        {d.status === 'pending' && (
                          <>
                            <button className="btn btn-primary btn-sm" disabled={busy || !d.txHash} title={d.txHash ? 'Confirm after verifying on-chain' : 'User has not submitted a hash'} onClick={() => act('deposit.confirm', d.id, {}, d.userId)}>Confirm</button>{' '}
                            <button className="btn btn-danger btn-sm" onClick={() => setModal({ action: 'deposit.reject', id: d.id, userId: d.userId, title: 'Reject deposit', fields: [{ k: 'reason', label: 'Reason' }] })}>Reject</button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {tab === 'withdrawals' && (
          <Card title="Withdrawals" pad={false}>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>ID</th><th>User</th><th>Net</th><th>Address</th><th className="text-right">Amount</th><th className="text-right">Receivable</th><th>Risk</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  {admin.withdrawals.map(formatWithdrawalRow).map(({ w, email, kyc }) => (
                    <tr key={w.id}>
                      <td className="num">{w.id}</td>
                      <td className="text-xs">{email}<div className="text-ink-500">KYC {kyc}</div></td>
                      <td>{w.network}</td>
                      <td className="num text-xs">{short(w.address, 8)}</td>
                      <td className="num text-right">{fmt(w.amount)}</td>
                      <td className="num text-right">{fmt(w.receivable)}</td>
                      <td className="text-xs text-gold-300">{(w.riskFlags as string[] | null)?.join(', ') || '—'}</td>
                      <td><Status s={w.status} />{w.txHash && <div className="num text-[10px] text-ink-400">{short(w.txHash, 8)}</div>}</td>
                      <td className="text-right whitespace-nowrap">
                        {!['completed', 'rejected', 'failed'].includes(w.status) && (
                          <>
                            {w.status === 'processing' ? (
                              <button className="btn btn-primary btn-sm" onClick={() => setModal({ action: 'withdrawal.advance', id: w.id, userId: w.userId, title: 'Complete withdrawal', fields: [{ k: 'txHash', label: 'On-chain transaction hash' }] })}>Complete</button>
                            ) : (
                              <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => act('withdrawal.advance', w.id, {}, w.userId)}>{w.status === 'approved' ? 'Process' : 'Approve'}</button>
                            )}{' '}
                            <button className="btn btn-danger btn-sm" onClick={() => setModal({ action: 'withdrawal.reject', id: w.id, userId: w.userId, title: 'Reject withdrawal (refunds user)', fields: [{ k: 'reason', label: 'Reason' }] })}>Reject</button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {tab === 'inr_deposits' && (
          <Card title="Rupee deposits (UPI / bank)" pad={false}>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>ID</th><th>User</th><th>Method</th><th className="text-right">INR credited</th><th className="text-right">Ref. rate</th><th>Reference / payer</th><th>Status</th><th>Created</th><th></th></tr></thead>
                <tbody>
                  {admin.inrDeposits.map(formatInrDepositRow).map(({ d, email, name }) => (
                    <tr key={d.id}>
                      <td className="num">VX-{d.id}</td>
                      <td className="text-xs">{name}<div className="text-ink-500">{email}</div></td>
                      <td className="uppercase">{d.method}</td>
                      <td className="num text-right">{fmtInr(d.amountInr, 2)}</td>
                      <td className="num text-right text-ink-400">{fmt(d.rate, 2)}<div className="text-[10px] text-ink-500">≈ {fmt(d.usdtAmount)} USDT</div></td>
                      <td className="num text-xs">{d.reference ?? <span className="text-ink-500">not submitted</span>}{d.payerName && <div className="text-ink-400">{d.payerName}</div>}</td>
                      <td>
                        <Status s={d.status} />
                        {d.status === 'confirmed' && (d.bonusInr > 0 || d.giftInr > 0) && (
                          <div className="text-[10px] text-gold-300">bonus {fmtInr(d.bonusInr)} · gift {fmtInr(d.giftInr)}</div>
                        )}
                      </td>
                      <td className="text-xs text-ink-400">{fmtDate(d.createdAt)}</td>
                      <td className="text-right whitespace-nowrap">
                        {d.status === 'pending' && (
                          <>
                            <button className="btn btn-primary btn-sm" disabled={busy || !d.reference} title={d.reference ? 'Confirm after matching the UTR on the statement' : 'User has not submitted a reference'} onClick={() => act('inr_deposit.confirm', d.id, {}, d.userId)}>Confirm</button>{' '}
                            <button className="btn btn-danger btn-sm" onClick={() => setModal({ action: 'inr_deposit.reject', id: d.id, userId: d.userId, title: 'Reject rupee deposit', fields: [{ k: 'reason', label: 'Reason shown to user' }] })}>Reject</button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!admin.inrDeposits.length && <Empty title="No rupee deposits yet" />}
            </div>
          </Card>
        )}

        {tab === 'inr_withdrawals' && (
          <Card title="Rupee withdrawals (payouts)" pad={false}>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>ID</th><th>User</th><th>Method</th><th>Payout to</th><th className="text-right">Receivable</th><th className="text-right">INR reserved</th><th>Risk</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  {admin.inrWithdrawals.map(formatInrWithdrawalRow).map(({ w, email, kyc }) => (
                    <tr key={w.id}>
                      <td className="num">{w.id}</td>
                      <td className="text-xs">{email}<div className="text-ink-500">KYC {kyc}</div></td>
                      <td className="uppercase">{w.method}</td>
                      <td className="num text-xs">{w.payout.upiId ?? <>{w.payout.holder}<div>{w.payout.account} · {w.payout.ifsc}</div></>}</td>
                      <td className="num text-right">{fmtInr(w.receivableInr, 2)}</td>
                      <td className="num text-right">{fmtInr(w.amountInr, 2)}</td>
                      <td className="text-xs text-gold-300">{(w.riskFlags as string[] | null)?.join(', ') || '—'}</td>
                      <td><Status s={w.status} />{w.reference && <div className="num text-[10px] text-ink-400">{w.reference}</div>}</td>
                      <td className="text-right whitespace-nowrap">
                        {!['completed', 'rejected', 'failed'].includes(w.status) && (
                          <>
                            {w.status === 'processing' ? (
                              <button className="btn btn-primary btn-sm" onClick={() => setModal({ action: 'inr_withdrawal.advance', id: w.id, userId: w.userId, title: 'Mark paid', fields: [{ k: 'reference', label: 'Payout UTR / bank reference' }] })}>Mark paid</button>
                            ) : (
                              <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => act('inr_withdrawal.advance', w.id, {}, w.userId)}>{w.status === 'approved' ? 'Process' : 'Approve'}</button>
                            )}{' '}
                            <button className="btn btn-danger btn-sm" onClick={() => setModal({ action: 'inr_withdrawal.reject', id: w.id, userId: w.userId, title: 'Reject rupee withdrawal (refunds user)', fields: [{ k: 'reason', label: 'Reason' }] })}>Reject</button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!admin.inrWithdrawals.length && <Empty title="No rupee withdrawals yet" />}
            </div>
          </Card>
        )}

        {tab === 'pairs' && (
          <Card title="Trading pairs" right={<button className="btn btn-primary btn-sm" onClick={() => setModal({ action: 'pair.add', title: 'Add pair', fields: [{ k: 'base', label: 'Base asset symbol (e.g. ARB)' }] })}>Add pair</button>} pad={false}>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Symbol</th><th className="text-right">Maker %</th><th className="text-right">Taker %</th><th className="text-right">Min notional</th><th>Enabled</th><th></th></tr></thead>
                <tbody>
                  {admin.pairs.map((p) => (
                    <tr key={p.symbol}>
                      <td className="font-medium">{p.symbol}</td>
                      <td className="num text-right">{p.makerFee}</td>
                      <td className="num text-right">{p.takerFee}</td>
                      <td className="num text-right">{p.minNotional}</td>
                      <td><Status s={p.enabled ? 'active' : 'suspended'} /></td>
                      <td className="text-right whitespace-nowrap">
                        <button className="btn btn-ghost btn-sm" onClick={() => setModal({ action: 'pair.fees', id: p.symbol, title: `Fees · ${p.symbol}`, fields: [{ k: 'makerFee', label: 'Maker %', type: 'number' }, { k: 'takerFee', label: 'Taker %', type: 'number' }] })}>Fees</button>{' '}
                        <button className="btn btn-ghost btn-sm" onClick={() => act('pair.toggle', p.symbol)}>{p.enabled ? 'Disable' : 'Enable'}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {tab === 'bots' && (
          <Card title="Bot strategies" pad={false}>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Bot</th><th>User</th><th>Strategy</th><th className="text-right">Capital</th><th className="text-right">P&L</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  {admin.bots.map(formatBotRow).map(({ b, email }) => (
                    <tr key={b.id}>
                      <td className="flex items-center gap-2">{b.name}{b.isDemo && <DemoTag />}</td>
                      <td className="text-xs">{email}</td>
                      <td>{b.strategy} · {b.risk} · {b.pair}</td>
                      <td className="num text-right">{fmt(b.capital)}</td>
                      <td className={cx('num text-right', b.pnl >= 0 ? 'text-em-400' : 'text-rose-400')}>{fmt(b.pnl)}</td>
                      <td><Status s={b.status} /></td>
                      <td className="text-right">{b.status !== 'stopped' && <button className="btn btn-danger btn-sm" onClick={() => act('bot.stop', b.id, {}, b.userId)}>Force stop</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {tab === 'orders' && (
          <Card title="Recent orders" pad={false}>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Time</th><th>User</th><th>Symbol</th><th>Side</th><th>Type</th><th className="text-right">Qty</th><th className="text-right">Price</th><th>Status</th></tr></thead>
                <tbody>
                  {admin.orders.map((ord) => (
                    <tr key={ord.id}>
                      <td className="text-xs text-ink-400">{fmtDate(ord.createdAt)}</td>
                      <td className="text-xs">{admin.usersById.get(ord.userId)?.email ?? ord.userId}</td>
                      <td className="font-medium">{ord.pair} {ord.isDemo && <DemoTag />}</td>
                      <td className={cx('uppercase font-medium', ord.side === 'buy' ? 'text-em-400' : 'text-rose-400')}>{ord.side}</td>
                      <td className="capitalize">{ord.type}</td>
                      <td className="num text-right">{fmt(ord.qty, 6)}</td>
                      <td className="num text-right">{ord.price ? fmt(ord.price, 4) : 'Market'}</td>
                      <td><Status s={ord.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!admin.orders.length && <Empty title="No orders yet" />}
            </div>
          </Card>
        )}

        {tab === 'nfts' && (
          <Card title="NFT inventory" pad={false}>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Token</th><th>Collection</th><th>Rarity</th><th className="text-right">Price</th><th>Listed</th><th>Owner</th><th></th></tr></thead>
                <tbody>
                  {admin.nfts.map(formatNftRow).map(({ n, c }) => (
                    <tr key={n.id}>
                      <td>{n.name}</td>
                      <td className="text-ink-400">{c}</td>
                      <td className="text-gold-300">{n.rarity}</td>
                      <td className="num text-right">{fmt(n.price)}</td>
                      <td><Status s={n.listed ? 'active' : 'none'} /></td>
                      <td className="num text-xs">{n.ownerId ?? 'platform'}</td>
                      <td className="text-right whitespace-nowrap">
                        <button className="btn btn-ghost btn-sm" onClick={() => setModal({ action: 'nft.price', id: n.id, title: 'Set price & list', fields: [{ k: 'price', label: 'Price USDT', type: 'number' }] })}>Price</button>{' '}
                        {n.listed && <button className="btn btn-ghost btn-sm" onClick={() => act('nft.delist', n.id)}>Delist</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {tab === 'campaigns' && (
          <Card title="Promotional campaigns & system notifications" right={<button className="btn btn-primary btn-sm" onClick={() => setModal({ action: 'campaign.create', title: 'New campaign (notifies all users)', fields: [{ k: 'title', label: 'Title' }, { k: 'body', label: 'Body (include eligibility, rules, expiry)' }, { k: 'kind', label: 'Kind (promo / loyalty / system)' }] })}>New campaign</button>} pad={false}>
            {admin.campaigns.length ? (
              <div className="overflow-x-auto">
                <table className="tbl">
                  <thead><tr><th>Title</th><th>Kind</th><th>Body</th><th>Active</th><th></th></tr></thead>
                  <tbody>
                    {admin.campaigns.map((c) => (
                      <tr key={c.id}>
                        <td className="font-medium">{c.title}</td>
                        <td>{c.kind}</td>
                        <td className="max-w-md text-xs text-ink-400">{c.body}</td>
                        <td><Status s={c.active ? 'active' : 'none'} /></td>
                        <td className="text-right"><button className="btn btn-ghost btn-sm" onClick={() => act('campaign.toggle', c.id)}>{c.active ? 'Deactivate' : 'Activate'}</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="No campaigns" />
            )}
          </Card>
        )}

        {tab === 'settings' && (
          <Card
            title="Platform configuration"
            right={
              <button
                className="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => {
                  const payload: Record<string, unknown> = {}
                  for (const [k, v] of Object.entries(sv)) {
                    try {
                      payload[k] = JSON.parse(v)
                    } catch {
                      payload[k] = v
                    }
                  }
                  if (Number(payload.inr_withdraw_min ?? 1000) < 1000) {
                    toast('err', 'Minimum INR withdrawal amount cannot be below ₹1,000.')
                    return
                  }
                  void act('settings.update', undefined, payload)
                }}
              >
                Save all
              </button>
            }
          >
            <div className="grid gap-4 md:grid-cols-2">
              {Object.entries(sv).map(([k, v]) => (
                <Field
                  key={k}
                  label={k.replace(/_/g, ' ')}
                  hint={
                    k === 'inr_withdraw_min'
                      ? 'Minimum ₹1,000 enforced'
                      : k === 'bounties_simulation_enabled'
                        ? 'Ambient simulated bounty feed (true = enabled, false = disabled)'
                        : k === 'bounties_min_entry_inr'
                          ? 'Minimum bounty entry floor (₹10)'
                          : k.includes('second_deposit')
                            ? '2nd Deposit Boost tier setting'
                            : typeof admin.settings[k] === 'object'
                              ? 'JSON'
                              : undefined
                  }
                >
                  {k === 'bounties_simulation_enabled' ? (
                    <select
                      className="input h-9 text-xs"
                      value={v === 'false' ? 'false' : 'true'}
                      onChange={(e) => {
                        const next = e.target.value
                        setSv({ ...sv, [k]: next })
                        void act('settings.update', undefined, { [k]: next === 'true' })
                      }}
                    >
                      <option value="true">Enabled (true) — live ambient bounty activity</option>
                      <option value="false">Disabled (false) — real Firestore rounds only</option>
                    </select>
                  ) : (
                    <input className="input num text-xs" value={v} onChange={(e) => setSv({ ...sv, [k]: e.target.value })} />
                  )}
                </Field>
              ))}
            </div>
            <p className="mt-4 text-xs text-ink-400">
              Changes save atomically via Firestore batch and take effect immediately. Minimum rupee withdrawal is enforced at ₹1,000. 1st and 2nd deposit bonus/boost settings calculate user rewards automatically on deposit confirmation. Every save is written to the audit log.
            </p>
          </Card>
        )}

        {tab === 'audit' && (
          <Card title="Audit log" pad={false}>
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th><th>Details</th><th>IP</th></tr></thead>
                <tbody>
                  {admin.auditLogs.map((a) => (
                    <tr key={a.id}>
                      <td className="text-xs text-ink-400">{fmtDate(a.createdAt)}</td>
                      <td className="num">{a.actorId ?? 'system'}</td>
                      <td className="font-medium">{a.action}</td>
                      <td className="text-xs">{a.targetType} {a.targetId}</td>
                      <td className="num max-w-sm truncate text-[11px] text-ink-400">{a.details ? JSON.stringify(a.details) : ''}</td>
                      <td className="num text-xs text-ink-500">{a.ip}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        <Modal open={!!modal} onClose={() => setModal(null)} title={modal?.title ?? ''}>
          <div className="space-y-3">
            {modal?.fields.map((f) => (
              <Field key={f.k} label={f.label}>
                <input className="input" type={f.type ?? 'text'} value={vals[f.k] ?? ''} onChange={(e) => setVals({ ...vals, [f.k]: e.target.value })} />
              </Field>
            ))}
            <button className="btn btn-primary w-full" disabled={busy} onClick={submitModal}>
              Confirm
            </button>
          </div>
        </Modal>
        <p className="text-xs text-ink-500">Signed in as {me.email}. <Link to="/dashboard" className="text-em-300">Back to user view</Link></p>
      </div>
    </AppShell>
  )
}
