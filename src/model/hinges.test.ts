import { expect, it } from 'vitest'
import { emptyProject, newWood } from './demo'
import { addHingeSet, analyseHinge, hingeCount, hingeSideAt, type HingeSide } from './hinges'
import { boresOf } from './joints'
import { hardware } from './lists'
import { removePart } from './parts'
import { reanchor, reflowRows } from './rows'
import { Vector3 } from 'three'
import type { Hinge, Project, WoodPart } from './types'

const M = 'leimholz-18'
/** Schrank 600×800×300 (vorne bei Z = 150), Tür mit der Länge nach oben; im gedrehten Teil zeigt Z nach links */
function cabinet(door: Partial<WoodPart>): Project {
  const up = { materialId: M, length: 800, width: 300, rotation: [0, 0, 90] as [number, number, number] }
  return { ...emptyProject(), parts: [
    { ...newWood({ ...up, name: 'Links', position: [9, 400, 0] }), id: 'left' },
    { ...newWood({ ...up, name: 'Rechts', position: [591, 400, 0] }), id: 'right' },
    { ...newWood({ name: 'Boden', materialId: M, length: 564, width: 300, position: [300, 9, 0] }), id: 'floor' },
    { ...newWood({ name: 'Tür', materialId: M, length: 800, width: 600, position: [300, 400, 159], rotation: [90, 90, 0], ...door }), id: 'door' },
  ] }
}
const bodies = (p: Project) => p.hinges.map((h) => analyseHinge(p, h).body?.id)
const place = (p: Project, side: HingeSide, style: Partial<Hinge> = {}) => addHingeSet(p, 'door', side, { kind: 'cup', mount: 'outside', ...style })!.project
const sideAt = (p: Project, id: string) => (['front', 'back'] as const).find((s) => bodies(place(p, s))[0] === id)!

it('findet Korpusseite und Anschlag', () => {
  const full = cabinet({}), side = sideAt(full, 'left')
  expect(sideAt(full, 'right')).not.toBe(side)
  const a = analyseHinge(place(full, side), place(full, side).hinges[0])
  expect(a).toMatchObject({ mount: 'full', overlay: 18, cupGap: 5, warnings: [] })
  // Halber Aufschlag: Tür beginnt 9 mm weiter rechts
  const half = place(cabinet({ width: 582 }), side)
  expect(analyseHinge(half, half.hinges[0])).toMatchObject({ mount: 'half', overlay: 9, warnings: [] })
  // Einliegend mit 2 mm Fuge, vorne bündig
  const inset = place(cabinet({ width: 560, position: [300, 400, 141], length: 760 }), side)
  expect(analyseHinge(inset, inset.hinges[0])).toMatchObject({ mount: 'inset', overlay: -2, warnings: [] })
  expect(addHingeSet(cabinet({ position: [300, 400, 180] }), 'door', side, { kind: 'cup', mount: 'outside' })).toBeNull()
})

it('bohrt Topf und Montageplatte an die richtige Stelle', () => {
  const p = place(cabinet({}), sideAt(cabinet({}), 'left')), bores = boresOf(p)
  const cups = bores.get('door')!.filter((b) => b.d === 35)
  expect(cups).toHaveLength(2)
  expect(cups.map((b) => b.u)).toEqual([100, 700])
  expect(cups.every((b) => Math.min(b.v, 600 - b.v) === 22.5 && b.depth === 13)).toBe(true)
  const plate = bores.get('left')!
  expect(plate).toHaveLength(4)
  // Innenseite der linken Wand, 37 mm von der Vorderkante, 32 mm auseinander
  expect(plate.every((b) => b.face === 'bottom' && b.v === 263)).toBe(true)
  expect(plate.map((b) => b.u).sort((x, y) => x - y)).toEqual([84, 116, 684, 716])
})

it('setzt normale Scharniere außen und in der Fuge', () => {
  for (const door of [{}, { width: 564, position: [300, 400, 141] as [number, number, number] }]) for (const mount of ['outside', 'between'] as const) {
    const c = cabinet(door), p = place(c, sideAt(c, 'left'), { kind: 'butt', mount }), label = JSON.stringify([door, mount])
    const a = analyseHinge(p, p.hinges[0])
    expect(a.warnings, label).toEqual([])
    expect(a.bores.filter((b) => b.part.id === 'door'), label).toHaveLength(2)
    const bores = boresOf(p)
    expect(bores.get('door')!.length + bores.get('left')!.length, label).toBe(8)
  }
})

it('warnt, wenn etwas nicht passt', () => {
  const side = sideAt(cabinet({}), 'left')
  const thin = place({ ...cabinet({}), materials: cabinet({}).materials.map((m) => ({ ...m, thickness: 12 })) }, side)
  expect(analyseHinge(thin, thin.hinges[0]).warnings.join()).toMatch(/zu dünn|keine Korpusseite/)
  const shelf = place(cabinet({}), side)
  shelf.parts.push(newWood({ name: 'Fach', materialId: M, length: 564, width: 300, position: [300, 100, 0] }))
  expect(shelf.hinges.map((h) => analyseHinge(shelf, h).warnings.length).sort()).toEqual([0, 1])
})

it('folgt der Tür und zählt in der Stückliste', () => {
  const p = place(cabinet({}), sideAt(cabinet({}), 'left'))
  const longer = reflowRows(reanchor(p, { ...p, parts: p.parts.map((x) => (x.id === 'door' ? { ...x, length: 700 } as WoodPart : x)) }))
  expect(longer.hinges.map((h) => h.position[0]).sort((a, b) => a - b)).toEqual([-250, 250])
  expect(hardware(p)).toMatchObject({ hinges: [['Topfscharnier 35 mm, Vollaufschlag', 2]], screws: [['3,5×16 Senkkopf', 8]] })
  expect(removePart(p, 'door').hinges).toEqual([])
  expect([800, 1200, 1800, 2200].map(hingeCount)).toEqual([2, 3, 4, 5])
})

it('nimmt die Kante, neben der getippt wurde', () => {
  const p = cabinet({}), door = p.parts.find((x) => x.id === 'door') as WoodPart
  expect(hingeSideAt(p, door, new Vector3(0, 9, 250))).toBe('front')
  expect(hingeSideAt(p, door, new Vector3(0, 9, -250))).toBe('back')
})
