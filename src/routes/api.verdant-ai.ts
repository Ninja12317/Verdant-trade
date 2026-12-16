import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/api/verdant-ai')({
  server: {
    handlers: {
      GET: async () => {
        const { getVerdantAiHealth } = await import('../server/verdant-ai')
        return Response.json(getVerdantAiHealth())
      },
      POST: async ({ request }) => {
        const { handleVerdantAiPost } = await import('../server/verdant-ai')
        return handleVerdantAiPost(request)
      },
    },
  },
})
