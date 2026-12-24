import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Only WEB_PORT and PORT are read here (docs/ARCHITECTURE.md §1.2); the browser bundle never sees server env.
const webPort = Number(process.env.WEB_PORT ?? 5173)
const apiPort = Number(process.env.PORT ?? 8787)

export default defineConfig({
  plugins: [react()],
  server: {
    port: webPort,
    strictPort: true,
    proxy: {
      '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false },
    },
    fs: {
      // Allow serving ee/web route modules (loaded through import.meta.glob in src/app/ee.ts).
      allow: ['../..'],
    },
  },
  preview: {
    port: webPort,
    strictPort: true,
    proxy: {
      '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false },
    },
  },
})
