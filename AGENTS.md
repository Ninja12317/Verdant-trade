# Verdant Exchange

USDT-settled crypto trading and investment platform on TanStack Start (React 19), Firebase Authentication & Cloud Firestore (Spark plan), Tailwind 4, Lightweight Charts, and the Binance public market feed.

## Layout

- `src/lib/firebase.ts` — Firebase App, Auth, and Cloud Firestore initialization (`verdant-trade`).
- `src/lib/auth.tsx` — React Auth context/provider (`onAuthStateChanged`) with Email/Password, Passwordless Email Link, and Google Sign-In.
- `src/lib/firestore-data.ts` — Firestore data layer, per-user collections under `users/{uid}`, atomic ledger transactions (`postLedger`), trading/bot/INR/NFT/admin operations.
- `src/lib/tick.ts` — Client-side periodic market tick runner (limit-order matching, bot mark-to-market, deposit expiry) running on the free Spark plan without Cloud Functions.
- `src/server/{binance,market}.ts` — `createServerFn` endpoints for Binance public market data and CoinGecko USDT/INR reference rates.
- `src/server/{auth,wallet,trading,nft,social,admin}.ts` — Platform actions and portfolio/order/INR/NFT/admin workflows wired to Firebase Auth + Cloud Firestore.
- `src/lib/validate.ts` — Isomorphic validators shared across UI and data flows.
- `src/routes/_public.*` — Marketing/auth/trade/NFT pages; `src/routes/_app.*` — authenticated pages behind `_app.tsx`; `src/routes/admin.tsx` — admin panel.
- `src/components/{ui,Shell,Charts,NftArt}.tsx` — Shared UI.
- `firestore.rules` — Strict per-user Firestore Security Rules for the Firebase Console.

## Conventions

Balances are never set directly: insert through `postLedger` with an idempotency key inside a Firestore transaction. Demo data is flagged `isDemo` and labelled in the UI. Keep Firebase configuration overridable via `VITE_FIREBASE_*` environment variables and never hard-code private secrets. Run `pnpm run typecheck` and `pnpm test` before finishing.
