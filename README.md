# Verdant-trade

USDT-settled crypto trading and investment platform with INR (UPI) deposits and payouts.

**Stack:** TanStack Start (React 19) · Tailwind CSS 4 · Firebase Authentication & Cloud Firestore (Spark plan) · Lightweight Charts · Binance public market feed.

## Project structure

```
src/
  router.tsx, routeTree.gen.ts  TanStack Router setup (routeTree is generated)
  routes/
    __root.tsx                  HTML shell and AuthProvider
    _public.*                   Marketing, auth, markets, trade and NFT pages
    _app.*                      Authenticated pages (dashboard, wallet, deposit, withdraw, bots, ...)
    admin.tsx                   Admin panel
  lib/
    firebase.ts                 Firebase App, Auth and Firestore initialization (`verdant-trade`)
    auth.tsx                    AuthProvider (`onAuthStateChanged`), Email/Password, Email Link and Google Sign-In
    firestore-data.ts           Firestore data layer, ledger transactions and starter catalog defaults
    tick.ts                     Client-side 60s market tick runner (limit orders, bots, deposit expiry)
    validate.ts convert.ts live.ts inr-repair.ts platform.test.ts
  server/
    binance.ts market.ts        Binance public feed & CoinGecko USDT/INR reference rate
    auth.ts wallet.ts trading.ts nft.ts social.ts admin.ts core.ts engine.ts inr.ts deposits.ts
  components/                   Shared UI (ui, Shell, Charts, NftArt)
  styles.css                    Tailwind entry
public/                         Static assets
firestore.rules                 Per-user Cloud Firestore Security Rules
vite.config.ts                  Standalone Vite + TanStack Start configuration
```

## Running locally

Requirements: Node.js 22 or newer and `pnpm`.

```bash
pnpm install
pnpm dev                        # serves the app on http://localhost:3000
```

### Firebase setup (Free Spark Plan)

1. In Firebase Console for project `verdant-trade`:
   - Enable **Authentication** providers: **Email/Password** (with Email link / passwordless sign-in enabled) and **Google**.
   - Ensure `localhost` is listed under **Authentication → Settings → Authorized domains**.
   - Create a **Cloud Firestore** database (Standard edition) and paste the contents of `firestore.rules` into the **Firestore Database → Rules** tab.
2. Optional `VITE_FIREBASE_*` overrides can be set in `.env` if targeting another Firebase project.

### Checks

```bash
pnpm run typecheck
pnpm test
```

## Conventions

- Balances are never set directly. Every change goes through `postLedger` with an idempotency key.
- Demo data is flagged `isDemo` and labelled in the UI.
- Secrets are never hard-coded.
