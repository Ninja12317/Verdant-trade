import { Link, createFileRoute, notFound, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { getNft, buyNft } from '../server/nft'
import { NftArt } from '../components/NftArt'
import { Modal, fmt, fmtDate, short, useAction, Status } from '../components/ui'
import { useVerdantPageContext } from '../components/VerdantAI'
export const Route = createFileRoute('/_public/nft/$id')({ loader: async ({ params }) => { const n = await getNft({ data: { id: Number(params.id) } }); if (!n) throw notFound(); return n }, component: Detail })
function Detail() {
  const d = Route.useLoaderData(); const { me } = Route.useRouteContext(); const router = useRouter(); const { run, busy } = useAction(); const [open, setOpen] = useState(false)
  const fee = d.n.price * d.feePct / 100
  useVerdantPageContext({
    nftContext: {
      id: d.n.id,
      name: d.n.name,
      collection: d.c.name,
      rarity: d.n.rarity,
      price: d.n.price,
      floor: d.c.floor,
      listed: d.n.listed,
      feePct: d.feePct,
    },
  })
  const buy = async () => { const r = await run(() => buyNft({ data: { id: d.n.id } }), `${d.n.name} is yours`); if (r) { setOpen(false); router.navigate({ to: '/my-nfts' }) } }
  return <Modal open onClose={() => router.navigate({ to: '/nft' })} title={d.n.name} wide><div className="grid gap-6 md:grid-cols-2"><NftArt seed={d.n.seed} rarity={d.n.rarity} className="aspect-square w-full rounded-xl" /><div className="text-sm"><div className="text-xs text-ink-400">{d.c.name} · {d.c.chain}</div><div className="mt-2 flex items-center gap-2"><span className="pill bg-ink-800 text-gold-300">{d.n.rarity}</span><span className="text-xs text-ink-400">Token #{d.n.tokenId}</span></div><div className="mt-4 grid grid-cols-2 gap-2 text-xs">{Object.entries(d.n.attributes as Record<string, string | number>).map(([k, v]) => <div key={k} className="rounded-lg border border-ink-700 p-2"><div className="text-ink-500">{k}</div><div className="text-ink-100">{String(v)}</div></div>)}</div>
    <div className="mt-4 rounded-xl bg-ink-900 p-3 text-xs text-ink-400"><div className="flex justify-between"><span>Owner</span><span className="text-ink-200">{d.owner ?? 'Platform mint'}</span></div><div className="flex justify-between"><span>Contract</span><span className="num">{short(d.c.contractAddress, 8)}</span></div><div className="flex justify-between"><span>Mint tx</span><span className="num">{short(d.n.mintTxHash, 8)}</span></div></div>
    {d.n.listed ? <div className="mt-4"><div className="num text-2xl">{fmt(d.n.price)} <span className="text-sm text-ink-400">USDT</span></div><div className="mt-1 text-xs text-ink-400">+ {fmt(fee)} USDT marketplace fee ({d.feePct}%) · total {fmt(d.n.price + fee)} USDT</div>{me ? <button className="btn btn-primary mt-3 w-full" onClick={() => setOpen(true)}>Buy now</button> : <Link to="/login" className="btn btn-primary mt-3 w-full">Sign in to buy</Link>}</div> : <div className="mt-4 pill bg-ink-800 text-ink-300">Not currently listed</div>}
    {d.history.length > 0 && <div className="mt-5"><div className="text-xs text-ink-400">Provenance</div>{d.history.map((h) => <div key={h.id} className="mt-1 flex items-center justify-between text-xs"><span className="text-ink-400">{fmtDate(h.createdAt)}</span><span className="num">{fmt(h.price)} USDT</span><Status s={h.status} /></div>)}</div>}</div></div>
    <Modal open={open} onClose={() => setOpen(false)} title="Confirm purchase"><p className="text-sm text-ink-300">Buy <strong>{d.n.name}</strong> for <span className="num">{fmt(d.n.price)}</span> USDT plus <span className="num">{fmt(fee)}</span> USDT fee. The amount is debited from your available balance immediately and a transfer record is created.</p><div className="mt-5 flex gap-2"><button className="btn btn-ghost flex-1" onClick={() => setOpen(false)}>Cancel</button><button className="btn btn-primary flex-1" disabled={busy} onClick={buy}>{busy ? 'Processing…' : `Pay ${fmt(d.n.price + fee)} USDT`}</button></div></Modal></Modal>
}
