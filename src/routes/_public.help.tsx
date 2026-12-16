import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { ChevronDown } from 'lucide-react'

const FAQ = [
  ['How do deposits get credited?', 'Direct on-chain USDT deposits (TRC20, ERC20, BEP20) are marked Coming Soon. In the meantime, choose Deposit -> INR, pay via UPI or Bank transfer, and convert INR to USDT anytime inside Wallet.'],
  ['Why is my withdrawal "under review"?', 'Large amounts, new accounts, and accounts without 2FA are flagged by risk rules for a compliance review before approval. A withdrawal only shows as completed once settlement is recorded.'],
  ['What is the demo account?', 'Every account includes 10,000 virtual USDT. Demo trading and demo bots use real market prices but never touch real funds. Demo activity is labelled everywhere it appears.'],
  ['Are bot returns guaranteed?', 'No. Bots are marked to live price movement each tick. Grid bots lose in strong trends, trend bots lose in chop, and all strategies pay fees. You can lose the full allocated capital.'],
  ['How are referral commissions calculated?', 'Level 1 earns a percentage of the commission pool from a referred user’s verified deposits (1% of the deposit) and a share of their trading fees. Level 2 earns a smaller percentage. Self-referrals and unverified activity never pay out.'],
  ['How do rupee (INR) deposits and withdrawals work?', 'Choose Deposit -> INR, pick UPI or bank transfer, pay the exact amount to the displayed UPI ID / account, then submit the UTR or reference number. An administrator matches it on the statement and credits the rupees to your INR balance — rupees stay rupees and USDT stays USDT, nothing is converted automatically. Your first confirmed rupee deposit earns a 50% bonus (capped) plus a ₹100 welcome gift, both credited in rupees. Withdraw back to UPI or bank from ₹100 after KYC; payouts come from the INR balance and follow staged review.'],
  ['Can I convert between INR and USDT?', 'Yes, from the Wallet page. Conversion is optional, immediate, uses the live USDT/INR market rate shown before you confirm, and charges a conversion fee (1% by default, set by the administrator) on the amount converted. Both legs are recorded in your ledger. This is the only way value moves between the two balances.'],
  ['What payment & settlement paths are active right now?', 'INR UPI & bank deposits, INR ⇄ USDT Wallet conversion, Spot Trading (Real & Demo), Automated Bots, NFT Marketplace, and staged KYC/2FA-protected withdrawals are active today. Automated on-chain USDT deposit monitoring (TRC20, ERC20, BEP20) is Coming Soon.'],
  ['How do I enable two-factor authentication?', 'Open Profile & security, choose Enable 2FA, scan the key in any TOTP authenticator app and confirm a code. 2FA then protects login and withdrawals.'],
]

export const Route = createFileRoute('/_public/help')({
  component: HelpPage,
})

function HelpPage() {
  const [o, setO] = useState<number | null>(0)
  const { me } = Route.useRouteContext()
  const Wrap = me ? 'div' : 'main'
  return (
    <Wrap className={me ? 'mx-auto max-w-3xl py-4' : 'mx-auto max-w-3xl px-5 py-16'}>
      <div className="eyebrow">Help center</div>
      <h1 className="mt-3 font-serif text-4xl sm:text-5xl">Answers, in plain terms.</h1>
      <div className="mt-10 divide-y divide-ink-800 rounded-2xl border border-ink-700">
        {FAQ.map(([q, a], i) => (
          <div key={q}>
            <button
              className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left text-sm font-medium hover:bg-ink-800/40"
              onClick={() => setO(o === i ? null : i)}
            >
              <span>{q}</span>
              <ChevronDown size={16} className={o === i ? 'shrink-0 rotate-180 transition' : 'shrink-0 transition'} />
            </button>
            {o === i && <p className="px-5 pb-5 text-sm leading-relaxed text-ink-300">{a}</p>}
          </div>
        ))}
      </div>
      <p className="mt-8 text-sm text-ink-400">
        Still stuck? Email <span className="text-ink-200">support@verdant.exchange</span>. Security issues:{' '}
        <span className="text-ink-200">security@verdant.exchange</span>.
      </p>
    </Wrap>
  )
}
