import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// Installable on Windows / macOS / Android / iOS, and fully usable offline:
// the service worker precaches the whole app shell; data lives in IndexedDB.
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'apple-touch-icon-180x180.png', 'logo.svg'],
      manifest: {
        name: 'Bahi: stock, billing & khata',
        short_name: 'Bahi',
        description: 'Offline-first inventory, GST billing and payment tracking for wholesalers and distributors.',
        theme_color: '#020817',
        background_color: '#020817',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        // Android: "Share" a customer's message to Bahi and it opens in the order reader
        share_target: { action: '/', method: 'GET', params: { title: 'title', text: 'text', url: 'url' } },
        shortcuts: [
          { name: 'Read a text order', url: '/#/intake' },
          { name: 'New sale', url: '/#/new/sale' },
          { name: 'Payment in', url: '/#/new/receipt' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        navigateFallbackDenylist: [/^\/api\//, /^\/admin\/?$/],
      },
    }),
  ],
  build: { chunkSizeWarningLimit: 1500 },
})
