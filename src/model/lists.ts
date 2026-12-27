import { optimize, type Result } from '../optimizer/engine'
import { bracketById } from './catalog'
import { dimsOf, faceFrame, type Dims } from './geometry'
import { turnEdge } from './edges'
import { analyseHinge } from './hinges'
import { analyseDowel, boresOf, type Bore } from './joints'
import { analyseScrew, screwLabel } from './screws'
import type { EndCut, Material, Project, WoodPart } from './types'

export interface Position { pos: number; parts: WoodPart[]; material: Material; dims: Dims }

/**
 * Dasselbe Werkstück kann gewendet verbaut sein. Alle vier Lagen (unverändert, um X, Y oder Z
 * gedreht) ergeben denselben Schlüssel; Schnitte, Bohrungen und Fräsungen drehen dabei mit.
 */
function shapeKey(part: WoodPart, dims: Dims, bores: Bore[]) {
  const r = (n: number) => Math.round(n * 10) / 10 + 0
  const drills = [
    ...part.holes.map((h) => {
      const f = faceFrame(h.face, dims)
      return { at: f.point(h.u, h.v).toArray(), dir: f.inward.toArray(), rest: [h.d, h.depth, h.countersink] }
    }),
    ...bores.map((b) => ({ at: b.point, dir: b.dir, rest: [b.d, b.depth, 0] })),
  ]
  const cut = (c: EndCut, m: number, b: number) => [c.miter * m + 0, c.bevel * b + 0]
  return [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]].map((sign) => {
    const [first, last] = sign[0] > 0 ? [part.start, part.end] : [part.end, part.start]
    const turn = (v: number[]) => v.map((n, i) => r(n * sign[i]))
    return JSON.stringify([
      cut(first, sign[2], sign[1]), cut(last, sign[2], sign[1]),
      (part.routes ?? []).flatMap((x) => x.edges.map((k) => `${turnEdge(k, sign)} ${x.kind} ${r(x.size)} ${x.kind === 'bevel' ? r(x.depth) : ''}`)).sort(),
      drills.map((d) => JSON.stringify([turn(d.at), turn(d.dir), d.rest])).sort(),
    ])
  }).sort()[0]
}

/** Gleiche Teile zu einer Position zusammenfassen – dieselbe Nummer in Stückliste und Schnittplan. */
export function positions(project: Project): Position[] {
  const map = new Map<string, Position>()
  const bores = boresOf(project)
  for (const part of project.parts) {
    if (part.type !== 'wood') continue
    const material = project.materials.find((m) => m.id === part.materialId)
    if (!material) continue
    const dims = dimsOf(part, project.materials)
    const key = JSON.stringify([part.materialId, dims, shapeKey(part, dims, bores.get(part.id) ?? [])])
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
  const hinges = project.hinges.map((h) => analyseHinge(project, h))
  const count = (names: string[]) => {
    const m = new Map<string, number>()
    names.forEach((n) => m.set(n, (m.get(n) ?? 0) + 1))
    return [...m].sort(([a], [b]) => a.localeCompare(b, 'de', { numeric: true }))
  }
  return {
    brackets: count(project.parts.flatMap((p) => (p.type === 'bracket' ? [bracketById(p.bracketId).name] : []))),
    hinges: count(hinges.map((h) => h.title)),
    dowels: count(project.dowels.map((w) => { const a = analyseDowel(project, w); return `Holzdübel ${a.d}×${a.length}` })),
    screws: count([
      ...project.screws.map((s) => screwLabel(analyseScrew(project, s).effective)),
      ...hinges.flatMap((h) => Array<string>(h.screws).fill(screwLabel(h.screw))),
    ]),
  }
}
