import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const config = defineConfig({
  resolve: { tsconfigPaths: true },
  server: {
    port: 3000,
    strictPort: true,
    hmr: {
      protocol: 'ws',
      port: 24678,
      clientPort: 24678,
    },
  },
  plugins: [tailwindcss(), tanstackStart(), nitro(), viteReact()],
})

export default config
