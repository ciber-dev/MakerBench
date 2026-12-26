import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import { demoProject, emptyProject, newWood } from './demo'
import { analyseDowel, boresOf, contacts, glueJoints, jointBehind, pairKey, recommendDowel } from './joints'
import { createRow, dowelSpan, reanchor, reflowRows } from './rows'
import type { Project, WoodPart } from './types'

/** Seitenwand (18 mm) mit stumpf anstoßendem Boden, der hinten 20 mm kürzer ist */
function shelf(): Project {
  const m = 'leimholz-18'
  const side = newWood({ id: 'side', name: 'Seite', materialId: m, length: 600, width: 300, position: [-9, 300, 0], rotation: [0, 0, 90] })
  const board = newWood({ id: 'board', name: 'Boden', materialId: m, length: 500, width: 280, position: [250, 200, 10] })
  return { ...emptyProject(), parts: [side, board] }
}
/** Von außen auf die Seitenwand getippt; ihre Außenfläche ist lokal +Y */
function withDowel(p = shelf()) {
  const joint = jointBehind(p, p.parts[0] as WoodPart, new Vector3(-100, 9, 20), new Vector3(0, -1, 0))!
  return { ...p, dowels: [{ id: 'd', partId: 'side', ...joint, d: 8, length: 40, auto: true }] }
}

it('findet die Fuge hinter dem angetippten Teil', () => {
  const p = shelf(), side = p.parts[0] as WoodPart
  expect(withDowel().dowels[0].position.map(Math.round)).toEqual([-100, -9, 20])
  expect(withDowel().dowels[0].direction).toEqual([0, -1, 0])
  expect(jointBehind(p, side, new Vector3(100, 9, 20), new Vector3(0, -1, 0))).toBeNull()
})

it('teilt den Dübel auf und bohrt nie durch', () => {
  const p = withDowel(), a = analyseDowel(p, p.dowels[0])
  expect(a.warnings).toEqual([])
  expect(a.base!.part.id).toBe('board')
  expect(a.depthA).toBeLessThanOrEqual(14)
  expect(a.depthA + a.depthB).toBeCloseTo(a.length + 2)
  const long = analyseDowel(p, { ...p.dowels[0], auto: false, d: 10, length: 60 })
  expect(long.depthA).toBeLessThanOrEqual(14)
  const bores = boresOf(p)
  expect(bores.get('side')![0]).toMatchObject({ face: 'bottom', d: a.d, slanted: false })
  // Der Boden wird mittig in seine 18-mm-Stirnseite gebohrt
  expect(bores.get('board')![0]).toMatchObject({ face: 'start', u: 150, v: 9 })
  expect(recommendDowel(2, 50, 9)).toBeNull()
  expect(recommendDowel(40, 40, 22)).toEqual({ d: 10, length: 50 })
})

it('verteilt Dübel nur dort, wo beide Teile anliegen', () => {
  const p = withDowel(), span = dowelSpan(p, p.dowels[0], 2)!
  expect(span.map(Math.round)).toEqual([-130, 150])
  const row = createRow(p, 'd', span, 2)
  expect([row.dowels[0], row.dowels.at(-1)!].map((d) => d.position[2])).toEqual([-80, 100])
  expect(row.dowels.every((d) => analyseDowel(row, d).warnings.length === 0)).toBe(true)
})

it('hält Schrauben und Dübel bei Maßänderungen auf ihrer Fläche', () => {
  const p = withDowel()
  const next = { ...p, materials: p.materials.map((m) => (m.id === 'leimholz-18' ? { ...m, thickness: 24 } : m)) }
  expect(reflowRows(reanchor(p, next)).dowels[0].position[1]).toBeCloseTo(-12)
  expect(reanchor(p, { ...p, name: 'x' }).dowels).toBe(p.dowels)
})

it('findet Berührflächen, Hirnholz und querlaufende Fasern', () => {
  const [c, ...rest] = contacts(shelf().parts, shelf().materials)
  expect(rest).toHaveLength(0)
  expect(c.area).toBeCloseTo(18 * 280)
  expect([c.endGrain, c.crossGrain]).toEqual([true, false])
  const m = 'leimholz-18'
  const crossed = contacts([
    newWood({ materialId: m, length: 600, width: 300 }), newWood({ materialId: m, length: 300, width: 200, position: [0, 18, 0], rotation: [0, 90, 0] }),
  ], shelf().materials)
  expect(crossed[0].area).toBeCloseTo(300 * 200)
  expect(crossed[0].crossGrain).toBe(true)
})

it('leimt gedübelte Fugen automatisch und beachtet die eigene Wahl', () => {
  const key = pairKey('side', 'board')
  const glued = (p: Project) => glueJoints(p)[0].glued
  expect(glued(shelf())).toBe(false)
  expect(glued({ ...shelf(), glue: { [key]: true } })).toBe(true)
  expect(glueJoints({ ...shelf(), glue: { [key]: true } })[0].hints[0]).toMatch(/Hirnholz/)
  expect(glued(withDowel())).toBe(true)
  expect(glued({ ...withDowel(), glue: { [key]: false } })).toBe(false)
})

it('Beispiel: vier verdübelte, geleimte Gehrungsecken', () => {
  const p = demoProject(), joints = glueJoints(p).filter((j) => j.glued)
  expect(p.dowels.flatMap((d) => analyseDowel(p, d).warnings)).toEqual([])
  expect(joints).toHaveLength(4)
  for (const j of joints) expect(j.area).toBeCloseTo(45 * 45 * Math.SQRT2, 0)
  const bore = boresOf(p).get(p.dowels[0].partId)![0]
  // Mitte der 63,6 mm langen Schnittfläche
  expect([bore.slanted, bore.u, bore.v]).toEqual([true, 31.8, 22.5])
})
