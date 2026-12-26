import { Box3 } from 'three'
import { expect, it } from 'vitest'
import { alignedPosition, uniqueNames, type AlignMode } from './align'
import { emptyProject, newWood } from './demo'
import { worldBox } from './geometry'

const project = emptyProject()
// Platte 800×500×18 mit Oberkante auf 450; Bein 45×45×400, stehend
const top = newWood({ name: 'Platte', materialId: 'leimholz-18', length: 800, width: 500, position: [100, 441, 50] })
const leg = newWood({ name: 'Bein', materialId: 'rahmen-45-45', length: 400, position: [3, 900, -7], rotation: [0, 0, 90] })
const box = (axis: 0 | 1 | 2, mode: AlignMode, gap = 0): Box3 =>
  worldBox({ ...leg, position: alignedPosition(project, leg, top, axis, mode, gap) }, project.materials)

it('richtet gedrehte Teile in allen fünf Lagen aus', () => {
  expect(box(0, 'before').max.x).toBeCloseTo(-300)
  expect(box(0, 'start').min.x).toBeCloseTo(-300)
  expect((box(0, 'center').min.x + box(0, 'center').max.x) / 2).toBeCloseTo(100)
  expect(box(0, 'end').max.x).toBeCloseTo(500)
  expect(box(0, 'after').min.x).toBeCloseTo(500)
  expect(box(1, 'before').max.y).toBeCloseTo(432)
  expect(box(2, 'end').max.z).toBeCloseTo(300)
})

it('ändert nur die gewählte Achse und beachtet den Abstand', () => {
  expect(alignedPosition(project, leg, top, 1, 'before').filter((_, i) => i !== 1)).toEqual([3, -7])
  expect(box(0, 'start', 30).min.x).toBeCloseTo(-270)
  expect(box(0, 'end', 30).max.x).toBeCloseTo(470)
  expect(box(1, 'after', 10).min.y).toBeCloseTo(460)
  expect(alignedPosition(project, leg, top, 0, 'center', 30)).toEqual(alignedPosition(project, leg, top, 0, 'center'))
})

it('macht gleiche Namen unterscheidbar', () => {
  expect([...uniqueNames([leg, top, { ...leg, id: 'z' }]).values()]).toEqual(['Bein (1)', 'Platte', 'Bein (2)'])
})
