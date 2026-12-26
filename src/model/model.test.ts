import { Box3, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { demoProject, newWood } from './demo'
import { cutsFit, faceAt, lineConvex, sawSetting, snapDelta, woodConvex, worldBox } from './geometry'
import { cutPlan, positions } from './lists'
import { analyseScrew, recommendScrew, type ScrewCase } from './screws'

const dims = { l: 500, w: 45, t: 45 }
const part = (a: number, b = 0) => newWood({ materialId: 'rahmen-45-45', length: 500, start: { miter: a, bevel: b }, end: { miter: a, bevel: b } })

describe('Gehrungen', () => {
  it('45° verkürzt die Innenseite um die Breite je Ende', () => {
    const c = woodConvex(part(45), dims)
    const at = (z: number) => lineConvex(new Vector3(0, 0, z), new Vector3(1, 0, 0), c)!
    expect(at(22.5)[1] - at(22.5)[0]).toBeCloseTo(500)
    expect(at(-22.5)[1] - at(-22.5)[0]).toBeCloseTo(410)
  })
  it('Ecken liegen auf den Ebenen, auch bei Doppelgehrung', () => {
    const c = woodConvex(part(30, -20), dims)
    for (const v of c.verts) {
      const dist = c.planes.map((p) => p.d - p.n.dot(v))
      expect(Math.min(...dist)).toBeGreaterThan(-1e-6)
      expect(dist.filter((d) => Math.abs(d) < 1e-6)).toHaveLength(3)
    }
  })
  it('kennt Sägeeinstellung, Grenzen und Flächen', () => {
    expect(sawSetting({ miter: 0, bevel: 30 })).toEqual({ miter: 0, tilt: 30 })
    expect(sawSetting({ miter: 45, bevel: 45 }).tilt).toBeCloseTo(35.3, 1)
    expect(cutsFit(part(45), dims)).toBe(true)
    expect(cutsFit(part(45), { ...dims, l: 80 })).toBe(false)
    expect(faceAt(part(45), dims, new Vector3(0, 22.5, 3)).face).toBe('top')
    expect(faceAt(part(45), dims, new Vector3(227.5, 0, 0)).face).toBe('end')
  })
})

it('rastet an Nachbarflächen ein', () => {
  const box = (a: number, b: number) => new Box3(new Vector3(a, 0, 0), new Vector3(b, 10, 10))
  expect(snapDelta(box(105, 200), [box(0, 100)])).toEqual([-5, 0, 0])
  expect(snapDelta(box(120, 200), [box(0, 100)])[0]).toBe(0)
})

describe('Schraubenhilfe', () => {
  const base: ScrewCase = { through: 18, base: 45, metal: false, endGrain: false, wood: 'soft' }
  it('empfiehlt gängige Größen', () => {
    expect(recommendScrew(base).spec).toEqual({ d: 4, length: 50, head: 'senk' })
    expect(recommendScrew({ ...base, through: 60, base: 120 }).spec!.d).toBe(6)
  })
  it('füllt das Loch im Beschlag', () => {
    expect(recommendScrew({ ...base, through: 2.5, base: 18, metal: true, holeD: 5 }).spec).toEqual({ d: 4, length: 16, head: 'pan' })
    expect(recommendScrew({ ...base, through: 2.5, base: 45, metal: true, holeD: 5 }).spec!.d).toBe(5)
  })
  it('kommt nie auf der Rückseite heraus', () => {
    for (let through = 3; through < 120; through += 3) for (let b = 6; b < 150; b += 6) for (const metal of [true, false]) {
      const { spec } = recommendScrew({ ...base, through, base: b, metal, holeD: 5 })
      if (spec) {
        expect(spec.length).toBeLessThanOrEqual(through + b - 3)
        expect(spec.length).toBeGreaterThan(through)
      }
    }
  })
})

it('trennt gegenläufige und parallele Gehrungen', () => {
  const p = demoProject()
  const wood = (a: number, b: number) => newWood({ materialId: 'rahmen-45-45', length: 500, start: { miter: a, bevel: 0 }, end: { miter: b, bevel: 0 } })
  const count = (...parts: ReturnType<typeof wood>[]) => positions({ ...p, parts }).length
  expect(count(wood(45, 45), wood(-45, -45))).toBe(1)
  expect(count(wood(45, 45), wood(45, -45))).toBe(2)
  expect(count(wood(30, 0), wood(0, 30))).toBe(1)
})

describe('Beispielprojekt', () => {
  const p = demoProject()
  it('steht auf dem Boden, ist 450 hoch und 800 breit', () => {
    const box = p.parts.reduce((b, x) => b.union(worldBox(x, p.materials)), new Box3())
    expect(box.min.y).toBeCloseTo(0)
    expect(box.max.y).toBeCloseTo(450)
    expect(box.max.x - box.min.x).toBeCloseTo(800)
  })
  it('alle Schrauben greifen, ohne Überschneidung oder Durchstoßen', () => {
    for (const s of p.screws) {
      const a = analyseScrew(p, s)
      expect(a.basePart).not.toBeNull()
      expect(a.advice.warnings).toEqual([])
    }
  })
  it('fasst gleiche Teile zusammen und verschneidet alles', () => {
    expect(positions(p).find((x) => x.parts[0].name === 'Bein')!.parts).toHaveLength(4)
    expect(positions(p)).toHaveLength(4) // Bein, langer Rahmen, kurzer Rahmen, Platte
    const plan = cutPlan(p)
    expect(plan).toHaveLength(2)
    expect(plan.every((x) => x.result.unplaced.length === 0)).toBe(true)
  })
})
