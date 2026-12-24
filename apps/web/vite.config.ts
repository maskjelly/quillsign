import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Only WEB_PORT, PORT and the public-URL vars below are read here (docs/ARCHITECTURE.md §1.2); the browser
// bundle never sees server env.
const webPort = Number(process.env.WEB_PORT ?? 5173)
const apiPort = Number(process.env.PORT ?? 8787)

// Absolute site URL for the link-preview tags in index.html (og:image must be absolute). QUILLSIGN_PUBLIC_URL
// wins; on Vercel the project's production domain is used; otherwise the tags fall back to relative paths.
const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL
const siteUrl = (process.env.QUILLSIGN_PUBLIC_URL ?? (vercelHost ? `https://${vercelHost}` : '')).replace(/\/+$/, '')
const siteUrlPlugin = {
  name: 'quillsign-site-url',
  transformIndexHtml: (html: string) => html.replaceAll('__SITE_URL__', siteUrl),
}

export default defineConfig({
  plugins: [react(), siteUrlPlugin],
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
