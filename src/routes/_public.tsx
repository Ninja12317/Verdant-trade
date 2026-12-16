import { Outlet, createFileRoute, useRouterState } from '@tanstack/react-router'
import { AppShell, PublicNav, Footer } from '../components/Shell'

const WORKSPACE_TITLES: Record<string, string> = {
  '/markets': 'Markets',
  '/trade': 'Spot trading',
  '/nft': 'NFT marketplace',
  '/about': 'About',
  '/help': 'Help center',
}

export const Route = createFileRoute('/_public')({
  component: () => {
    const { me } = Route.useRouteContext()
    const path = useRouterState({ select: (s) => s.location.pathname })
    const isLandingOrAuth = path === '/' || path === '/login' || path === '/register'
    if (me && !isLandingOrAuth) {
      const title = path.startsWith('/nft') ? 'NFT marketplace' : (WORKSPACE_TITLES[path] ?? 'Verdant')
      return (
        <AppShell me={me} title={title}>
          <Outlet />
        </AppShell>
      )
    }
    return (
      <>
        <PublicNav me={me} />
        <Outlet />
        <Footer />
      </>
    )
  },
})
