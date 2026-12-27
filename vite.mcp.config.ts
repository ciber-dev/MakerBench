import { defineConfig } from 'vite'

/** Bündelt den MCP-Zugang samt SDK und Modell in eine Datei, damit der Server ohne node_modules läuft. */
export default defineConfig({
  publicDir: false,
  ssr: { noExternal: true },
  build: { ssr: 'server/mcp.ts', outDir: 'dist-server', emptyOutDir: true, target: 'node24' },
})
