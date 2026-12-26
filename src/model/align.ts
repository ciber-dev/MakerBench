import type { Box3 } from 'three'
import { worldBox } from './geometry'
import type { Part, Project, Vec3 } from './types'

/** Lage zum Bezugsteil entlang einer Achse; „before“/„after“ setzt das Teil außen an. */
export type AlignMode = 'before' | 'start' | 'center' | 'end' | 'after'
export type AxisIndex = 0 | 1 | 2
const KEYS = ['x', 'y', 'z'] as const

/** Verschiebung, die `own` an `ref` ausrichtet. `gap` rückt bei bündig nach innen, beim Anlegen nach außen. */
export function alignDelta(own: Box3, ref: Box3, axis: AxisIndex, mode: AlignMode, gap = 0): number {
  const k = KEYS[axis]
  switch (mode) {
    case 'before': return ref.min[k] - gap - own.max[k]
    case 'start': return ref.min[k] + gap - own.min[k]
    case 'center': return (ref.min[k] + ref.max[k] - own.min[k] - own.max[k]) / 2
    case 'end': return ref.max[k] - gap - own.max[k]
    case 'after': return ref.max[k] + gap - own.min[k]
  }
}

export function alignedPosition(project: Pick<Project, 'materials'>, part: Part, ref: Part, axis: AxisIndex, mode: AlignMode, gap = 0): Vec3 {
  const delta = alignDelta(worldBox(part, project.materials), worldBox(ref, project.materials), axis, mode, gap)
  return part.position.map((v, i) => (i === axis ? Math.round((v + delta) * 100) / 100 + 0 : v)) as Vec3
}

/** Gleichnamige Teile unterscheidbar machen: „Bein (2)“ */
export function uniqueNames(parts: Part[]): Map<string, string> {
  const total = new Map<string, number>(), seen = new Map<string, number>()
  for (const p of parts) total.set(p.name, (total.get(p.name) ?? 0) + 1)
  return new Map(parts.map((p) => {
    const n = (seen.get(p.name) ?? 0) + 1
    seen.set(p.name, n)
    return [p.id, total.get(p.name)! > 1 ? `${p.name} (${n})` : p.name]
  }))
}
