import { Vector3 } from 'three'
import { bracketById } from './catalog'
import { convexesOf, lineConvex, matrixOf } from './geometry'
import type { Material, Part, Project, Screw, ScrewSpec, WoodType } from './types'

/** Handelsübliche Holzschrauben: Durchmesser → Längen */
export const SCREW_SIZES: [d: number, lengths: number[]][] = [
  [3, [12, 16, 20, 25, 30, 35, 40]],
  [3.5, [12, 16, 20, 25, 30, 35, 40, 50]],
  [4, [16, 20, 25, 30, 35, 40, 45, 50, 60, 70]],
  [4.5, [20, 25, 30, 35, 40, 45, 50, 60, 70, 80]],
  [5, [25, 30, 35, 40, 50, 60, 70, 80, 90, 100, 120]],
  [6, [40, 50, 60, 70, 80, 90, 100, 120, 140, 160, 180, 200]],
  [8, [80, 100, 120, 140, 160, 180, 200, 220, 240, 260, 280, 300]],
]

export interface ScrewCase {
  /** Dicke des Teils, durch das geschraubt wird */
  through: number
  /** Verfügbare Tiefe im Teil, in dem die Schraube hält */
  base: number
  metal: boolean
  /** Lochdurchmesser im Beschlag */
  holeD?: number
  endGrain: boolean
  wood: WoodType
}

export interface Advice {
  spec: ScrewSpec | null
  pilot: number
  clearance: number
  notes: string[]
  warnings: string[]
}

/** Abstand der Schraubenspitze zur Rückseite */
const TIP_MARGIN = 3
const de = (n: number) => n.toLocaleString('de')
/** Mindesthalt als Vielfaches des Durchmessers; Beschläge werden auf Abscherung belastet, da genügt weniger. */
const minGrip = (c: ScrewCase, d: number) => (c.metal ? 3 : 4) * d
const half = (n: number) => Math.round(n * 2) / 2

export const pilotFor = (d: number, wood: WoodType) => half(d * (wood === 'soft' ? 0.6 : 0.7))
const idealGrip = (c: ScrewCase, d: number) =>
  c.metal
    ? (c.endGrain ? 12 : 8) * d
    : Math.min(Math.max(2 * c.through, (c.endGrain ? 10 : 6) * d), (c.endGrain ? 14 : 12) * d)

function targetDiameter(c: ScrewCase) {
  if (c.metal) return Math.max(...SCREW_SIZES.map(([d]) => d).filter((d) => d <= Math.max(3, c.holeD ?? 5)))
  const t = c.through
  return t <= 12 ? 3.5 : t <= 20 ? 4 : t <= 30 ? 4.5 : t <= 45 ? 5 : t <= 80 ? 6 : 8
}

/** Faustregeln für Möbel- und Hobbybau, kein statischer Nachweis. */
export function recommendScrew(c: ScrewCase): Advice {
  const max = c.through + c.base - TIP_MARGIN
  const wanted = targetDiameter(c)
  let spec: ScrewSpec | null = null
  let fallback: ScrewSpec | null = null
  // Im Beschlag soll die Schraube das Loch annähernd füllen, sonst sitzt er locker
  const smallest = c.metal ? Math.min(wanted, (c.holeD ?? 5) - 1) : 0
  for (const [d, lengths] of SCREW_SIZES.filter(([d]) => d <= wanted && d >= smallest).reverse()) {
    const ideal = c.through + idealGrip(c, d)
    const length = lengths.filter((l) => l <= max && l > c.through)
      .sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal))[0]
    if (!length) continue
    const candidate: ScrewSpec = { d, length, head: c.metal ? 'pan' : 'senk' }
    if (length - c.through >= minGrip(c, d)) { spec = candidate; break }
    if (!fallback || length > fallback.length) fallback = candidate
  }
  spec ??= fallback
  return assess(c, spec)
}

export function assess(c: ScrewCase, spec: ScrewSpec | null): Advice {
  const notes: string[] = [], warnings: string[] = []
  if (!spec) {
    return {
      spec, pilot: 0, clearance: 0, notes,
      warnings: ['Keine gängige Schraube passt: Das Material ist zu dünn. Besser leimen, dübeln oder durchschrauben.'],
    }
  }
  const grip = spec.length - c.through
  if (spec.length > c.through + c.base) warnings.push('Die Schraube kommt auf der Rückseite heraus.')
  else if (spec.length > c.through + c.base - TIP_MARGIN) warnings.push(`Weniger als ${TIP_MARGIN} mm bis zur Rückseite.`)
  if (grip <= 0) warnings.push('Die Schraube erreicht das zweite Teil nicht.')
  else if (grip < minGrip(c, spec.d)) warnings.push(`Nur ${Math.round(grip)} mm Halt im zweiten Teil – das ist wenig.`)
  else notes.push(`${Math.round(grip)} mm Halt im zweiten Teil.`)
  if (c.metal && c.holeD && spec.d > c.holeD) warnings.push(`Passt nicht durch das ${de(c.holeD)}-mm-Loch des Beschlags.`)
  if (c.endGrain) warnings.push('Hält in Hirnholz: deutlich weniger Auszugskraft. Zusätzlich leimen, dübeln oder Winkel setzen.')
  const pilot = pilotFor(spec.d, c.wood)
  notes.push(`Vorbohren mit ${de(pilot)} mm${c.wood === 'soft' && spec.d < 5 && !c.endGrain ? ' (empfohlen nahe an Kanten)' : ''}.`)
  if (!c.metal) notes.push(`Im oberen Teil mit ${de(spec.d + 0.5)} mm durchbohren, dann zieht die Schraube die Teile zusammen.`)
  return { spec, pilot, clearance: c.metal ? 0 : spec.d + 0.5, notes, warnings }
}

export interface Layer { part: Part; from: number; to: number; dirLocal: Vector3 }

/** Welche Teile liegen entlang der Schraubenachse? Abstände ab Schraubenkopf. */
export function layersAlong(project: Pick<Project, 'parts' | 'materials'>, screw: Screw): Layer[] {
  const owner = project.parts.find((p) => p.id === screw.partId)
  if (!owner) return []
  const m = matrixOf(owner)
  const o = new Vector3(...screw.position).applyMatrix4(m)
  const dir = new Vector3(...screw.direction).transformDirection(m)
  const layers: Layer[] = []
  for (const part of project.parts) {
    const inv = matrixOf(part).invert()
    const lo = o.clone().applyMatrix4(inv), ld = dir.clone().transformDirection(inv)
    for (const c of convexesOf(part, project.materials)) {
      const hit = lineConvex(lo, ld, c)
      if (hit && hit[1] > 0.01) layers.push({ part, from: Math.max(0, hit[0]), to: hit[1], dirLocal: ld })
    }
  }
  return layers.sort((a, b) => (a.part.id === screw.partId ? -1 : b.part.id === screw.partId ? 1 : a.from - b.from))
}

export interface ScrewAnalysis { advice: Advice; effective: ScrewSpec; basePart: Part | null }

export function analyseScrew(project: Pick<Project, 'parts' | 'materials'>, screw: Screw): ScrewAnalysis {
  const own: ScrewSpec = { d: screw.d, length: screw.length, head: screw.head }
  const layers = layersAlong(project, screw)
  const first = layers.find((l) => l.part.id === screw.partId)
  const base = first && layers.find((l) => l.part.type === 'wood' && l.part.id !== first.part.id && l.to > first.to + 0.5)
  if (!first || !base || base.from - first.to > 100) {
    return {
      effective: own, basePart: null,
      advice: { spec: null, pilot: 0, clearance: 0, notes: [], warnings: ['Hinter diesem Teil liegt nichts, worin die Schraube halten könnte.'] },
    }
  }
  const mat = materialOf(base.part, project.materials)
  const gap = Math.max(0, base.from - first.to)
  const c: ScrewCase = {
    through: Math.max(first.to, base.from),
    base: base.to - Math.max(first.to, base.from),
    metal: first.part.type === 'bracket',
    holeD: first.part.type === 'bracket' ? bracketById(first.part.bracketId).holeD : undefined,
    endGrain: mat?.wood !== 'board' && Math.abs(base.dirLocal.x) > 0.7,
    wood: mat?.wood ?? 'soft',
  }
  const best = recommendScrew(c)
  const effective = screw.auto && best.spec ? best.spec : own
  const advice = { ...assess(c, screw.auto ? best.spec : own), spec: best.spec }
  if (gap > 1) advice.warnings.unshift(`Zwischen den Teilen sind ${Math.round(gap)} mm Luft.`)
  if (base.from < first.to - 1) advice.warnings.unshift('Die beiden Teile überschneiden sich.')
  if (mat?.wood === 'board' && Math.max(Math.abs(base.dirLocal.x), Math.abs(base.dirLocal.z)) > 0.7) {
    advice.warnings.push('Schraube in die Plattenkante: unbedingt vorbohren, sonst spaltet das Material.')
  }
  if (effective.length > c.through) {
    const edge = edgeDistance(project, screw, base, c.through + Math.min(effective.length - c.through, c.base) / 2)
    if (edge < 3 * effective.d) advice.warnings.push(`Nur ${Math.round(edge)} mm bis zur Kante des zweiten Teils – Spaltgefahr.`)
  }
  return { advice, effective, basePart: base.part }
}

function edgeDistance(project: Pick<Project, 'parts' | 'materials'>, screw: Screw, base: Layer, depth: number) {
  const owner = project.parts.find((p) => p.id === screw.partId)!
  const p = new Vector3(...screw.position).addScaledVector(new Vector3(...screw.direction).normalize(), depth)
    .applyMatrix4(matrixOf(owner)).applyMatrix4(matrixOf(base.part).invert())
  const [convex] = convexesOf(base.part, project.materials)
  let min = Infinity
  for (const { n, d } of convex.planes) {
    if (Math.abs(n.dot(base.dirLocal)) < 0.5) min = Math.min(min, d - n.dot(p))
  }
  return Math.max(0, min)
}

export const materialOf = (part: Part, materials: Material[]) =>
  part.type === 'wood' ? materials.find((m) => m.id === part.materialId) : undefined

export const screwLabel = (s: ScrewSpec) =>
  `${s.d.toLocaleString('de')}×${s.length} ${s.head === 'senk' ? 'Senkkopf' : 'Pan-Head'}`
