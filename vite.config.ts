import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { createApi } from './server/api.ts'

/** Derselbe Projektspeicher wie bei „npm start“, damit der Abgleich auch beim Entwickeln läuft. */
const projectApi = (): Plugin => ({
  name: 'makerbench-api',
  configureServer(server) {
    const api = createApi(process.env.MAKERBENCH_DATA ?? 'data')
    server.middlewares.use((req, res, next) => { if (!api(req, res)) next() })
  },
})

export default defineConfig({
  plugins: [
    react(),
    projectApi(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      workbox: { maximumFileSizeToCacheInBytes: 5_000_000, navigateFallbackDenylist: [/^\/api\//] },
      manifest: {
        name: 'MakerBench',
        short_name: 'MakerBench',
        description: '3D-Planung für Heimwerker',
        lang: 'de',
        display: 'standalone',
        background_color: '#eceff0',
        theme_color: '#12363d',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
    }),
  ],
  server: { watch: { ignored: ['**/data/**'] } },
  build: { chunkSizeWarningLimit: 1500 },
})
