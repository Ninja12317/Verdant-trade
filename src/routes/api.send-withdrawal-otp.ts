import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/api/send-withdrawal-otp')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleSendWithdrawalOtpPost } = await import('../server/send-withdrawal-otp')
        return handleSendWithdrawalOtpPost(request)
      },
    },
  },
})
