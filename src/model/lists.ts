import { optimize, type Result } from '../optimizer/engine'
import { bracketById } from './catalog'
import { dimsOf, type Dims } from './geometry'
import { analyseScrew, screwLabel } from './screws'
import type { EndCut, Material, Project, WoodPart } from './types'

export interface Position { pos: number; parts: WoodPart[]; material: Material; dims: Dims }

/**
 * Ein Teil ohne Bohrungen lässt sich um jede Achse wenden. Dabei tauschen Enden und Vorzeichen,
 * das Werkstück bleibt dasselbe – alle vier Lagen ergeben deshalb denselben Schlüssel.
 */
function cutKey({ start, end, holes }: WoodPart) {
  const flip = (c: EndCut, m: number, b: number) => [c.miter * m + 0, c.bevel * b + 0]
  if (holes.length) return JSON.stringify([flip(start, 1, 1), flip(end, 1, 1)])
  return [
    [flip(start, 1, 1), flip(end, 1, 1)], [flip(start, -1, -1), flip(end, -1, -1)],
    [flip(end, -1, 1), flip(start, -1, 1)], [flip(end, 1, -1), flip(start, 1, -1)],
  ].map((v) => JSON.stringify(v)).sort()[0]
}

/** Gleiche Teile zu einer Position zusammenfassen – dieselbe Nummer in Stückliste und Schnittplan. */
export function positions(project: Project): Position[] {
  const map = new Map<string, Position>()
  for (const part of project.parts) {
    if (part.type !== 'wood') continue
    const material = project.materials.find((m) => m.id === part.materialId)
    if (!material) continue
    const dims = dimsOf(part, project.materials)
    const holes = part.holes.map(({ id: _, ...h }) => JSON.stringify(h)).sort()
    const key = JSON.stringify([part.materialId, dims, cutKey(part), holes])
    const found = map.get(key)
    if (found) found.parts.push(part)
    else map.set(key, { pos: map.size + 1, parts: [part], material, dims })
  }
  return [...map.values()]
}

export interface MaterialPlan { material: Material; result: Result }

export function cutPlan(project: Project): MaterialPlan[] {
  const all = positions(project)
  return project.materials.flatMap((material) => {
    const own = all.filter((p) => p.material.id === material.id)
    if (!own.length) return []
    const flat = material.kind === 'sheet'
    const result = optimize(
      own.flatMap((p) => p.parts.map((part) => ({ id: part.id, l: p.dims.l, w: p.dims.w }))),
      material.stocks.filter((s) => s.length > 0 && (s.width > 0 || !flat))
        .map((s) => ({ id: s.id, l: s.length, w: flat ? s.width : material.width, price: s.price, qty: s.qty })),
      { mode: flat ? '2d' : '1d', kerf: project.kerf, objective: project.objective, rotate: !material.grain },
    )
    return [{ material, result }]
  })
}

export function hardware(project: Project) {
  const count = (names: string[]) => {
    const m = new Map<string, number>()
    names.forEach((n) => m.set(n, (m.get(n) ?? 0) + 1))
    return [...m].sort(([a], [b]) => a.localeCompare(b, 'de', { numeric: true }))
  }
  return {
    brackets: count(project.parts.flatMap((p) => (p.type === 'bracket' ? [bracketById(p.bracketId).name] : []))),
    screws: count(project.screws.map((s) => screwLabel(analyseScrew(project, s).effective))),
  }
}
