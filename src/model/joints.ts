import { Matrix4, Vector3 } from 'three'
import { convexesOf, dimsOf, faceAt, faceFrame, lineConvex, matrixOf, woodConvex, worldBox, type Convex } from './geometry'
import { analyseHinge } from './hinges'
import { materialOf } from './screws'
import type { Dowel, Face, Material, Project, Vec3, WoodPart } from './types'

type Model = Pick<Project, 'parts' | 'materials' | 'dowels' | 'glue'>
const woods = (p: Pick<Model, 'parts'>) => p.parts.filter((x): x is WoodPart => x.type === 'wood')
const inside = (c: Convex, p: Vector3) => c.planes.every(({ n, d }) => n.dot(p) <= d + 1e-6)
/** So viel Luft darf zwischen zwei Teilen sein, damit sie noch als anliegend gelten */
const GAP = 0.5

/** Handelsübliche Holzdübel */
export const DOWEL_SIZES: [d: number, lengths: number[]][] = [[6, [25, 30]], [8, [25, 30, 35, 40]], [10, [40, 50, 60]]]
/** Jedes Dübelloch wird etwas tiefer gebohrt, damit überschüssiger Leim Platz hat */
const GLUE_ROOM = 1
/** So viel Holz soll hinter dem Loch stehen bleiben */
const WALL = 4

// ---------- Dübel ----------

/** Von einer Außenfläche durch das Teil schauen: Wo liegt dahinter ein anderes Holzteil an? */
export function jointBehind(project: Model, part: WoodPart, point: Vector3, inward: Vector3): { position: Vec3; direction: Vec3 } | null {
  const dims = dimsOf(part, project.materials), body = woodConvex(part, dims)
  const hit = lineConvex(point.clone().addScaledVector(inward, 0.01), inward, body)
  if (!hit) return null
  const exit = point.clone().addScaledVector(inward, hit[1] + 0.01)
  const { normal } = faceAt(part, dims, exit)
  const probe = exit.clone().addScaledVector(normal, GAP + 0.1).applyMatrix4(matrixOf(part))
  const touches = woods(project).some((o) => o.id !== part.id
    && inside(woodConvex(o, dimsOf(o, project.materials)), probe.clone().applyMatrix4(matrixOf(o).invert())))
  return touches ? { position: exit.toArray() as Vec3, direction: normal.toArray().map((v) => v + 0) as Vec3 } : null
}

export interface DowelAnalysis {
  d: number
  length: number
  recommended: { d: number; length: number } | null
  /** Bohrtiefe in dem Teil, zu dem der Dübel gehört, und im Gegenstück */
  depthA: number
  depthB: number
  base: { part: WoodPart; point: Vector3; dir: Vector3 } | null
  warnings: string[]
}

/** Abstand zur nächsten Kante quer zur Bohrung */
const edge = (c: Convex, p: Vector3, dir: Vector3) =>
  Math.min(...c.planes.filter(({ n }) => Math.abs(n.dot(dir)) < 0.5).map(({ n, d }) => d - n.dot(p)))

/** Länge auf beide Teile aufteilen: möglichst hälftig, sonst so tief wie das dünnere Teil erlaubt. */
function share(length: number, roomA: number, roomB: number): [number, number] {
  const a = Math.min(roomA, Math.max(length / 2, length - roomB))
  return [a, length - a]
}

export function recommendDowel(roomA: number, roomB: number, edgeDistance: number) {
  const wanted = edgeDistance < 8 ? 6 : edgeDistance < 14 ? 8 : 10
  for (const [d, lengths] of DOWEL_SIZES.filter(([d]) => d <= wanted).reverse()) {
    const length = lengths.filter((l) => {
      const [a, b] = share(l, roomA, roomB)
      return l <= roomA + roomB && Math.min(a, b) >= 1.2 * d
    }).sort((x, y) => Math.abs(x - 5 * d) - Math.abs(y - 5 * d))[0]
    if (length) return { d, length }
  }
  return null
}

export function analyseDowel(project: Model, dowel: Dowel): DowelAnalysis {
  const none = (text: string): DowelAnalysis => ({
    d: dowel.d, length: dowel.length, recommended: null, depthA: 0, depthB: 0, base: null, warnings: [text],
  })
  const owner = woods(project).find((p) => p.id === dowel.partId)
  if (!owner) return none('Das Teil zu diesem Dübel fehlt.')
  const m = matrixOf(owner), p = new Vector3(...dowel.position), n = new Vector3(...dowel.direction).normalize()
  const body = woodConvex(owner, dimsOf(owner, project.materials))
  const back = lineConvex(p.clone().addScaledVector(n, -0.01), n.clone().negate(), body)
  if (!back) return none('Der Dübel liegt außerhalb des Teils.')

  let found: { part: WoodPart; body: Convex; point: Vector3; dir: Vector3; room: number } | null = null
  for (const part of woods(project)) {
    if (part.id === owner.id) continue
    const inv = matrixOf(part).invert()
    const o = p.clone().applyMatrix4(m).applyMatrix4(inv), dir = n.clone().transformDirection(m).transformDirection(inv)
    const c = woodConvex(part, dimsOf(part, project.materials)), hit = lineConvex(o, dir, c)
    if (!hit || Math.abs(hit[0]) > GAP + 0.1 || (found && found.room > hit[1])) continue
    found = { part, body: c, point: o.clone().addScaledVector(dir, hit[0]), dir, room: hit[1] }
  }
  if (!found) return none('An dieser Stelle liegt kein zweites Teil bündig an.')

  const roomA = back[1] - WALL - GLUE_ROOM, roomB = found.room - WALL - GLUE_ROOM
  const edges = Math.min(edge(body, p.clone().addScaledVector(n, -5), n), edge(found.body, found.point.clone().addScaledVector(found.dir, 5), found.dir))
  const recommended = recommendDowel(roomA, roomB, edges)
  const { d, length } = dowel.auto && recommended ? recommended : dowel
  const warnings: string[] = []
  if (!recommended) warnings.push('Kein gängiger Dübel passt: Das Material ist hier zu dünn oder die Kante zu nah.')
  // Auch bei zu langen Dübeln nie rechnerisch durch das Teil bohren
  let [a, b] = share(length, Math.max(0, roomA), Math.max(0, roomB))
  if (length > roomA + roomB + 0.01) {
    warnings.push(`Der Dübel ist zu lang: Hier passen höchstens ${Math.max(0, Math.floor(roomA + roomB))} mm.`)
    a = Math.max(0, roomA); b = Math.max(0, roomB)
  }
  if (edges - d / 2 < 3) warnings.push(`Nur ${Math.max(0, Math.round(edges - d / 2))} mm Holz neben dem Loch – es kann ausreißen.`)
  return {
    d, length, recommended, warnings, base: { part: found.part, point: found.point, dir: found.dir },
    depthA: a > 0 ? a + GLUE_ROOM : 0, depthB: b > 0 ? b + GLUE_ROOM : 0,
  }
}

/** Dübel- oder Scharnierloch in einem Teil. Auf schrägen Schnittflächen steht es rechtwinklig zur Fläche. */
export interface Bore { face: Face; point: Vec3; dir: Vec3; u: number; v: number; d: number; depth: number; slanted: boolean; rowKey?: string; /** Fehlt bei Dübeln */ purpose?: string }

export function boresOf(project: Model & Pick<Project, 'hinges'>): Map<string, Bore[]> {
  const map = new Map<string, Bore[]>()
  const r = (n: number) => Math.round(n * 10) / 10 + 0
  const add = (part: WoodPart, point: Vector3, dir: Vector3, d: number, depth: number, rowId?: string, purpose?: string) => {
    if (depth <= 0) return
    const dims = dimsOf(part, project.materials), { face, normal } = faceAt(part, dims, point)
    const f = faceFrame(face, dims), rel = point.clone().sub(f.origin)
    const slanted = Math.abs(normal.dot(f.inward)) < 0.999
    // Auf der Schräge wird entlang der Schnittfläche gemessen, so wie man sie anzeichnet
    const along = (axis: Vector3) => rel.dot(axis) * (slanted ? Math.hypot(1, normal.dot(axis) / normal.dot(f.inward)) : 1)
    const list = map.get(part.id) ?? []
    list.push({
      face, point: point.toArray().map(r) as Vec3, dir: dir.toArray().map((v) => Math.round(v * 1e6) / 1e6 + 0) as Vec3,
      u: r(along(f.u)), v: r(along(f.v)), d, depth: r(depth), slanted, rowKey: rowId, purpose,
    })
    map.set(part.id, list)
  }
  for (const w of project.dowels) {
    const a = analyseDowel(project, w), owner = woods(project).find((p) => p.id === w.partId)
    if (!a.base || !owner) continue
    add(owner, new Vector3(...w.position), new Vector3(...w.direction).negate(), a.d, a.depthA, w.row?.id)
    add(a.base.part, a.base.point, a.base.dir, a.d, a.depthB, w.row?.id)
  }
  for (const h of project.hinges) {
    for (const b of analyseHinge(project, h).bores) {
      add(b.part, b.point, b.dir, b.d, b.depth, h.row && `${h.row.id}:${b.role}`, b.role === 'Topf' ? 'Scharniertopf' : 'Scharnierschraube vorbohren')
    }
  }
  return map
}

// ---------- Leimflächen ----------

export interface Contact {
  key: string
  a: WoodPart
  b: WoodPart
  /** Umrisse der Berührflächen in Weltkoordinaten */
  polygons: Vector3[][]
  /** mm² */
  area: number
  endGrain: boolean
  crossGrain: boolean
}

export const pairKey = (a: string, b: string) => [a, b].sort().join('|')

function transformed(c: Convex, m: Matrix4) {
  return c.planes.map(({ n, d }) => {
    const wn = n.clone().transformDirection(m)
    return { n: wn, d: wn.dot(n.clone().multiplyScalar(d).applyMatrix4(m)) }
  })
}

function clip(poly: Vector3[], { n, d }: { n: Vector3; d: number }) {
  return poly.flatMap((p, i) => {
    const q = poly[(i + 1) % poly.length], dp = n.dot(p) - d, dq = n.dot(q) - d
    const out = dp <= 1e-6 ? [p] : []
    if ((dp < -1e-6 && dq > 1e-6) || (dp > 1e-6 && dq < -1e-6)) out.push(p.clone().lerp(q, dp / (dp - dq)))
    return out
  })
}

function polygonArea(poly: Vector3[]) {
  const sum = new Vector3()
  for (let i = 1; i < poly.length - 1; i++) sum.add(poly[i].clone().sub(poly[0]).cross(poly[i + 1].clone().sub(poly[0])))
  return sum.length() / 2
}

/** Alle Stellen, an denen sich Holzteile flächig berühren */
export function contacts(parts: Project['parts'], materials: Material[]): Contact[] {
  const list = woods({ parts }).map((part) => {
    const matrix = matrixOf(part)
    return {
      part, box: worldBox(part, materials, matrix).expandByScalar(GAP), planes: transformed(convexesOf(part, materials)[0], matrix),
      grain: new Vector3(1, 0, 0).transformDirection(matrix), solid: materialOf(part, materials)?.wood !== 'board',
    }
  })
  const out: Contact[] = []
  list.forEach((A, i) => list.slice(i + 1).forEach((B) => {
    if (!A.box.intersectsBox(B.box)) return
    const polygons: Vector3[][] = []
    let endGrain = false
    A.planes.forEach((pa, ia) => B.planes.forEach((pb, ib) => {
      if (pa.n.dot(pb.n) > -0.9995 || Math.abs(pa.d + pb.d) > GAP) return
      const u = new Vector3(Math.abs(pa.n.x) < 0.9 ? 1 : 0, Math.abs(pa.n.x) < 0.9 ? 0 : 1, 0).cross(pa.n).normalize()
      const v = pa.n.clone().cross(u), o = A.box.getCenter(new Vector3())
      o.addScaledVector(pa.n, pa.d - pa.n.dot(o))
      let poly = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([s, t]) => o.clone().addScaledVector(u, s * 1e5).addScaledVector(v, t * 1e5))
      A.planes.forEach((p, k) => { if (k !== ia) poly = clip(poly, p) })
      B.planes.forEach((p, k) => { if (k !== ib) poly = clip(poly, p) })
      if (poly.length < 3 || polygonArea(poly) < 25) return
      polygons.push(poly)
      // Flächen 4 und 5 sind die Stirnseiten
      if ((A.solid && ia >= 4) || (B.solid && ib >= 4)) endGrain = true
    }))
    if (!polygons.length) return
    const size = Math.max(...polygons.flatMap((p) => p.map((x) => x.distanceTo(p[0]))))
    out.push({
      key: pairKey(A.part.id, B.part.id), a: A.part, b: B.part, polygons, endGrain,
      area: polygons.reduce((n, p) => n + polygonArea(p), 0),
      crossGrain: !endGrain && A.solid && B.solid && Math.abs(A.grain.dot(B.grain)) < 0.7 && size > 150,
    })
  }))
  return out
}

export interface GlueJoint extends Contact { dowels: number; glued: boolean; hints: string[] }

/** Gedübelte Verbindungen werden geleimt, sofern nichts anderes eingestellt ist. */
export function glueJoints(project: Model): GlueJoint[] {
  const dowels = new Map<string, number>()
  for (const w of project.dowels) {
    const base = analyseDowel(project, w).base
    if (base) { const k = pairKey(w.partId, base.part.id); dowels.set(k, (dowels.get(k) ?? 0) + 1) }
  }
  return contacts(project.parts, project.materials).map((c) => {
    const n = dowels.get(c.key) ?? 0
    const glued = project.glue[c.key] ?? n > 0
    const hints: string[] = []
    if (glued && n) hints.push('Leim in die Dübellöcher und dünn auf die Fläche geben.')
    if (glued && c.endGrain && !n) hints.push('Hirnholz saugt den Leim auf und hält allein schlecht: Dübel, Schrauben oder Winkel ergänzen.')
    if (glued && c.crossGrain) hints.push('Die Fasern laufen quer zueinander. Massivholz arbeitet und kann reißen: nur in der Mitte leimen oder verschrauben.')
    if (!glued && n) hints.push('Dübel halten nur mit Leim.')
    return { ...c, dowels: n, glued, hints }
  })
}
