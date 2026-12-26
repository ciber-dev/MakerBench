import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join } from 'node:path'

/** Gelöschte Projekte bleiben als Datei erhalten, damit andere Geräte die Löschung mitbekommen. */
interface Entry { rev: number; updatedAt: string; deleted: boolean; project: { id: string; name: string } }

const ID = /^[a-z0-9]{1,40}$/i
const MAX_BODY = 10_000_000

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) { reject(new HttpError(413, 'Projekt ist zu groß')); req.resume() } else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/** Bearbeitet /api/…; gibt false zurück, wenn die Anfrage nicht dazugehört. */
export function createApi(dir: string) {
  mkdirSync(dir, { recursive: true })
  const clients = new Set<ServerResponse>()
  const file = (id: string) => join(dir, `${id}.json`)
  const read = (id: string): Entry | null => {
    let text: string
    try { text = readFileSync(file(id), 'utf8') } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    }
    return JSON.parse(text) as Entry
  }
  /** Erst daneben schreiben, dann umbenennen: ein Absturz hinterlässt nie eine halbe Datei. */
  const write = (id: string, entry: Entry) => {
    writeFileSync(`${file(id)}.tmp`, JSON.stringify(entry))
    renameSync(`${file(id)}.tmp`, file(id))
    for (const c of clients) c.write(`data: ${JSON.stringify({ id, rev: entry.rev })}\n\n`)
  }
  const json = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(body))
  }

  async function handle(req: IncomingMessage, res: ServerResponse, url: URL) {
    if (url.pathname === '/api/events' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' })
      res.write(': verbunden\n\n')
      clients.add(res)
      const beat = setInterval(() => res.write(': \n\n'), 25_000)
      res.on('close', () => { clearInterval(beat); clients.delete(res) })
      return
    }
    if (url.pathname === '/api/projects' && req.method === 'GET') {
      const list = readdirSync(dir).filter((f) => f.endsWith('.json') && ID.test(f.slice(0, -5))).flatMap((f) => {
        try {
          const { rev, updatedAt, deleted } = read(f.slice(0, -5))!
          return [{ id: f.slice(0, -5), rev, updatedAt, deleted }]
        } catch (e) { console.error(`MakerBench: ${f} ist nicht lesbar`, e); return [] }
      })
      return json(res, 200, list)
    }
    const id = url.pathname.match(/^\/api\/projects\/([^/]+)$/)?.[1]
    if (!id || !ID.test(id)) throw new HttpError(404, 'Unbekannte Adresse')
    if (req.method === 'GET') {
      const entry = read(id)
      if (!entry || entry.deleted) throw new HttpError(404, 'Projekt nicht gefunden')
      return json(res, 200, { rev: entry.rev, project: entry.project })
    }
    if (req.method !== 'PUT' && req.method !== 'DELETE') throw new HttpError(405, 'Nicht erlaubt')
    // Fremde Webseiten können ohne CORS-Freigabe kein JSON schicken
    if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'JSON erwartet')
    let body: { baseRev?: unknown; project?: Entry['project'] & { parts?: unknown } }
    try { body = JSON.parse(await readBody(req)) } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, 'Ungültiges JSON') }
    // Ab hier synchron: zwischen Vergleich und Schreiben kommt keine andere Anfrage dazwischen
    const entry = read(id)
    if ((entry?.rev ?? 0) !== body?.baseRev) return json(res, 409, { rev: entry?.rev ?? 0 })
    const next = { rev: (entry?.rev ?? 0) + 1, updatedAt: new Date().toISOString() }
    if (req.method === 'DELETE') {
      if (entry) write(id, { ...next, deleted: true, project: entry.project })
    } else {
      const p = body.project
      if (!p || p.id !== id || typeof p.name !== 'string' || !Array.isArray(p.parts)) throw new HttpError(400, 'Kein gültiges Projekt')
      write(id, { ...next, deleted: false, project: p })
    }
    json(res, 200, { rev: next.rev })
  }

  return (req: IncomingMessage, res: ServerResponse): boolean => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (!url.pathname.startsWith('/api/')) return false
    handle(req, res, url).catch((e: unknown) => {
      const status = e instanceof HttpError ? e.status : 500
      if (status === 500) console.error(e)
      if (!res.headersSent) json(res, status, { error: e instanceof HttpError ? e.message : 'Serverfehler' })
      else res.end()
    })
    return true
  }
}
