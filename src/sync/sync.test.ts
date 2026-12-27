import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createApi } from '../../server/api.ts'
import { openStore } from '../../server/store.ts'
import { emptyProject } from '../model/demo'
import type { Project } from '../model/types'
import { PREFIX } from './storage'
import { createSync, type SyncStatus } from './sync'

let server: Server, base: string, dir: string
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'makerbench-'))
  const api = createApi(openStore(dir))
  server = createServer((q, s) => { if (!api(q, s)) s.writeHead(404).end() })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterEach(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true }) })

function device() {
  const map = new Map<string, string>()
  const storage = {
    getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k), key: (i: number) => [...map.keys()][i] ?? null, get length() { return map.size },
  }
  const log = { status: '' as SyncStatus | '', removed: [] as string[], forks: 0, latest: undefined as string | null | undefined }
  const options = {
    storage, base, onStatus: (s: SyncStatus) => { log.status = s }, onApplied: () => {},
    onRemoved: (id: string) => { log.removed.push(id) }, onForked: () => { log.forks++ }, onReady: (l: string | null) => { log.latest = l },
  }
  const s = createSync(options)
  return {
    log, options, sync: s.sync,
    save: (p: Project) => { map.set(PREFIX + p.id, JSON.stringify(p)); s.changed(p.id) },
    remove: (id: string) => { map.delete(PREFIX + id); s.deleted(id) },
    names: () => [...map].filter(([k]) => k.startsWith(PREFIX)).map(([, v]) => (JSON.parse(v) as Project).name).sort(),
  }
}

it('überträgt Projekte und Änderungen in beide Richtungen', async () => {
  const pc = device(), tab = device(), p = emptyProject('Regal')
  pc.save(p); await pc.sync(); await tab.sync()
  expect(tab.names()).toEqual(['Regal'])
  expect(tab.log.latest).toBe(p.id)
  tab.save({ ...p, name: 'Regal 2' }); await tab.sync(); await pc.sync()
  expect(pc.names()).toEqual(['Regal 2'])
  expect([pc.log, tab.log].map((l) => [l.status, l.forks])).toEqual([['synced', 0], ['synced', 0]])
})

it('behält bei gleichzeitiger Änderung beide Fassungen auf beiden Geräten', async () => {
  const pc = device(), tab = device(), p = emptyProject('Regal')
  pc.save(p); await pc.sync(); await tab.sync()
  pc.save({ ...p, name: 'PC' }); tab.save({ ...p, name: 'Tablet' })
  await pc.sync(); await tab.sync(); await pc.sync()
  expect(tab.log.forks).toBe(1)
  expect(pc.names()).toEqual(tab.names())
  expect(pc.names()).toEqual(['PC', expect.stringMatching(/^Tablet \(Kopie/)])
})

it('erkennt identische Stände ohne Kopie', async () => {
  const pc = device(), tab = device(), p = emptyProject('Regal')
  pc.save(p); tab.save(p); await pc.sync(); await tab.sync()
  expect(tab.log.forks).toBe(0)
  expect(tab.names()).toEqual(['Regal'])
})

it('löscht überall, aber nie ungesehene Änderungen', async () => {
  const pc = device(), tab = device(), a = emptyProject('A'), b = emptyProject('B'), c = emptyProject('C')
  for (const p of [a, b, c]) pc.save(p)
  await pc.sync(); await tab.sync()
  pc.remove(a.id); await pc.sync(); await tab.sync()
  expect(tab.names()).toEqual(['B', 'C'])
  expect(tab.log.removed).toEqual([a.id])
  expect(JSON.parse(readFileSync(join(dir, `${a.id}.json`), 'utf8')).project.name).toBe('A')
  // Am PC gelöscht, am Tablet inzwischen geändert – in beiden Reihenfolgen
  tab.save({ ...b, name: 'B neu' }); await tab.sync(); pc.remove(b.id); await pc.sync()
  expect(pc.names()).toEqual(['B neu', 'C'])
  pc.remove(c.id); await pc.sync(); tab.save({ ...c, name: 'C neu' }); await tab.sync(); await pc.sync()
  expect(pc.names()).toEqual(['B neu', expect.stringMatching(/^C neu \(Kopie/)])
})

it('arbeitet offline weiter und holt den Abgleich nach', async () => {
  const pc = device(), p = emptyProject('Regal')
  const target = pc.options.base
  const off = createSync({ ...pc.options, base: 'http://127.0.0.1:1' })
  pc.options.storage.setItem(PREFIX + p.id, JSON.stringify(p))
  await off.sync()
  expect(pc.log.status).toBe('offline')
  expect(pc.names()).toEqual(['Regal'])
  await createSync({ ...pc.options, base: target }).sync()
  const tab = device(); await tab.sync()
  expect(tab.names()).toEqual(['Regal'])
})

it('verliert nichts, wenn während der Übertragung weitergearbeitet wird', async () => {
  const pc = device(), tab = device(), p = emptyProject('0')
  for (let i = 1; i <= 15; i++) { pc.save({ ...p, name: String(i) }); void pc.sync(); await new Promise((r) => setTimeout(r, 2)) }
  await pc.sync(); await pc.sync(); await tab.sync()
  expect(tab.names()).toEqual(['15'])
  expect(pc.log.forks).toBe(0)
})

it('weist Unfug ab', async () => {
  const put = (id: string, body: string, type = 'application/json') => fetch(`${base}/api/projects/${id}`, { method: 'PUT', body, headers: { 'Content-Type': type } })
  const good = (id: string) => JSON.stringify({ baseRev: 0, project: { id, name: 'x', parts: [] } })
  expect((await put('..%2Fx', good('x'))).status).toBe(404)
  expect((await put('abc', good('xyz'))).status).toBe(400)
  expect((await put('abc', 'null')).status).not.toBe(200)
  expect((await put('abc', good('abc'), 'text/plain')).status).toBe(415)
  expect((await put('abc', good('abc'))).status).toBe(200)
  expect((await put('abc', good('abc'))).status).toBe(409)
})
