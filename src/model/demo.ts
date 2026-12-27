import { defaultMaterials } from './catalog'
import { uid, type BracketPart, type Dowel, type EndCut, type Project, type Screw, type Vec3, type WoodPart } from './types'

export const straight = (): EndCut => ({ miter: 0, bevel: 0 })

export const newWood = (p: Partial<WoodPart> & Pick<WoodPart, 'materialId' | 'length'>): WoodPart => ({
  id: uid(), type: 'wood', name: 'Teil', width: 0, position: [0, 0, 0], rotation: [0, 0, 0],
  start: straight(), end: straight(), holes: [], ...p,
})

export const emptyProject = (name = 'Neues Projekt'): Project => ({
  version: 1, id: uid(), name, parts: [], screws: [], dowels: [], hinges: [], glue: {}, materials: defaultMaterials(), kerf: 3, objective: 'cost',
})

/** Beistelltisch 800×500×450: Gehrungsrahmen, Beine, Winkel, Platte von oben verschraubt. */
export function demoProject(): Project {
  const project = emptyProject('Beistelltisch (Beispiel)')
  const m = 'rahmen-45-45'
  const cut = (miter: number) => ({ start: { miter, bevel: 0 }, end: { miter, bevel: 0 } })
  const y = 387 + 22.5
  const rails = [
    newWood({ name: 'Rahmen vorne', materialId: m, length: 740, position: [0, y, 197.5], ...cut(45) }),
    newWood({ name: 'Rahmen hinten', materialId: m, length: 740, position: [0, y, -197.5], ...cut(-45) }),
    newWood({ name: 'Rahmen rechts', materialId: m, length: 440, position: [347.5, y, 0], rotation: [0, 90, 0], ...cut(45) }),
    newWood({ name: 'Rahmen links', materialId: m, length: 440, position: [-347.5, y, 0], rotation: [0, 90, 0], ...cut(-45) }),
  ]
  const top = newWood({ name: 'Tischplatte', materialId: 'leimholz-18', length: 800, width: 500, position: [0, 441, 0] })
  const legs: WoodPart[] = [], angles: BracketPart[] = [], screws: Screw[] = []
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    legs.push(newWood({ name: 'Bein', materialId: m, length: 387, position: [sx * 347.5, 193.5, sz * 197.5], rotation: [0, 0, 90] }))
    const bracket: BracketPart = {
      id: uid(), type: 'bracket', name: 'Winkel', bracketId: 'winkel-50-35',
      position: [sx * 325, 387, sz * 197.5], rotation: sx < 0 ? [180, 0, 0] : [0, 0, 180],
    }
    angles.push(bracket)
    const add = (position: Vec3, direction: Vec3) =>
      screws.push({ id: uid(), partId: bracket.id, position, direction, d: 4, length: 30, head: 'pan', auto: true })
    add([39, 2.5, 0], [0, -1, 0])
    add([2.5, 39, 0], [-1, 0, 0])
  }
  for (const [x, z] of [[-250, 197.5], [0, 197.5], [250, 197.5], [-250, -197.5], [0, -197.5], [250, -197.5]]) {
    screws.push({ id: uid(), partId: top.id, position: [x, 9, z], direction: [0, -1, 0], d: 4, length: 50, head: 'senk', auto: true })
  }
  // Gehrungsecken verdübelt: jeweils von der langen Leiste in die kurze
  const s = Math.SQRT1_2
  const dowels = [{ rail: rails[0], z: -s }, { rail: rails[1], z: s }].flatMap(({ rail, z }) => [-1, 1].map((x): Dowel => ({
    id: uid(), partId: rail.id, position: [x * 347.5, 0, 0], direction: [x * s, 0, z], d: 8, length: 40, auto: true,
  })))
  return { ...project, dowels, parts: [...legs, ...rails, top, ...angles], screws }
}
