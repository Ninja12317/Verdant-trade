import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { X, Inbox } from 'lucide-react'

export const fmt = (n: number | null | undefined, d = 2) => (n ?? 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
export const fmtUsd = (n: number | null | undefined, d = 2) => `${fmt(n, d)} USDT`
export const fmtInr = (n: number | null | undefined, d = 0) => `₹${(n ?? 0).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: Math.max(d, 2) })}`
export const fmtPx = (n: number) => n >= 1000 ? fmt(n, 2) : n >= 1 ? fmt(n, 4) : fmt(n, 6)
export const fmtPct = (n: number) => `${n >= 0 ? '+' : ''}${fmt(n, 2)}%`
export const fmtDate = (d: string | Date) => new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
export const short = (s: string | null | undefined, n = 6) => (s ? `${s.slice(0, n)}…${s.slice(-4)}` : '—')
export const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ')
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'string' ? e : 'Something went wrong')

const STATUS: Record<string, string> = { completed: 'bg-em-900 text-em-300', confirmed: 'bg-em-900 text-em-300', filled: 'bg-em-900 text-em-300', approved: 'bg-em-900 text-em-300', running: 'bg-em-900 text-em-300', active: 'bg-em-900 text-em-300', granted: 'bg-em-900 text-em-300',
  pending: 'bg-gold-900 text-gold-300', under_review: 'bg-gold-900 text-gold-300', processing: 'bg-gold-900 text-gold-300', open: 'bg-gold-900 text-gold-300', paused: 'bg-gold-900 text-gold-300', locked: 'bg-gold-900 text-gold-300', none: 'bg-ink-800 text-ink-300',
  rejected: 'bg-rose-900 text-rose-400', failed: 'bg-rose-900 text-rose-400', expired: 'bg-ink-800 text-ink-400', cancelled: 'bg-ink-800 text-ink-400', stopped: 'bg-ink-800 text-ink-400', suspended: 'bg-rose-900 text-rose-400' }
export const Status = ({ s }: { s: string }) => <span className={cx('pill', STATUS[s] ?? 'bg-ink-800 text-ink-300')}>{s.replace(/_/g, ' ')}</span>
export const DemoTag = ({ label = 'Demo' }: { label?: string }) => <span className="pill bg-gold-900 text-gold-300 border border-gold-500/30">{label}</span>
export const Sign = ({ n, suffix = '', prefix = '', d = 2 }: { n: number; suffix?: string; prefix?: string; d?: number }) => <span className={cx('num', n > 0 ? 'text-em-400' : n < 0 ? 'text-rose-400' : 'text-ink-300')}>{n > 0 ? '+' : n < 0 ? '−' : ''}{prefix}{fmt(Math.abs(n), d)}{suffix}</span>

export function Card({ title, right, children, className, pad = true }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return <section className={cx('card', pad && 'p-5', className)}>{(title || right) && <header className={cx('flex items-center justify-between gap-3', pad ? 'mb-4' : 'p-5 pb-3')}><h3 className="text-sm font-semibold text-ink-200">{title}</h3>{right}</header>}{children}</section>
}
export function Stat({ label, value, sub, accent, className }: { label: string; value: ReactNode; sub?: ReactNode; accent?: 'em' | 'gold'; className?: string }) {
  return <div className={cx('card p-3.5 sm:p-4 relative overflow-hidden', className)}>{accent && <span className={cx('absolute left-0 top-3 bottom-3 w-0.5 rounded-full', accent === 'em' ? 'bg-em-500' : 'bg-gold-400')} />}<div className="text-[11px] sm:text-xs text-ink-400">{label}</div><div className="num mt-1 text-lg sm:text-xl font-medium text-ink-100">{value}</div>{sub && <div className="mt-1 text-[11px] sm:text-xs text-ink-400">{sub}</div>}</div>
}
export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  return <label className="block"><span className="label">{label}</span>{children}{error ? <span className="mt-1 block text-xs text-rose-400">{error}</span> : hint ? <span className="mt-1 block text-xs text-ink-500">{hint}</span> : null}</label>
}
export function Empty({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return <div className="flex flex-col items-center justify-center py-12 text-center"><div className="mb-3 grid h-11 w-11 place-items-center rounded-xl border border-ink-700 bg-ink-900 text-ink-400"><Inbox size={18} /></div><div className="text-sm font-medium text-ink-200">{title}</div>{body && <div className="mt-1 max-w-xs text-xs text-ink-400">{body}</div>}{action && <div className="mt-4">{action}</div>}</div>
}
export const Skeleton = ({ className }: { className?: string }) => <div className={cx('skeleton', className ?? 'h-5 w-full')} />
export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  useEffect(() => { if (!open) return; const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h) }, [open, onClose])
  if (!open) return null
  return <div className="backdrop-scrim fixed inset-0 z-50 flex items-end justify-center p-3 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}><div className={cx('rise max-h-[90dvh] w-full overflow-y-auto rounded-2xl border border-ink-700 bg-ink-850 p-5 shadow-2xl sm:p-6', wide ? 'max-w-2xl' : 'max-w-md')} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal><div className="mb-4 flex items-center justify-between gap-2"><h3 className="text-base font-semibold text-ink-100">{title}</h3><button onClick={onClose} className="rounded-lg p-1.5 text-ink-400 hover:bg-ink-800 hover:text-ink-100" aria-label="Close"><X size={16} /></button></div>{children}</div></div>
}
export function Tabs<T extends string>({ tabs, value, onChange, small }: { tabs: Array<{ id: T; label: string }>; value: T; onChange: (t: T) => void; small?: boolean }) {
  return <div className={cx('no-scrollbar inline-flex max-w-full overflow-x-auto rounded-lg border border-ink-700 bg-ink-900 p-0.5', small ? 'text-xs' : 'text-sm')}>{tabs.map((t) => <button key={t.id} onClick={() => onChange(t.id)} className={cx('whitespace-nowrap rounded-md px-3 py-1 transition', value === t.id ? 'bg-ink-700 text-ink-100 shadow-xs' : 'text-ink-400 hover:text-ink-200')}>{t.label}</button>)}</div>
}

// Toasts
type Toast = { id: number; kind: 'ok' | 'err' | 'info'; text: string }
const ToastCtx = createContext<(kind: Toast['kind'], text: string) => void>(() => {})
export const useToast = () => useContext(ToastCtx)
export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([])
  const push = (kind: Toast['kind'], text: string) => { const id = Date.now() + Math.random(); setList((l) => [...l, { id, kind, text }]); setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), 4200) }
  return <ToastCtx.Provider value={push}>{children}<div className="pointer-events-none fixed top-16 left-4 right-4 z-[60] flex flex-col gap-2 sm:left-auto sm:right-5 sm:items-end">{list.map((t) => <div key={t.id} className={cx('rise glass pointer-events-auto w-full max-w-sm rounded-xl border-l-2 px-4 py-3 text-sm text-ink-100 shadow-xl', t.kind === 'ok' ? 'border-l-em-400' : t.kind === 'err' ? 'border-l-rose-400' : 'border-l-gold-400')}>{t.text}</div>)}</div></ToastCtx.Provider>
}
// Run an async action with toast + loading
export function useAction() {
  const toast = useToast(); const [busy, setBusy] = useState(false)
  const run = async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => { setBusy(true); try { const r = await fn(); if (ok) toast('ok', ok); return r } catch (e) { toast('err', errMsg(e)); return undefined } finally { setBusy(false) } }
  return { run, busy }
}
export function Copy({ text }: { text: string }) {
  const toast = useToast()
  return <button type="button" className="btn btn-ghost btn-sm" onClick={() => { navigator.clipboard.writeText(text); toast('ok', 'Copied to clipboard') }}>Copy</button>
}
export const RiskNote = ({ children }: { children: ReactNode }) => <div className="rounded-xl border border-gold-500/25 bg-gold-900/45 px-4 py-3 text-xs leading-relaxed text-gold-300">{children}</div>
