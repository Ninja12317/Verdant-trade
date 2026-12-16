import { memo, useMemo } from 'react'

// Deterministic generative artwork from a seed — memoized to prevent SVG recalculation on filter/hover updates.
export const NftArt = memo(function NftArt({
  seed,
  rarity,
  className,
}: {
  seed: string
  rarity: string
  className?: string
}) {
  const art = useMemo(() => {
    let h = 0
    for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0
    const rnd = () => {
      h = (h * 1664525 + 1013904223) >>> 0
      return h / 2 ** 32
    }
    const gold = rarity === 'Legendary'
    const epic = rarity === 'Epic'
    const base = gold ? '#d2b15a' : epic ? '#7fd9ab' : rarity === 'Rare' ? '#2fab74' : '#45514d'
    const n = 5 + Math.floor(rnd() * 7)
    const shapes = []
    for (let i = 0; i < n; i++) {
      const r = 8 + rnd() * 40
      const x = 20 + rnd() * 160
      const y = 20 + rnd() * 160
      const o = 0.12 + rnd() * 0.5
      const kind = rnd()
      shapes.push(
        kind < 0.4 ? (
          <circle key={i} cx={x} cy={y} r={r} fill="none" stroke={base} strokeOpacity={o} strokeWidth={1 + rnd() * 2} />
        ) : kind < 0.7 ? (
          <rect
            key={i}
            x={x - r / 2}
            y={y - r / 2}
            width={r}
            height={r}
            fill={base}
            fillOpacity={o * 0.5}
            transform={`rotate(${rnd() * 90} ${x} ${y})`}
          />
        ) : (
          <path
            key={i}
            d={`M${x} ${y} l${r} ${r * 0.6} l${-r * 0.4} ${r} z`}
            fill="none"
            stroke={base}
            strokeOpacity={o}
          />
        ),
      )
    }
    const y1 = 180 - rnd() * 60
    const y2 = 120 + rnd() * 60
    return { gold, base, shapes, y1, y2, g: `g${seed}` }
  }, [seed, rarity])

  return (
    <svg viewBox="0 0 200 200" className={className} role="img" aria-label={`Generative artwork ${seed}`}>
      <defs>
        <radialGradient id={art.g} cx="30%" cy="20%">
          <stop offset="0" stopColor={art.gold ? '#2d2412' : '#0f2b20'} />
          <stop offset="1" stopColor="#0d100f" />
        </radialGradient>
      </defs>
      <rect width="200" height="200" fill={`url(#${art.g})`} />
      {art.shapes}
      <line x1="0" y1={art.y1} x2="200" y2={art.y2} stroke={art.base} strokeOpacity=".35" />
      {art.gold && <rect x="4" y="4" width="192" height="192" fill="none" stroke="#d2b15a" strokeOpacity=".5" />}
    </svg>
  )
})
