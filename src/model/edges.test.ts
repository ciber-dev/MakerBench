import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import { emptyProject, newWood } from './demo'
import { EDGE_KEYS, edgesText, maxRoute, nearestEdge, routesFit, turnEdge, withRoute, woodSolid } from './edges'
import { positions } from './lists'
import type { EdgeKey, Route, WoodPart } from './types'

const dims = { l: 400, w: 100, t: 20 }
const board = (p: Partial<WoodPart> = {}) => newWood({ materialId: 'leimholz-18', length: 400, width: 100, ...p })
const route = (edges: EdgeKey[], kind: Route['kind'] = 'round', size = 5, depth = size): Route => ({ id: kind + size, kind, size, depth, edges })

/** Volumen über alle Dreiecke; stimmt nur, wenn der Körper geschlossen und richtig herum ist */
function volume(part: WoodPart) {
  const { position: p } = woodSolid(part, dims)
  let sum = 0
  for (let i = 0; i < p.length; i += 9) {
    const [a, b, c] = [0, 3, 6].map((k) => new Vector3(p[i + k], p[i + k + 1], p[i + k + 2]))
    sum += a.dot(b.cross(c)) / 6
  }
  return sum
}
/** Jede Dreiecksseite muss genau eine Gegenseite haben, sonst ist der Körper undicht */
function open(part: WoodPart) {
  const { position: p } = woodSolid(part, dims), sides = new Map<string, number>()
  for (let i = 0; i < p.length; i += 9) {
    const v = [0, 3, 6].map((k) => p.slice(i + k, i + k + 3).join())
    v.forEach((a, k) => {
      const b = v[(k + 1) % 3]
      sides.set(a < b ? `${a}|${b}` : `${b}|${a}`, (sides.get(a < b ? `${a}|${b}` : `${b}|${a}`) ?? 0) + (a < b ? 1 : -1))
    })
  }
  return [...sides.values()].filter(Boolean).length
}

it('nimmt genau das Holz weg, das der Fräser wegnimmt', () => {
  expect(volume(board())).toBeCloseTo(800_000, 0)
  expect(woodSolid(board(), dims).lines).toHaveLength(24)
  expect(volume(board({ routes: [route(['top-front'], 'chamfer', 5)] }))).toBeCloseTo(800_000 - 400 * 12.5, 0)
  expect(volume(board({ routes: [route(['top-front'], 'bevel', 30, 10)] }))).toBeCloseTo(800_000 - 400 * 150, 0)
  const round = 400 * 25 * (1 - Math.PI / 4)
  expect(Math.abs(800_000 - volume(board({ routes: [route(['top-front'])] })) - round) / round).toBeLessThan(0.05)
})

it('bleibt dicht: alle Kanten, Halbrund und Doppelgehrung', () => {
  const miter = { start: { miter: 45, bevel: 20 }, end: { miter: -30, bevel: 0 } }
  for (const shape of [{}, miter]) for (const kind of ['round', 'chamfer', 'bevel'] as const) {
    const part = board({ ...shape, routes: [route(EDGE_KEYS, kind, 4, 3)] })
    expect(open(part), JSON.stringify([shape, kind])).toBe(0)
    expect(volume(part)).toBeLessThan(volume(board(shape)))
  }
  expect(open(board({ routes: [route(['top-front', 'bottom-front'], 'round', 10)] }))).toBe(0)
})

it('zeichnet den Grat, wo zwei Schrägen sich treffen, aber keine Naht im Halbrund', () => {
  const long = (kind: Route['kind']) => {
    const { lines } = woodSolid(board({ routes: [route(['top-front', 'bottom-front'], kind, 10)] }), dims)
    return lines.filter((p, i) => i % 2 === 0 && p.distanceTo(lines[i + 1]) > 399 && Math.abs(p.y) < 0.01).length
  }
  expect([long('chamfer'), long('round')]).toEqual([1, 0])
})

it('kennt die Grenzen des Teils', () => {
  const both = route(['top-front', 'bottom-front'])
  const part = board({ routes: [both] })
  expect(maxRoute(part, dims, both, 'size')).toBe(10)
  expect(routesFit(board({ routes: [{ ...both, size: 10 }] }), dims)).toBe(true)
  expect(routesFit(board({ routes: [{ ...both, size: 10.1 }] }), dims)).toBe(false)
  const flat = route(['top-front'], 'bevel', 30, 8)
  expect(maxRoute(board({ routes: [flat] }), dims, flat, 'size')).toBe(100)
  expect(maxRoute(board({ routes: [flat] }), dims, flat, 'depth')).toBe(20)
})

it('gibt jede Kante nur einer Fräsung', () => {
  const part = withRoute(board({ routes: [route(['top-front', 'top-back'])] }), route(['top-front'], 'chamfer'))
  expect(part.routes!.map((r) => r.edges)).toEqual([['top-back'], ['top-front']])
})

it('findet Kanten und benennt sie', () => {
  expect(nearestEdge(board(), dims, new Vector3(50, 10, 45))).toEqual({ key: 'top-front', distance: 5 })
  expect(nearestEdge(board(), dims, new Vector3(-198, 10, 0)).key).toBe('top-start')
  expect(edgesText(EDGE_KEYS)).toBe('Alle Kanten')
  expect(edgesText(['top-back', 'top-end', 'top-front', 'top-start', 'front-end'])).toBe('Oben rundum, Vorne Ende')
  expect(turnEdge('top-start', [-1, -1, 1])).toBe('bottom-end')
})

it('fasst gewendete Teile zusammen, unterschiedlich gefräste nicht', () => {
  const count = (...routes: Route[]) => positions({ ...emptyProject(), parts: [board({ routes: [route(['top-front'])] }), ...routes.map((r) => board({ routes: [r] }))] }).length
  expect(count(route(['bottom-back']))).toBe(1)
  expect(count(route(['top-front'], 'round', 6))).toBe(2)
  expect(count(route(['top-start']))).toBe(2)
})
