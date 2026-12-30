import { accessSync, constants, createReadStream, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createApi } from './api.ts'
import { dropRoot } from './privileges.ts'
import { openStore } from './store.ts'

const root = resolve(import.meta.dirname, '..')
const dist = join(root, 'dist')
/** Gebündelt aus server/mcp.ts, weil der MCP-Zugang das Modell der App mitbenutzt */
const mcpFile = join(root, 'dist-server', 'mcp.js')
const data = resolve(process.env.MAKERBENCH_DATA ?? join(root, 'data'))
const port = Number(process.env.PORT ?? 5173)
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json',
}

if (!existsSync(join(dist, 'index.html')) || !existsSync(mcpFile)) {
  console.error('Die App ist noch nicht gebaut. Bitte zuerst „npm run build“ ausführen.')
  process.exit(1)
}
dropRoot(data)
try {
  mkdirSync(data, { recursive: true })
  accessSync(data, constants.R_OK | constants.W_OK)
  // Bei ACLs einer NAS sagt accessSync mitunter ja, obwohl das Lesen scheitert
  readdirSync(data)
} catch {
  console.error(`Keine Lese- und Schreibrechte für den Projektordner ${data} (Benutzer ${process.getuid?.()}:${process.getgid?.()}). In Docker PUID/PGID in der .env anpassen.`)
  process.exit(1)
}
const store = openStore(data)
const api = createApi(store)
const { createMcp } = await import(pathToFileURL(mcpFile).href) as typeof import('./mcp.ts')
const mcp = createMcp(store)

const server = createServer((req, res) => {
  if (api(req, res) || mcp(req, res)) return
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return }
  let path: string
  try { path = resolve(join(dist, decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname))) } catch { res.writeHead(400).end(); return }
  if (path !== dist && !path.startsWith(dist + sep)) { res.writeHead(404).end(); return }
  if (path === dist) path = join(dist, 'index.html')
  if (!existsSync(path) || !statSync(path).isFile()) { res.writeHead(404).end('Nicht gefunden'); return }
  res.writeHead(200, {
    'Content-Type': MIME[extname(path)] ?? 'application/octet-stream',
    'Cache-Control': path.startsWith(join(dist, 'assets') + sep) ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  if (req.method === 'HEAD') res.end()
  else createReadStream(path).pipe(res)
})

server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} ist belegt. Läuft MakerBench schon? Sonst: PORT=5180 npm start` : e)
  process.exit(1)
})
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => { server.close(() => process.exit(0)); server.closeAllConnections() })
}
server.listen(port, () => {
  // Im Container wären die eigenen Adressen von außen nicht erreichbar
  if (process.env.MAKERBENCH_CONTAINER) { console.log(`MakerBench läuft, Projekte in ${data}`); return }
  console.log(`MakerBench läuft:\n  Dieses Gerät:  http://localhost:${port}`)
  for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) {
    if (a.family === 'IPv4' && !a.internal) console.log(`  Im Heimnetz:   http://${a.address}:${port}`)
  }
  console.log(`  MCP-Server:    http://localhost:${port}/mcp`)
  console.log(`  Projekte in:   ${data}`)
})
