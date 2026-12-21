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
        theme_color: '#0f6b4c',
        background_color: '#f5f6f3',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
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
