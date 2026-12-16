export const DEFAULT_SETTINGS: Record<string, unknown> = {
  deposit_fee_pct: 0,
  deposit_min: 10,
  withdraw_min: 20,
  withdraw_daily_limit: 25000,
  withdraw_commission_pct: 0.5,
  withdraw_network_fee: { TRC20: 1, ERC20: 8, BEP20: 0.5 },
  withdraw_auto_review_above: 5000,
  trading_fee_pct: 0.1,
  nft_fee_pct: 2.5,
  referral_l1_pct: 10,
  referral_l2_pct: 3,
  referral_trade_fee_share_pct: 20,
  deposit_addresses: {
    TRC20: 'TXkqDemoAddressReplaceInAdmin7Y9zQ2W1',
    ERC20: '0x0000000000000000000000000000000000000000',
    BEP20: '0x0000000000000000000000000000000000000000',
  },
  required_confirmations: { TRC20: 19, ERC20: 12, BEP20: 15 },
  platform_name: 'Verdant Exchange',
  demo_mode_banner: true,
  inr_enabled: true,
  inr_per_usdt: 84,
  inr_deposit_min: 100,
  inr_deposit_max: 200000,
  inr_withdraw_min: 1000,
  inr_withdraw_fee_pct: 0,
  inr_withdraw_daily_limit: 100000,
  inr_first_deposit_bonus_pct: 50,
  inr_first_deposit_bonus_max: 5000,
  inr_welcome_gift: 100,
  inr_second_deposit_bonus_pct: 100,
  inr_second_deposit_bonus_max: 10000,
  inr_second_deposit_gift: 250,
  second_deposit_profit_boost_pct: 15,
  bounties_simulation_enabled: true,
  bounties_min_entry_inr: 10,
  convert_fee_pct: 1,
  convert_min_inr: 100,
  convert_min_usdt: 5,
  inr_upi_id: 'verdant@upi',
  inr_payee_name: 'Verdant Exchange',
  inr_bank: {
    holder: 'Verdant Exchange',
    bank: 'Replace in Admin → Settings',
    account: '000000000000',
    ifsc: 'XXXX0000000',
  },
}

export type TradingPairDoc = {
  symbol: string
  base: string
  quote: string
  enabled: boolean
  makerFee: number
  takerFee: number
  minNotional: number
  sort: number
}

const PAIR_BASES = ['BTC', 'ETH', 'BNB', 'SOL', 'XRP', 'ADA', 'DOGE', 'AVAX', 'LINK', 'DOT', 'MATIC', 'LTC'] as const
export const DEFAULT_PAIRS: TradingPairDoc[] = PAIR_BASES.map((b, idx) => ({
  symbol: `${b}USDT`,
  base: b,
  quote: 'USDT',
  enabled: true,
  makerFee: 0.08,
  takerFee: 0.1,
  minNotional: 5,
  sort: idx + 1,
}))

export const MILESTONES = [
  { at: 100, points: 100, bonus: 0 },
  { at: 1000, points: 1000, bonus: 5 },
  { at: 10000, points: 10000, bonus: 50 },
  { at: 50000, points: 50000, bonus: 300 },
]

export const TIERS = [
  { name: 'Standard', min: 0, feeDiscount: 0 },
  { name: 'Silver', min: 1000, feeDiscount: 5 },
  { name: 'Gold', min: 10000, feeDiscount: 15 },
  { name: 'VIP', min: 50000, feeDiscount: 30 },
]

export const STRATEGIES = {
  grid: {
    name: 'Grid',
    desc: 'Places a ladder of buy/sell orders in a range and profits from oscillation. Loses in strong trends.',
    capture: 0.35,
  },
  dca: {
    name: 'DCA',
    desc: 'Buys fixed amounts on a schedule, accumulating spot exposure. Performance tracks the asset.',
    capture: 1,
  },
  ai: {
    name: 'AI-assisted',
    desc: 'Signal model weights momentum and volatility to size exposure between 20–80%.',
    capture: 0.6,
  },
  trend: {
    name: 'Trend-following',
    desc: 'Holds long exposure while price is above its moving baseline, flat otherwise.',
    capture: 0.8,
  },
} as const

export const STRATEGY_RISK = { conservative: 0.4, balanced: 0.7, advanced: 1.1 } as const

export type NftCollectionDoc = {
  id: number
  name: string
  slug: string
  description: string
  chain: string
  contractAddress: string
  floor: number
  volume: number
  isDemo: boolean
}

export const DEFAULT_NFT_COLLECTIONS: NftCollectionDoc[] = [
  {
    id: 1,
    name: 'Verdant Genesis',
    slug: 'verdant-genesis',
    description: 'The founding collection: 1,000 generative emerald sigils minted on Polygon. Holders receive fee rebates.',
    chain: 'Polygon',
    contractAddress: '0x1aF3c9d4E6b2a7F0c5D8e9B1a2C3d4E5f6A7b8C9',
    floor: 185,
    volume: 42310,
    isDemo: true,
  },
  {
    id: 2,
    name: 'Gilt Ledger',
    slug: 'gilt-ledger',
    description: 'Gold-foil inspired abstractions of historical trade routes. 400 pieces.',
    chain: 'Polygon',
    contractAddress: '0x9bC2e1D4f5A6b7C8d9E0f1A2b3C4d5E6f7A8b9C0',
    floor: 420,
    volume: 98720,
    isDemo: true,
  },
  {
    id: 3,
    name: 'Night Orders',
    slug: 'night-orders',
    description: 'Dark, geometric pieces derived from real BTC order-book snapshots.',
    chain: 'Ethereum',
    contractAddress: '0x4dE5f6A7b8C9d0E1f2A3b4C5d6E7f8A9b0C1d2E3',
    floor: 92,
    volume: 15480,
    isDemo: true,
  },
]

export type NftDoc = {
  id: number
  collectionId: number
  tokenId: string
  name: string
  seed: string
  rarity: string
  attributes: Record<string, string | number>
  ownerId: number | string | null
  ownerUid: string | null
  ownerName: string | null
  price: number
  listed: boolean
  mintTxHash: string
  createdAt: string
}

const RARITIES = ['Common', 'Common', 'Common', 'Rare', 'Rare', 'Epic', 'Legendary'] as const
const RARITY_MULT: Record<string, number> = { Common: 1, Rare: 2.2, Epic: 5, Legendary: 14 }
const ADJECTIVES = ['Quiet', 'Burnished', 'Latent', 'Sovereign', 'Hollow', 'Tidal', 'Veiled', 'Cardinal', 'Obsidian', 'Lucent']
const NOUNS = ['Sigil', 'Ledger', 'Vault', 'Meridian', 'Cipher', 'Aegis', 'Tessera', 'Orbit', 'Glyph', 'Relay']
const DEMO_NAMES = [
  'Ingrid Halvorsen (Demo)',
  'Tomasz Wieczorek (Demo)',
  'Amara Okonkwo (Demo)',
  'Kenji Takahara (Demo)',
  'Lucía Ferreyra (Demo)',
  'Dmitri Volkov (Demo)',
  'Priya Raghunathan (Demo)',
  'Sefu Mwangi (Demo)',
]

export const DEFAULT_NFTS: NftDoc[] = (() => {
  const out: NftDoc[] = []
  let n = 0
  for (const c of DEFAULT_NFT_COLLECTIONS) {
    for (let k = 0; k < 12; k++) {
      const id = n + 1
      const rarity = RARITIES[(k * 7 + n) % RARITIES.length]
      const mult = RARITY_MULT[rarity]
      const demoOwner = k % 4 === 1 ? DEMO_NAMES[k % DEMO_NAMES.length] : null
      const hex = id.toString(16).padStart(4, '0')
      out.push({
        id,
        collectionId: c.id,
        tokenId: String(100 + k),
        name: `${ADJECTIVES[(k + n) % 10]} ${NOUNS[(k * 3 + n) % 10]} #${100 + k}`,
        seed: `vg${c.id}${k}${rarity.slice(0, 2).toLowerCase()}${hex}`,
        rarity,
        attributes: {
          palette: ['Emerald', 'Gilt', 'Charcoal', 'Jade'][k % 4],
          geometry: ['Lattice', 'Spiral', 'Shard', 'Ring'][(k + n) % 4],
          density: 20 + ((k * 13 + n * 7) % 70),
          edition: `${k + 1} of 12`,
        },
        ownerId: null,
        ownerUid: demoOwner ? `demo_owner_${(k % DEMO_NAMES.length) + 1}` : null,
        ownerName: demoOwner,
        price: +(c.floor * mult * (0.9 + (k % 5) * 0.08)).toFixed(2),
        listed: !demoOwner || k % 2 === 0,
        mintTxHash: `0x${hex.repeat(16)}`,
        createdAt: new Date(Date.UTC(2026, 10, 1 + k)).toISOString(),
      })
      n++
    }
  }
  return out
})()

export type CampaignDoc = {
  id: number | string
  title: string
  body: string
  kind: string
  active: boolean
  startsAt: string
  endsAt: string | null
  createdAt: string
}

export const DEFAULT_CAMPAIGNS: CampaignDoc[] = [
  {
    id: 1,
    title: 'Launch promotion: 0% deposit fee',
    body: 'Until the end of the quarter, all USDT deposits carry no platform fee. Network fees still apply. Not an investment return.',
    kind: 'promo',
    active: true,
    startsAt: '2026-11-01T00:00:00.000Z',
    endsAt: null,
    createdAt: '2026-11-01T00:00:00.000Z',
  },
  {
    id: 2,
    title: 'Trading volume rewards',
    body: 'Earn 1 loyalty point per 10 USDT of spot volume. Points unlock fee discounts at tier thresholds. Points have no cash value and expire after 12 months of inactivity.',
    kind: 'loyalty',
    active: true,
    startsAt: '2026-11-01T00:00:00.000Z',
    endsAt: null,
    createdAt: '2026-11-01T00:00:00.000Z',
  },
]
