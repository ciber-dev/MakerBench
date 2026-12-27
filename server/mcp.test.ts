import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { demoProject } from '../src/model/demo'
import { overlaps } from '../src/model/parts'
import type { Project } from '../src/model/types'
import { createMcp } from './mcp.ts'
import { openStore, type Store } from './store.ts'

let server: Server, base: string, dir: string, store: Store, client: Client
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'makerbench-'))
  store = openStore(dir)
  const mcp = createMcp(store)
  server = createServer((q, s) => { if (!mcp(q, s)) s.writeHead(404).end() })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`
  client = new Client({ name: 'test', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(base)))
})
afterEach(async () => { await client.close(); server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true }) })

const raw = async (name: string, args: Record<string, unknown> = {}) => {
  const res = await client.callTool({ name, arguments: args })
  return { error: !!res.isError, text: (res.content as { text: string }[])[0].text }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = async (name: string, args?: Record<string, unknown>): Promise<any> => {
  const { error, text } = await raw(name, args)
  if (error) throw new Error(text)
  return JSON.parse(text)
}
const saved = (id: string) => store.read(id)!.project as Project

/** Senkrechte Seite links, Boden stößt rechts mit der Stirnseite daran */
async function corner() {
  const { id: projectId } = await call('create_project', { name: 'Regal' })
  const { parts, overlaps } = await call('add_parts', { projectId, parts: [
    { type: 'wood', name: 'Seite', materialId: 'leimholz-18', length: 800, width: 300, position: [9, 400, 0], rotation: [0, 0, 90] },
    { type: 'wood', name: 'Boden', materialId: 'leimholz-18', length: 600, width: 300, position: [318, 400, 0] },
  ] })
  expect(overlaps).toEqual([])
  return { projectId, side: parts[0].id as string, shelf: parts[1].id as string }
}

it('plant ein Regal vom leeren Projekt bis zum Schnittplan', async () => {
  const written: number[] = []
  store.onWrite((_, rev) => written.push(rev))
  const { projectId, side } = await corner()
  expect((await call('list_projects')).map((p: { name: string }) => p.name)).toEqual(['Regal'])
  // rotation 90° um Z: Oberseite der Seite zeigt nach links, also von dort in den Boden schrauben
  const part = await call('get_part', { projectId, partId: side })
  expect(part.faces.top.facing).toEqual([-1, 0, 0])
  const [screws] = await call('add_screws', { projectId, partId: side, face: 'top', u: 400, v: 150, row: { along: 'width', count: 3 } })
  expect(screws.ids).toHaveLength(3)
  expect(screws.intoPartIds).toHaveLength(1)
  const [dowels] = await call('add_dowels', { projectId, partId: side, face: 'top', u: 400, v: 100 })
  expect(dowels.partIds).toHaveLength(2)
  const holes = await call('add_hole', { projectId, partId: side, face: 'bottom', u: 100, v: 37, d: 5, depth: 10, row: { along: 'length', pitch: 32, count: 5, startGap: 100 } })
  expect(holes.holes[0].at.map((x: number[]) => x[0])).toEqual([100, 132, 164, 196, 228])
  expect((await call('get_project', { projectId })).contacts).toMatchObject([{ glued: true, dowels: 1 }])
  expect((await call('get_lists', { projectId })).parts).toHaveLength(2)
  expect((await call('get_cut_plan', { projectId })).totalCost).toBeGreaterThan(0)
  expect(written).toEqual([1, 2, 3, 4, 5])
})

it('löscht Reihen ganz und Teile samt Verbindungen', async () => {
  const { projectId, side } = await corner()
  const [s] = await call('add_screws', { projectId, partId: side, face: 'top', u: 400, v: 150, row: { along: 'width', count: 4 } })
  expect((await call('remove_items', { projectId, ids: s.ids })).removed.screws).toBe(4)
  await call('add_dowels', { projectId, partId: side, face: 'top', u: 400, v: 100 })
  expect((await call('remove_items', { projectId, ids: [side] })).removed).toMatchObject({ parts: 1, dowels: 1 })
  expect(saved(projectId)).toMatchObject({ screws: [], dowels: [] })
})

it('ändert, richtet aus und meldet Überschneidungen', async () => {
  const { projectId, side, shelf } = await corner()
  const moved = await call('update_parts', { projectId, parts: [{ id: shelf, position: [300, 400, 0] }] })
  expect(moved.overlaps).toMatchObject([{ depth: 18 }])
  const aligned = await call('align_part', { projectId, partId: shelf, referenceId: side, axis: 'x', mode: 'after' })
  expect(aligned.part.position).toEqual([318, 400, 0])
  expect(aligned.overlaps).toEqual([])
})

it('schlägt eine Tür an und entfernt die Scharniere wieder', async () => {
  const { projectId, side } = await corner()
  // Tür steht vor der Seite: Länge nach oben, Dicke nach vorne
  const { parts: [door] } = await call('add_parts', { projectId, parts: [
    { type: 'wood', name: 'Tür', materialId: 'leimholz-18', length: 800, width: 400, position: [200, 400, 159], rotation: [90, 90, 0] },
  ] })
  const results = await Promise.all(['front', 'back'].map((s) => raw('add_hinges', { projectId, doorId: door.id, side: s, kind: 'cup' })))
  expect(results.filter((x) => x.error)).toHaveLength(1)
  const [set] = JSON.parse(results.find((x) => !x.error)!.text)
  expect(set).toMatchObject({ bodyIds: [side], overlay: [18], warnings: [] })
  expect((await call('get_lists', { projectId })).hinges).toEqual([{ name: 'Topfscharnier 35 mm, Vollaufschlag', count: 2 }])
  expect((await call('remove_items', { projectId, ids: set.ids })).removed.hinges).toBe(2)
})

it('fräst Kanten und nimmt sie zurück', async () => {
  const { projectId, side, shelf } = await corner()
  const edges = ['top-front', 'bottom-front']
  const parts = await call('route_edges', { projectId, partIds: [side, shelf], edges, kind: 'round', size: 9 })
  expect(parts.map((p: { routedEdges: { edges: string[] }[] }) => p.routedEdges[0].edges)).toEqual([edges, edges])
  expect((await raw('route_edges', { projectId, partIds: [side], edges, kind: 'round', size: 9.5 })).error).toBe(true)
  expect((await raw('route_edges', { projectId, partIds: [side], edges, kind: 'bevel', size: 5 })).error).toBe(true)
  expect((await call('remove_items', { projectId, ids: [parts[0].routedEdges[0].id] })).removed.routes).toBe(1)
  expect((await call('get_lists', { projectId })).parts).toHaveLength(2)
})

it('verschraubt Winkel, aber jedes Loch nur einmal', async () => {
  const { projectId } = await corner()
  const { parts: [b] } = await call('add_parts', { projectId, parts: [{ type: 'bracket', bracketId: 'winkel-40-15', position: [18, 409, 0] }] })
  const screws = await call('screw_brackets', { projectId, bracketPartIds: [b.id] })
  expect(screws).toHaveLength(4)
  expect(screws.every((s: { intoPartIds: string[] }) => s.intoPartIds.length === 1)).toBe(true)
  expect(await call('screw_brackets', { projectId, bracketPartIds: [b.id] })).toEqual([])
})

it('weist Unfug ab, ohne das Projekt zu ändern', async () => {
  const { projectId, side, shelf } = await corner()
  const before = store.read(projectId)
  const wood = { type: 'wood', name: 'x', materialId: 'leimholz-18', length: 100, width: 100, position: [0, 0, 0] }
  for (const [tool, args] of [
    ['add_parts', { parts: [{ ...wood, materialId: 'gibtsnicht' }] }],
    ['add_parts', { parts: [wood, { ...wood, width: undefined }] }],
    ['add_parts', { parts: [{ ...wood, start: { miter: 60 }, end: { miter: 60 } }] }],
    ['add_parts', { parts: [{ ...wood, length: -5 }] }],
    ['add_hole', { partId: side, face: 'top', u: 900, v: 10, d: 5 }],
    ['add_hole', { partId: side, face: 'top', u: 100, v: 10, d: 5, row: { along: 'length', pitch: 100, count: 20 } }],
    ['add_dowels', { partId: side, face: 'top', u: 100, v: 100 }],
    ['remove_items', { ids: [shelf, 'gibtsnicht'] }],
  ] as [string, Record<string, unknown>][]) expect((await raw(tool, { projectId, ...args })).error, tool).toBe(true)
  expect((await raw('get_project', { projectId: '../x' })).error).toBe(true)
  expect(store.read(projectId)).toEqual(before)
  store.write(projectId, before!.project, true)
  expect((await raw('get_project', { projectId })).error).toBe(true)
})

it('sperrt fremde Webseiten aus', async () => {
  const post = (origin: string) => fetch(base, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{}' })
  expect((await post('https://example.com')).status).toBe(403)
  expect((await post('null')).status).toBe(403)
  expect((await post(new URL(base).origin)).status).not.toBe(403)
})

it('hält Gehrungen im Beispielprojekt nicht für Überschneidungen', () => {
  const { parts, materials } = demoProject()
  expect(overlaps(parts, materials)).toEqual([])
})
