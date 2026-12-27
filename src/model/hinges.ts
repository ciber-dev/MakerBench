import { Matrix4, Vector3 } from 'three'
import { dimsOf, lineConvex, matrixOf, woodConvex } from './geometry'
import { createRow, editRow, screwSpan, type Axis } from './rows'
import { uid, type Face, type Hinge, type Project, type Row, type ScrewSpec, type Vec3, type WoodPart } from './types'

type Model = Pick<Project, 'parts' | 'materials'>
export type HingeSide = Extract<Face, 'front' | 'back' | 'start' | 'end'>
export const HINGE_SIDES: HingeSide[] = ['front', 'back', 'start', 'end']

/** Scharniere mit zwei Lappen: Länge × Breite eines Lappens, übliche Maße */
export const BUTT_SIZES = [
  { l: 40, w: 15, t: 1 }, { l: 50, w: 17.5, t: 1 }, { l: 60, w: 20, t: 1.2 }, { l: 80, w: 25, t: 1.5 }, { l: 100, w: 30, t: 2 },
]
/** Töpfe; `across` und `back`: Lage der beiden Schrauben neben dem Topf */
export const CUP_SIZES = [{ d: 26, depth: 11.5, across: 19, back: 6 }, { d: 35, depth: 13, across: 22.5, back: 9.5 }]
/** Montageplatte: Lochlinie 37 mm hinter der Tür, zwei Löcher im 32er-Raster */
const PLATE = { back: 37, half: 16 }
/** Bereich, in dem übliche Topfscharniere montiert werden: Holz zwischen Türkante und Topf */
export const CUP_GAP: [number, number] = [3, 7]
/** So viel Luft darf zwischen Tür und Korpus sein */
const MAX_AIR = 5

/**
 * Lage im System des Scharniers: X entlang der Türkante, Y aus der Türkante heraus, Z von der Tür zum Korpus.
 * Der Ursprung liegt auf der Türkante an der Innenseite.
 */
export type HingeShape = { box: Vec3; at: Vec3 } | { r: number; h: number; axis: 'x' | 'z'; at: Vec3 }
interface HingeBore { part: WoodPart; point: Vector3; dir: Vector3; d: number; depth: number; role: string }

export interface HingeAnalysis {
  body: WoodPart | null
  /** Kurzname für Liste und Menü */
  title: string
  mount: 'full' | 'half' | 'inset'
  /** Wie weit die Tür die Korpusseite überdeckt; negativ: Fuge bei einliegender Tür */
  overlay: number
  cupGap: number
  screw: ScrewSpec
  screws: number
  bores: HingeBore[]
  shapes: HingeShape[]
  /** Vom System des Scharniers in das der Tür */
  matrix: Matrix4
  notes: string[]
  warnings: string[]
}

const de = (n: number) => n.toLocaleString('de', { maximumFractionDigits: 1 })
const clamp = (n: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, n))
const axisOf = (h: Pick<Hinge, 'direction'>): Axis => (Math.abs(h.direction[0]) > 0.5 ? 2 : 0)
export const hingeAxis = axisOf

/** Faustregel nach Türhöhe */
export const hingeCount = (length: number) => (length <= 1000 ? 2 : length <= 1500 ? 3 : length <= 2000 ? 4 : 5)

interface Found { body: WoodPart; inset: boolean; n: Vector3; air: number; /** Korpusseite in Y: außen und innen */ outer: number; inner: number; /** Vorderkante und Rückseite in Z */ front: number; back: number }

/** Korpusseite suchen, an der die Tür mit dieser Kante anschlägt */
function findBody(project: Model, door: WoodPart, hinge: Pick<Hinge, 'position' | 'direction'>): Found | null {
  const t = dimsOf(door, project.materials).t, s = new Vector3(...hinge.direction).negate(), m = matrixOf(door)
  if (Math.max(...s.toArray().map(Math.abs)) < 0.999) return null
  let best: Found | null = null
  for (const body of project.parts) {
    if (body.type !== 'wood' || body.id === door.id) continue
    const to = matrixOf(body).invert().multiply(m), convex = woodConvex(body, dimsOf(body, project.materials))
    const square = (v: Vector3) => Math.max(...v.clone().transformDirection(to).toArray().map(Math.abs)) > 0.999
    if (!square(s) || !square(new Vector3(0, 1, 0))) continue
    const ray = (o: Vector3, d: Vector3) => lineConvex(o.clone().applyMatrix4(to), d.clone().transformDirection(to), convex)
    for (const sign of [-1, 1]) {
      const n = new Vector3(0, sign, 0), edge = new Vector3(...hinge.position).setComponent(1, (sign * t) / 2)
      const at = (y: number, z: number) => edge.clone().addScaledVector(s, y).addScaledVector(n, z)
      const keep = (f: Found) => { if (!best || f.inner - f.outer > best.inner - best.outer) best = f }
      // Aufschlagend: Die Seite steht hinter der Tür
      for (const y of [-1, -4, -9, -16, -25]) {
        const deep = ray(at(y, 0), n)
        if (!deep || deep[0] < -0.5 || deep[0] > MAX_AIR || deep[1] - deep[0] < 20) continue
        const cross = ray(at(0, deep[0] + 10), s)
        // Böden und Deckel laufen hinter der Tür weiter und tragen dieses Scharnier nicht
        if (cross && cross[0] > -130) keep({ body, inset: false, n, air: Math.max(0, deep[0]), outer: cross[1], inner: cross[0], front: deep[0], back: deep[1] })
        break
      }
      // Einliegend: Die Seite steht neben der Türkante
      const side = ray(at(0, -t / 2), s)
      if (side && side[0] >= -0.5 && side[0] <= MAX_AIR) {
        const deep = ray(at(side[0] + 1, 0), n)
        if (deep && deep[1] >= 20 && side[1] - side[0] <= 130) keep({ body, inset: true, n, air: Math.max(0, side[0]), outer: side[1], inner: side[0], front: deep[0], back: deep[1] })
      }
    }
  }
  return best
}

const pick = (room: number): number => [20, 16, 12].find((l) => l <= room - 2) ?? 12

export function analyseHinge(project: Model, hinge: Hinge): HingeAnalysis {
  const door = project.parts.find((p): p is WoodPart => p.id === hinge.partId && p.type === 'wood')
  const cup = hinge.kind === 'cup'
  const out: HingeAnalysis = {
    body: null, title: cup ? 'Topfscharnier' : 'Scharnier', mount: 'full', overlay: 0, cupGap: 0, screw: { d: 3.5, length: 16, head: 'senk' }, screws: 0,
    bores: [], shapes: [], matrix: new Matrix4(), notes: [], warnings: [],
  }
  const found = door && findBody(project, door, hinge)
  if (!door || !found) {
    out.warnings.push('An dieser Kante liegt keine Korpusseite an. Die Tür muss davor oder bündig daneben sitzen, mit höchstens 5 mm Luft.')
    return out
  }
  const { body, inset, n, outer, inner, front } = found
  const { t } = dimsOf(door, project.materials), s = new Vector3(...hinge.direction).negate(), x = s.clone().cross(n)
  const origin = new Vector3(...hinge.position).setComponent(1, (n.y * t) / 2)
  out.body = body
  out.matrix = new Matrix4().makeBasis(x, s, n).setPosition(origin)
  out.overlay = Math.round(-inner * 10) / 10 + 0
  out.mount = inset ? 'inset' : out.overlay < 12.5 ? 'half' : 'full'
  const toBody = matrixOf(body).invert().multiply(matrixOf(door)).multiply(out.matrix)
  const bore = (part: 'door' | 'body', at: Vec3, dir: Vec3, d: number, depth: number, role: string) => {
    const m = part === 'door' ? out.matrix : toBody
    out.bores.push({ part: part === 'door' ? door : body, point: new Vector3(...at).applyMatrix4(m), dir: new Vector3(...dir).transformDirection(m), d, depth, role })
  }
  const thick = outer - inner
  const axis = axisOf(hinge), span = screwSpan(project, hinge, axis)
  const toEnd = span ? Math.min(hinge.position[axis] - span[0], span[1] - hinge.position[axis]) : 0
  let half: number

  if (cup) {
    const size = CUP_SIZES.find((c) => c.d === (hinge.auto ? (t < 15 ? 26 : 35) : hinge.size)) ?? CUP_SIZES[1]
    // Gerader Arm: Aufschlag = Topfabstand + 13, halb gekröpft 9,5 mm weniger
    const ideal = out.mount === 'inset' ? 4 : out.overlay - (out.mount === 'half' ? 3.5 : 13)
    out.cupGap = hinge.cupGap ?? Math.round(clamp(ideal, CUP_GAP) * 2) / 2
    const cy = -(out.cupGap + size.d / 2), length = pick(Math.min(t, thick))
    half = size.across + 5
    out.title = `Topfscharnier ${size.d} mm, ${{ full: 'Vollaufschlag', half: 'Halbaufschlag', inset: 'einliegend' }[out.mount]}`
    out.screw = { d: 3.5, length, head: 'senk' }
    out.screws = 4
    bore('door', [0, cy, 0], [0, 0, -1], size.d, size.depth, 'Topf')
    for (const k of [-1, 1]) {
      bore('door', [k * size.across, cy - size.back, 0], [0, 0, -1], 2.5, length - 4, `Topfschraube${k}`)
      bore('body', [k * PLATE.half, inner, (inset ? 0 : front) + PLATE.back], [0, 1, 0], 2.5, length - 4, `Montageplatte${k}`)
    }
    const plate = (inset ? 0 : front) + PLATE.back, arm = inner - 8, joint = Math.max(cy, arm)
    out.shapes.push(
      { r: size.d / 2, h: size.depth, axis: 'z', at: [0, cy, -size.depth / 2] },
      { box: [2 * size.across + 10, 14, 1.5], at: [0, cy - size.back, 0.75] },
      { box: [16, 3, 48], at: [0, inner - 1.5, plate] },
      { box: [2 * PLATE.half + 14, 2.5, 14], at: [0, inner - 1.25, plate] },
      { box: [12, 10, plate + 18], at: [0, arm, (plate + 18) / 2] },
      { box: [12, Math.abs(cy - arm) + 10, 8], at: [0, joint - Math.abs(cy - arm) / 2, 5] },
    )
    out.notes.push(
      `${door.name}: Topf Ø ${size.d} mm, ${de(size.depth)} mm tief bohren, Mitte ${de(-cy)} mm von der Türkante (Topfabstand ${de(out.cupGap)} mm).`,
      `${body.name}: Montageplatte ${de(PLATE.back)} mm ${inset ? 'hinter der Tür' : 'von der Vorderkante'} anschrauben.`,
      'Maße für übliche Scharniere. Vor dem Bohren mit dem Datenblatt vergleichen.',
    )
    if (t - size.depth < 2) out.warnings.push(`Die Tür ist mit ${de(t)} mm zu dünn für den ${de(size.depth)} mm tiefen Topf.`)
    if (Math.abs(ideal - out.cupGap) > 2) out.warnings.push(`${de(out.overlay)} mm Aufschlag passen nicht zu diesem Topfabstand. Übliche Scharniere überdecken etwa 5–22 mm der Seite.`)
    if (found.back < plate + 8) out.warnings.push(`${body.name} ist nicht tief genug für die Montageplatte.`)
    const probe = [-20, 0, 20].map((k) => new Vector3(k, inner - 8, plate).applyMatrix4(out.matrix).applyMatrix4(matrixOf(door)))
    const block = project.parts.find((p) => p.type === 'wood' && p.id !== door.id && p.id !== body.id && probe.some((w) => {
      const l = w.clone().applyMatrix4(matrixOf(p).invert())
      return woodConvex(p, dimsOf(p, project.materials)).planes.every((e) => e.n.dot(l) < e.d - 0.1)
    }))
    if (block) out.warnings.push(`„${block.name}“ ist der Montageplatte im Weg. Das Scharnier verschieben.`)
  } else {
    const outside = hinge.mount === 'outside'
    // Platz für den Lappen: an der Schmalseite zählt die Dicke
    const room = outside === inset ? thick : t
    const target = span ? (span[1] - span[0] < 400 ? 50 : span[1] - span[0] < 900 ? 60 : span[1] - span[0] < 1500 ? 80 : 100) : 60
    const size = hinge.auto
      ? BUTT_SIZES.findLast((b) => b.w <= room && b.l <= target) ?? BUTT_SIZES[0]
      : BUTT_SIZES.find((b) => b.l === hinge.size) ?? BUTT_SIZES[0]
    const { l, w } = size, r = size.t + 1.5
    half = l / 2
    out.title = `Scharnier ${l}×${de(2 * w)} mm`
    // Je Lappen: Beginn am Drehpunkt, Verlauf auf dem Holz, aus dem Holz heraus (jeweils Y, Z)
    type Pair = [number, number]
    const leaves: { part: 'door' | 'body'; base: Pair; run: Pair; up: Pair }[] = inset
      ? outside
        ? [{ part: 'door', base: [0, -t], run: [-1, 0], up: [0, -1] }, { part: 'body', base: [inner, front], run: [1, 0], up: [0, -1] }]
        : [{ part: 'door', base: [0, -t], run: [0, 1], up: [1, 0] }, { part: 'body', base: [inner, -t], run: [0, 1], up: [-1, 0] }]
      : outside
        ? [{ part: 'door', base: [0, 0], run: [0, -1], up: [1, 0] }, { part: 'body', base: [outer, front], run: [0, 1], up: [1, 0] }]
        : [{ part: 'door', base: [0, 0], run: [-1, 0], up: [0, 1] }, { part: 'body', base: [outer, front], run: [-1, 0], up: [0, -1] }]
    const depthOf = (f: (typeof leaves)[number]) => (f.part === 'door' ? (f.up[1] ? t : 40) : f.up[1] ? 40 : thick)
    const length = pick(Math.min(...leaves.map(depthOf)))
    const along = l >= 80 ? [-0.36, 0, 0.36] : [-0.3, 0.3]
    out.screw = { d: 3, length, head: 'senk' }
    out.screws = 2 * along.length
    for (const { part, base, run, up } of leaves) {
      const sink = outside ? size.t / 2 : -size.t / 2
      out.shapes.push({
        box: [l, run[0] ? w : size.t, run[1] ? w : size.t],
        at: [0, base[0] + (run[0] * w) / 2 + up[0] * sink, base[1] + (run[1] * w) / 2 + up[1] * sink],
      })
      for (const k of along) bore(part, [k * l, base[0] + run[0] * w * 0.6, base[1] + run[1] * w * 0.6], [0, -up[0], -up[1]], 2, length - 3, `${part === 'door' ? 'Lappen Tür' : 'Lappen Korpus'}${k}`)
    }
    out.shapes.push({ r, h: l, axis: 'x', at: inset ? [0, inner / 2, -t - r] : [0, Math.max(0, outer) + r, front / 2] })
    out.notes.push(outside
      ? 'Die Lappen werden außen aufgeschraubt, die Rolle sitzt über der Fuge.'
      : `Die Lappen sitzen in der Fuge: je ${de(size.t)} mm tief einlassen oder ${de(2 * size.t)} mm Luft lassen.`)
    if (w > room + 0.01) out.warnings.push(`Der Lappen ist ${de(w)} mm breit, auf dem Holz sind nur ${de(room)} mm Platz.`)
    if (Math.abs(inset ? front + t : outer) > 1) out.warnings.push('Tür und Korpus liegen außen nicht bündig. Dieses Scharnier braucht eine bündige Außenseite.')
  }
  out.notes.push(`Mit ${out.screws} Schrauben ${de(out.screw.d)}×${out.screw.length} befestigen.`)
  if (toEnd < half) out.warnings.push('Das Scharnier ragt über das Ende der Tür hinaus.')
  return out
}

/** Mitte der Türkante, an der die Scharniere sitzen */
function anchor(project: Model, door: WoodPart, side: HingeSide): Pick<Hinge, 'position' | 'direction'> {
  const { l, w } = dimsOf(door, project.materials)
  return {
    front: { position: [0, 0, w / 2] as Vec3, direction: [0, 0, -1] as Vec3 }, back: { position: [0, 0, -w / 2] as Vec3, direction: [0, 0, 1] as Vec3 },
    start: { position: [-l / 2, 0, 0] as Vec3, direction: [1, 0, 0] as Vec3 }, end: { position: [l / 2, 0, 0] as Vec3, direction: [-1, 0, 0] as Vec3 },
  }[side]
}

/** Ganzer Satz Scharniere an einer Türkante, gleichmäßig verteilt; null, wenn dort kein Korpus anliegt. */
export function addHingeSet(
  project: Project, partId: string, side: HingeSide, style: Pick<Hinge, 'kind' | 'mount'>, row: Partial<Pick<Row, 'count' | 'startGap' | 'endGap'>> = {},
): { project: Project; id: string } | null {
  const door = project.parts.find((p) => p.id === partId)
  if (door?.type !== 'wood') return null
  const hinge: Hinge = { ...style, ...anchor(project, door, side), id: uid(), partId, size: style.kind === 'cup' ? 35 : 60, auto: true }
  const axis = axisOf(hinge), span = screwSpan(project, hinge, axis)
  if (!span) return null
  // In der Mitte kann zufällig ein Boden enden, daher auch an anderen Stellen nachsehen
  const length = span[1] - span[0], hits = [0.5, 0.2, 0.8].some((k) =>
    findBody(project, door, { ...hinge, position: hinge.position.map((v, i) => (i === axis ? span[0] + k * length : v)) as Vec3 }))
  if (!hits) return null
  const gap = Math.round(Math.min(100, length / 5))
  const next = createRow({ ...project, hinges: [...project.hinges, hinge] }, hinge.id, span, axis)
  const made = next.hinges.find((h) => h.id === hinge.id)!.row!
  return { id: hinge.id, project: editRow(next, made.id, { count: row.count ?? hingeCount(length), startGap: row.startGap ?? gap, endGap: row.endGap ?? gap }) }
}

/** Türkante, die dem angetippten Punkt am nächsten liegt und an der ein Korpus anliegt */
export function hingeSideAt(project: Project, door: WoodPart, p: Vector3): HingeSide | null {
  const { l, w } = dimsOf(door, project.materials)
  const distance: Record<HingeSide, number> = { front: w / 2 - p.z, back: w / 2 + p.z, start: l / 2 + p.x, end: l / 2 - p.x }
  return [...HINGE_SIDES].sort((a, b) => distance[a] - distance[b])
    .find((side) => addHingeSet(project, door.id, side, { kind: 'cup', mount: 'outside' })) ?? null
}
