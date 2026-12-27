import { Vector3 } from 'three'
import { dimsOf, faceAt, faceFrame, lineConvex, matrixOf, woodConvex } from './geometry'
import { uid, type Dowel, type Hinge, type Hole, type Project, type Row, type Screw, type Vec3, type WoodPart } from './types'

/** Die Randabstände dürfen höchstens diesen Anteil der Strecke belegen, sonst bleibt nichts zum Verteilen. */
const MAX_GAPS = 0.8
export const MAX_ROW = 200
/** Übliches Raster für Bodenträger (System 32) */
export const SHELF_PITCH = 32

export type Axis = Row['axis']
/** Von Kante zu Kante, in lokalen Koordinaten des Teils */
export type Span = [from: number, to: number]
type Model = Pick<Project, 'parts' | 'materials'>
interface Item { id: string; row?: Row }

/** Strecke durch den Punkt entlang der Achse; Gehrungen sind eingerechnet. */
function spanAt(project: Model, part: WoodPart, point: Vector3, inward: Vector3, axis: Axis): Span | null {
  // Entlang einer Achse kann nur verteilt werden, wenn Schraube oder Bohrung quer dazu steht
  if (Math.abs(inward.getComponent(axis)) > 0.01) return null
  const o = point.clone().addScaledVector(inward, 0.01)
  const hit = lineConvex(o, new Vector3().setComponent(axis, 1), woodConvex(part, dimsOf(part, project.materials)))
  return hit && [o.getComponent(axis) + hit[0], o.getComponent(axis) + hit[1]]
}

export function screwSpan(project: Model, screw: Pick<Screw, 'partId' | 'position' | 'direction'>, axis: Axis): Span | null {
  const part = project.parts.find((p) => p.id === screw.partId)
  return part?.type === 'wood' ? spanAt(project, part, new Vector3(...screw.position), new Vector3(...screw.direction), axis) : null
}

export function holeSpan(project: Model, part: WoodPart, hole: Hole, axis: Axis): Span | null {
  const f = faceFrame(hole.face, dimsOf(part, project.materials))
  return spanAt(project, part, f.point(hole.u, hole.v), f.inward, axis)
}

/** Für Dübel zählt nur die Strecke, auf der beide Teile aneinanderliegen. */
export function dowelSpan(project: Model, dowel: Dowel, axis: Axis): Span | null {
  const part = project.parts.find((p) => p.id === dowel.partId)
  if (part?.type !== 'wood') return null
  const m = matrixOf(part), p = new Vector3(...dowel.position), n = new Vector3(...dowel.direction).normalize()
  const own = spanAt(project, part, p, n.clone().negate(), axis)
  if (!own) return null
  const outside = p.clone().addScaledVector(n, 1)
  const along = new Vector3().setComponent(axis, 1), at = outside.getComponent(axis)
  const spans = project.parts.flatMap((o): Span[] => {
    if (o.type !== 'wood' || o.id === part.id) return []
    const inv = matrixOf(o).invert()
    const hit = lineConvex(outside.clone().applyMatrix4(m).applyMatrix4(inv), along.clone().transformDirection(m).transformDirection(inv),
      woodConvex(o, dimsOf(o, project.materials)))
    if (!hit) return []
    const s: Span = [Math.max(own[0], at + hit[0]), Math.min(own[1], at + hit[1])]
    return s[0] <= at + 0.1 && s[1] >= at - 0.1 ? [s] : []
  })
  return spans.sort((a, b) => length(b) - length(a))[0] ?? null
}

/** Welches Maß der Bohrung (u oder v) läuft entlang der Achse? */
export const holeKey = (project: Model, part: WoodPart, hole: Hole, axis: Axis): 'u' | 'v' =>
  faceFrame(hole.face, dimsOf(part, project.materials)).u.getComponent(axis) > 0.5 ? 'u' : 'v'

const length = (s: Span) => s[1] - s[0]
const reach = (row: Row) => (row.count - 1) * (row.pitch ?? 0)

export function rowSpacing(span: Span, row: Row): number {
  if (row.pitch) return row.pitch
  const gaps = Math.min(row.startGap + row.endGap, MAX_GAPS * length(span))
  return (length(span) - gaps) / (row.count - 1)
}

function place(span: Span, row: Row): number {
  const f = row.pitch ? 1 : Math.min(1, (MAX_GAPS * length(span)) / (row.startGap + row.endGap || 1))
  return Math.round((span[0] + row.startGap * f + rowSpacing(span, row) * row.index) * 10) / 10
}

/** Größter Randabstand, bei dem die Reihe noch auf das Teil passt */
export const maxGap = (span: Span, row: Row, side: 'startGap' | 'endGap') =>
  Math.max(0, row.pitch ? length(span) - reach(row) : MAX_GAPS * length(span) - (side === 'startGap' ? row.endGap : row.startGap))

/** Wie viele Plätze passen mit diesem Abstand? Gleichmäßig: höchstens so weit auseinander; Raster: exakt. */
export function countFor(span: Span, row: Row, spacing: number): number {
  const free = row.pitch ? length(span) - row.startGap : rowSpacing(span, row) * (row.count - 1)
  const n = row.pitch ? Math.floor(free / spacing + 1e-6) : Math.ceil(free / spacing - 1e-6)
  return Math.min(MAX_ROW, Math.max(2, n + 1))
}

/** Auf festes Raster umstellen und die Strecke damit füllen. */
export function toPitch(span: Span, row: Row, pitch: number): Partial<Row> {
  const count = Math.floor((length(span) - row.startGap - row.endGap) / pitch + 1e-6) + 1
  return { pitch, count: Math.min(MAX_ROW, Math.max(2, count)) }
}

/** Beide Randabstände angleichen, ohne Anzahl und Abstand zu ändern; null, wenn sie schon gleich sind. */
export function centered(span: Span, row: Row): Pick<Row, 'startGap' | 'endGap'> | null {
  const sum = row.pitch ? length(span) - reach(row) : row.startGap + row.endGap
  if (sum < 0) return null
  const startGap = Math.round(sum * 5) / 10
  if (Math.abs(startGap - row.startGap) < 0.06) return null
  return { startGap, endGap: row.pitch ? row.endGap : Math.round((sum - startGap) * 10) / 10 }
}

/** Im Raster kann eine Reihe über das Ende hinausragen, wenn das Teil nachträglich kürzer wird. */
export const overhangs = (span: Span, row: Row) => !!row.pitch && row.startGap + reach(row) > length(span) + 0.05

/**
 * Ändert ein Teil seine Maße oder Schnitte, bleiben Schrauben, Dübel und Scharniere auf ihrer Fläche sitzen,
 * statt in der Luft oder im Holz zu hängen.
 */
export function reanchor(prev: Project, next: Project): Project {
  const moved = new Map<string, (s: Screw | Dowel | Hinge) => Pick<Screw, 'position' | 'direction'>>()
  for (const part of next.parts) {
    const old = prev.parts.find((p) => p.id === part.id)
    if (part.type !== 'wood' || old?.type !== 'wood') continue
    const before = dimsOf(old, prev.materials), after = dimsOf(part, next.materials)
    if (JSON.stringify([before, old.start, old.end]) === JSON.stringify([after, part.start, part.end])) continue
    const planes = woodConvex(part, after).planes
    moved.set(part.id, (s) => {
      const p = new Vector3(...s.position), { index } = faceAt(old, before, p), { n, d } = planes[index]
      // Entlang der Hauptachse der Fläche zurück auf die neue Ebene schieben
      const main = index >= 4 ? 0 : index < 2 ? 1 : 2
      p.setComponent(main, p.getComponent(main) + (d - n.dot(p)) / n.getComponent(main))
      const sign = Math.sign(n.dot(new Vector3(...s.direction))) || 1
      return { position: p.toArray() as Vec3, direction: n.toArray().map((v) => v * sign + 0) as Vec3 }
    })
  }
  if (!moved.size) return next
  const fix = <T extends Screw | Dowel | Hinge>(items: T[]) => items.map((s) => {
    const move = moved.get(s.partId)
    return move ? { ...s, ...move(s) } : s
  })
  return { ...next, screws: fix(next.screws), dowels: fix(next.dowels), hinges: fix(next.hinges) }
}

/** Setzt alle Reihen auf ihre Sollposition; ohne Änderung kommt dasselbe Objekt zurück. */
export function reflowRows(project: Project): Project {
  let changed = false
  const shift = <T extends Screw | Dowel | Hinge>(s: T, span: Span | null | undefined): T => {
    if (!s.row || !span) return s
    const { axis } = s.row, at = place(span, s.row)
    if (at === s.position[axis]) return s
    changed = true
    return { ...s, position: s.position.map((v, i) => (i === axis ? at : v)) as Vec3 }
  }
  const screws = project.screws.map((s) => shift(s, s.row && screwSpan(project, s, s.row.axis)))
  const dowels = project.dowels.map((s) => shift(s, s.row && dowelSpan(project, s, s.row.axis)))
  const hinges = project.hinges.map((s) => shift(s, s.row && screwSpan(project, s, s.row.axis)))
  const parts = project.parts.map((part) => {
    if (part.type !== 'wood' || !part.holes.some((h) => h.row)) return part
    let moved = false
    const holes = part.holes.map((h) => {
      const span = h.row && holeSpan(project, part, h, h.row.axis)
      if (!h.row || !span) return h
      const { axis } = h.row, key = holeKey(project, part, h, axis)
      const origin = faceFrame(h.face, dimsOf(part, project.materials)).origin.getComponent(axis)
      const at = Math.round((place(span, h.row) - origin) * 10) / 10
      if (at === h[key]) return h
      moved = true
      return { ...h, [key]: at }
    })
    if (!moved) return part
    changed = true
    return { ...part, holes }
  })
  return changed ? { ...project, screws, dowels, hinges, parts } : project
}

/** Änderung auf alle Listen anwenden, in denen Reihen vorkommen: Schrauben und Bohrungen je Teil. */
function mapLists(project: Project, fn: <T extends Item>(items: T[]) => T[]): Project {
  return {
    ...project,
    screws: fn(project.screws),
    dowels: fn(project.dowels),
    hinges: fn(project.hinges),
    parts: project.parts.map((p) => {
      if (p.type !== 'wood') return p
      const holes = fn(p.holes)
      return holes === p.holes ? p : { ...p, holes }
    }),
  }
}

/** Neue Reihe um das Element `id`: 50 mm Rand, höchstens 200 mm Abstand. */
export function createRow(project: Project, id: string, span: Span, axis: Axis): Project {
  const gap = Math.round(Math.min(50, length(span) / 4))
  const count = Math.min(MAX_ROW, Math.max(2, Math.ceil((length(span) - 2 * gap) / 200) + 1))
  const row: Row = { id: uid(), axis, index: 0, count, startGap: gap, endGap: gap }
  return editRow(mapLists(project, (items) => (
    items.some((x) => x.id === id) ? items.map((x) => (x.id === id ? { ...x, row } : x)) : items
  )), row.id, { count })
}

/**
 * Reihe ändern. Mit neuer Anzahl wird sie neu aufgebaut: vorhandene Elemente behalten ihre
 * Kennung, einzeln gelöschte Plätze werden wieder besetzt.
 */
export function editRow(project: Project, rowId: string, patch: Partial<Pick<Row, 'count' | 'startGap' | 'endGap' | 'pitch'>>): Project {
  return reflowRows(mapLists(project, <T extends Item>(items: T[]) => {
    const members = items.filter((x) => x.row?.id === rowId)
    if (!members.length) return items
    if (patch.count === undefined) return items.map((x) => (x.row?.id === rowId ? { ...x, row: { ...x.row, ...patch } } : x))
    const next = Array.from({ length: patch.count }, (_, index): T => {
      const old = members.find((x) => x.row!.index === index)
      return { ...(old ?? members[0]), id: old?.id ?? uid(), row: { ...members[0].row!, ...patch, index } }
    })
    // An derselben Stelle einsetzen, damit sich die Nummern der Bohrungen nicht verschieben
    const at = items.indexOf(members[0])
    return [...items.slice(0, at), ...next, ...items.slice(at).filter((x) => x.row?.id !== rowId)]
  }))
}

export interface HoleGroup { nr: number; title: string; hole: Hole; members: Hole[] }

/** Einzelne Löcher und Reihen eines Teils, fortlaufend nummeriert – überall in der App gleich. */
export function holeGroups(part: WoodPart): HoleGroup[] {
  const groups: HoleGroup[] = []
  for (const hole of part.holes) {
    const known = hole.row && groups.find((g) => g.hole.row?.id === hole.row!.id)
    if (known) { known.members.push(hole); continue }
    const nr = groups.length + 1
    groups.push({ nr, title: hole.label || `${hole.row ? 'Lochreihe' : 'Bohrung'} ${nr}`, hole, members: [hole] })
  }
  return groups
}

/** Loch an eine neue Stelle seiner Fläche schieben; eine Reihe wandert als Ganzes mit. */
export function moveHole(project: Project, partId: string, holeId: string, u: number, v: number): Project {
  const part = project.parts.find((p) => p.id === partId)
  const hole = part?.type === 'wood' ? part.holes.find((h) => h.id === holeId) : undefined
  if (part?.type !== 'wood' || !hole) return project
  const f = faceFrame(hole.face, dimsOf(part, project.materials))
  // Das ganze Loch soll auf der Fläche bleiben, nicht nur seine Mitte
  const rim = Math.max(hole.d, hole.countersink) / 2
  const clamp = (n: number, max: number) => (max <= 2 * rim ? max / 2 : Math.min(max - rim, Math.max(rim, n)))
  const to = { u: clamp(u, f.uMax), v: clamp(v, f.vMax) }
  const save = (holes: Hole[]) => reflowRows({ ...project, parts: project.parts.map((p) => (p === part ? { ...part, holes } : p)) })
  const { row } = hole, span = row && holeSpan(project, part, hole, row.axis)
  if (!row || !span) return save(part.holes.map((h) => (h === hole ? { ...h, ...to } : h)))
  const along = holeKey(project, part, hole, row.axis), cross = along === 'u' ? 'v' : 'u'
  const wish = (along === 'u' ? u : v) - hole[along]
  const room = row.pitch ? maxGap(span, row, 'startGap') - row.startGap : row.endGap
  const delta = Math.max(Math.min(0, rim - row.startGap), Math.min(Math.max(0, room - rim), wish))
  const r = (n: number) => Math.round(n * 10) / 10
  const gaps = { startGap: r(row.startGap + delta), ...(!row.pitch && { endGap: r(row.endGap - delta) }) }
  return save(part.holes.map((h) => (h.row?.id === row.id ? { ...h, [cross]: to[cross], row: { ...h.row, ...gaps } } : h)))
}

/** Elemente bleiben, lassen sich danach aber einzeln verschieben. */
export const splitRow = (project: Project, rowId: string) => mapLists(project, (items) =>
  (items.some((x) => x.row?.id === rowId) ? items.map((x) => (x.row?.id === rowId ? { ...x, row: undefined } : x)) : items))

export const removeRow = (project: Project, rowId: string) => mapLists(project, (items) =>
  (items.some((x) => x.row?.id === rowId) ? items.filter((x) => x.row?.id !== rowId) : items))
