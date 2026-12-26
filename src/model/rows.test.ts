import { expect, it } from 'vitest'
import { emptyProject, newWood } from './demo'
import { positions } from './lists'
import { centered, countFor, createRow, editRow, holeGroups, holeSpan, moveHole, overhangs, reflowRows, removeRow, rowSpacing, screwSpan, splitRow, toPitch } from './rows'
import type { Hole, Project, Screw, WoodPart } from './types'

const hole: Hole = { id: 'h', face: 'top', u: 507, v: 37, d: 5, depth: 12, countersink: 0 }
const setup = (part: Partial<WoodPart> = {}, screw: Partial<Screw> = {}): Project => ({
  ...emptyProject(),
  parts: [newWood({ id: 'a', materialId: 'leimholz-18', length: 1000, width: 300, holes: [hole], ...part })],
  screws: [{ id: 's', partId: 'a', position: [7, 9, 40], direction: [0, -1, 0], d: 4, length: 40, head: 'senk', auto: true, ...screw }],
})
const wood = (p: Project) => p.parts[0] as WoodPart
const xs = (p: Project, axis = 0) => p.screws.map((s) => s.position[axis])
const us = (p: Project) => wood(p).holes.map((h) => h.u)
const screwRow = (p: Project, axis: 0 | 2 = 0) => createRow(p, 's', screwSpan(p, p.screws[0], axis)!, axis)
const holeRow = (p: Project) => createRow(p, 'h', holeSpan(p, wood(p), wood(p).holes[0], 0)!, 0)
const resize = (p: Project, length: number) => reflowRows({ ...p, parts: [{ ...wood(p), length }] })

it('verteilt Schrauben gleichmäßig, egal wo die erste saß', () => {
  const p = screwRow(setup()), row = p.screws[0].row!
  expect(xs(p)).toEqual([-450, -270, -90, 90, 270, 450])
  expect(p.screws.every((s) => s.position[1] === 9 && s.position[2] === 40)).toBe(true)
  expect(new Set(p.screws.map((s) => s.id)).size).toBe(6)
  expect(p.screws[0].id).toBe('s')
  expect(us(p)).toEqual([507])
  const span = screwSpan(p, p.screws[0], 0)!
  expect(rowSpacing(span, row)).toBeCloseTo(180)
  expect(xs(editRow(p, row.id, { count: 3 }))).toEqual([-450, 0, 450])
  expect([300, 299].map((n) => countFor(span, row, n))).toEqual([4, 5])
  expect(xs(screwRow(setup(), 2), 2)).toEqual([-100, 100])
})

it('verteilt Löcher und beherrscht ein festes Raster', () => {
  const p = holeRow(setup()), h = wood(p).holes[0], span = holeSpan(p, wood(p), h, 0)!
  expect(us(p)).toEqual([50, 230, 410, 590, 770, 950])
  expect(wood(p).holes.every((x) => x.v === 37 && x.d === 5 && x.depth === 12)).toBe(true)
  expect(p.screws).toHaveLength(1)
  const grid = editRow(p, h.row!.id, toPitch(span, h.row!, 32))
  expect(us(grid)).toHaveLength(29)
  expect(us(grid).every((u, i) => u === 50 + 32 * i)).toBe(true)
  const row = wood(grid).holes[0].row!
  expect(overhangs(span, row)).toBe(false)
  // Kürzeres Teil: Raster bleibt exakt, die Überlänge wird gemeldet
  const short = resize(grid, 500)
  expect(us(short).slice(0, 3)).toEqual([50, 82, 114])
  expect(overhangs(holeSpan(short, wood(short), wood(short).holes[0], 0)!, row)).toBe(true)
  expect(us(editRow(grid, row.id, { pitch: undefined, count: 6 }))).toEqual(us(p))
})

it('rückt bei geänderter Teillänge mit und bleibt sonst unverändert', () => {
  const p = holeRow(screwRow(setup()))
  expect(reflowRows(p)).toBe(p)
  const longer = resize(p, 1200)
  expect([xs(longer)[0], xs(longer).at(-1)]).toEqual([-550, 550])
  expect([us(longer)[0], us(longer).at(-1)]).toEqual([50, 1150])
  const tiny = resize(p, 60)
  expect(xs(tiny).every((x) => Math.abs(x) < 30)).toBe(true)
  expect(new Set(xs(tiny)).size).toBe(6)
})

it('misst bei Gehrungen von der tatsächlichen Kante', () => {
  const cut = { miter: 45, bevel: 0 }
  const p = setup({ start: cut, end: cut, holes: [{ ...hole, v: 10 }] }, { position: [0, 9, -140] })
  expect(screwSpan(p, p.screws[0], 0)!.map(Math.round)).toEqual([-210, 210])
  expect(xs(screwRow(p))[0]).toBeCloseTo(-160)
  expect(us(holeRow(p))[0]).toBeCloseTo(340)
})

it('verteilt nicht in Schraubrichtung, füllt Lücken neu, löst auf und löscht', () => {
  const p = setup()
  expect(screwSpan(p, p.screws[0], 1)).toBeNull()
  const made = screwRow(p), id = made.screws[0].row!.id
  const gap = { ...made, screws: made.screws.filter((_, i) => i !== 2) }
  expect(reflowRows(gap)).toBe(gap)
  expect(editRow(gap, id, { startGap: 60 }).screws).toHaveLength(5)
  expect(editRow(gap, id, { count: 6 }).screws).toHaveLength(6)
  expect(splitRow(made, id).screws.map((s) => s.row)).toEqual(Array(6).fill(undefined))
  expect(removeRow(made, id).screws).toHaveLength(0)
})

it('zählt Teile mit gleichen Lochreihen als dieselbe Position', () => {
  const p = holeRow(setup()), q = holeRow(setup({ id: 'b' }))
  expect(positions({ ...p, parts: [...p.parts, ...q.parts] })).toHaveLength(1)
})

it('erkennt gewendete Teile mit Bohrungen, aber keine spiegelverkehrten', () => {
  const p = setup(), at = (id: string, h: Partial<Hole>) => newWood({ ...wood(p), id, holes: [{ ...hole, ...h }] })
  const count = (...parts: WoodPart[]) => positions({ ...p, parts }).length
  expect(count(at('a', { u: 100, v: 37 }), at('b', { u: 900, v: 263 }))).toBe(1) // um die Hochachse gedreht
  expect(count(at('a', { u: 100, v: 37 }), at('b', { u: 900, v: 37 }))).toBe(2) // linke und rechte Seitenwand
  expect(count(at('a', { u: 100, v: 37 }), at('b', { u: 100, v: 263, face: 'bottom' }))).toBe(1)
})

it('verschiebt einzelne Löcher und bleibt auf der Fläche', () => {
  const p = setup(), at = (u: number, v: number) => { const h = wood(moveHole(p, 'a', 'h', u, v)).holes[0]; return [h.u, h.v] }
  expect(at(200, 80)).toEqual([200, 80])
  expect(at(-50, 900)).toEqual([2.5, 297.5])
})

it('verschiebt Lochreihen als Ganzes, ohne den Abstand zu ändern', () => {
  const p = holeRow(setup()), third = wood(p).holes[2]
  const moved = moveHole(p, 'a', third.id, third.u + 30, 100)
  expect(us(moved)).toEqual([80, 260, 440, 620, 800, 980])
  expect(wood(moved).holes.every((h) => h.v === 100)).toBe(true)
  // Am Rand ist Schluss
  expect(us(moveHole(p, 'a', third.id, 900, 37))).toEqual([97.5, 277.5, 457.5, 637.5, 817.5, 997.5])
  const grid = editRow(p, third.row!.id, { pitch: 32, count: 10 })
  expect(us(moveHole(grid, 'a', 'h', 0, 37))[0]).toBe(2.5)
  expect(us(moveHole(grid, 'a', 'h', 999, 37)).at(-1)).toBe(997.5)
})

it('nummeriert Reihen und Löcher stabil', () => {
  const p = holeRow(setup({ holes: [hole, { ...hole, id: 'x', v: 200, label: 'Kabel' }] }))
  const titles = (q: Project) => holeGroups(wood(q)).map((g) => `${g.nr} ${g.title} ${g.members.length}`)
  expect(titles(p)).toEqual(['1 Lochreihe 1 6', '2 Kabel 1'])
  expect(titles(editRow(p, wood(p).holes[0].row!.id, { count: 3 }))).toEqual(['1 Lochreihe 1 3', '2 Kabel 1'])
})

it('richtet eine verrutschte Reihe wieder mittig aus', () => {
  const p = holeRow(setup()), id = wood(p).holes[0].row!.id
  const fix = (q: Project) => {
    const h = wood(q).holes[0], c = centered(holeSpan(q, wood(q), h, 0)!, h.row!)
    return c && editRow(q, id, c)
  }
  expect(fix(p)).toBeNull()
  const slipped = moveHole(p, 'a', 'h', 83.3, 37)
  expect(us(slipped)[0]).toBe(83.3)
  expect(us(fix(slipped)!)).toEqual(us(p))
  // Im festen Raster bleibt der Abstand exakt, nur die Ränder werden gleich
  const grid = fix(editRow(p, id, { pitch: 32, count: 10 }))!
  expect([us(grid)[0], us(grid)[1], us(grid).at(-1)]).toEqual([356, 388, 644])
})
