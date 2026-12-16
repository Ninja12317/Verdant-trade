import { HeadContent, Scripts, createRootRoute, Outlet } from '@tanstack/react-router'
import { getMe } from '../server/auth'
import { ToastProvider } from '../components/ui'
import { AuthProvider } from '../lib/auth'
import { WorkspaceProvider } from '../lib/workspace-store'
import { ThemeProvider, THEME_INIT_SCRIPT } from '../lib/theme'
import { CurrencyProvider } from '../lib/currency'
import { VerdantAIProvider } from '../components/VerdantAI'
import '../styles.css'

const siteName = 'Verdant Exchange'
const siteDescription =
  'USDT-settled spot trading, automated strategies, and a curated NFT market in one professionally engineered platform.'

export const Route = createRootRoute({
  beforeLoad: async () => ({ me: await getMe().catch(() => null) }),
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: siteName },
      { name: 'description', content: siteDescription },
      { property: 'og:title', content: siteName },
      { property: 'og:description', content: siteDescription },
    ],
    links: [
      { rel: 'icon', href: '/favicon.svg' },
      { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
      { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossOrigin: 'anonymous' },
      {
        rel: 'stylesheet',
        href: 'https://fonts.googleapis.com/css2?family=Sora:wght@300;400;500;600;700&family=IBM+Plex+Mono:wght@400;500;600&family=Instrument+Serif:ital@0;1&display=swap',
      },
    ],
  }),
  shellComponent: ({ children }) => (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  ),
  component: () => (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <WorkspaceProvider>
            <CurrencyProvider>
              <VerdantAIProvider>
                <Outlet />
              </VerdantAIProvider>
            </CurrencyProvider>
          </WorkspaceProvider>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  ),
  notFoundComponent: () => (
    <div className="grid min-h-dvh place-items-center text-center">
      <div>
        <div className="eyebrow">404</div>
        <h1 className="mt-2 font-serif text-4xl">This page has no order book.</h1>
        <a href="/" className="btn btn-ghost mt-6">
          Back to Verdant
        </a>
      </div>
    </div>
  ),
})
