import { Vector3 } from 'three'
import { woodConvex, type Dims } from './geometry'
import type { EdgeKey, Face, Route, WoodPart } from './types'

/** Erste Fläche: dort wird `size` gemessen, auf der zweiten bei Schrägen `depth`. Ecken wie in woodConvex. */
const EDGES: Record<EdgeKey, { faces: [Face, Face]; verts: [number, number]; name: string }> = {
  'top-front': { faces: ['top', 'front'], verts: [6, 7], name: 'Oben vorne' },
  'top-back': { faces: ['top', 'back'], verts: [2, 3], name: 'Oben hinten' },
  'top-start': { faces: ['top', 'start'], verts: [2, 6], name: 'Oben Anfang' },
  'top-end': { faces: ['top', 'end'], verts: [3, 7], name: 'Oben Ende' },
  'bottom-front': { faces: ['bottom', 'front'], verts: [4, 5], name: 'Unten vorne' },
  'bottom-back': { faces: ['bottom', 'back'], verts: [0, 1], name: 'Unten hinten' },
  'bottom-start': { faces: ['bottom', 'start'], verts: [0, 4], name: 'Unten Anfang' },
  'bottom-end': { faces: ['bottom', 'end'], verts: [1, 5], name: 'Unten Ende' },
  'front-start': { faces: ['front', 'start'], verts: [4, 6], name: 'Vorne Anfang' },
  'front-end': { faces: ['front', 'end'], verts: [5, 7], name: 'Vorne Ende' },
  'back-start': { faces: ['back', 'start'], verts: [0, 2], name: 'Hinten Anfang' },
  'back-end': { faces: ['back', 'end'], verts: [1, 3], name: 'Hinten Ende' },
}
export const EDGE_KEYS = Object.keys(EDGES) as EdgeKey[]
export const edgeName = (k: EdgeKey) => EDGES[k].name
/** Reihenfolge der Ebenen in woodConvex */
const PLANES: Face[] = ['top', 'bottom', 'front', 'back', 'end', 'start']
const OPPOSITE: Record<Face, Face> = { top: 'bottom', bottom: 'top', front: 'back', back: 'front', start: 'end', end: 'start' }

export const EDGE_GROUPS: { name: string; edges: EdgeKey[] }[] = [
  { name: 'Alle Kanten', edges: EDGE_KEYS },
  { name: 'Oben rundum', edges: EDGE_KEYS.filter((k) => k.startsWith('top')) },
  { name: 'Unten rundum', edges: EDGE_KEYS.filter((k) => k.startsWith('bottom')) },
  { name: 'Alle Längskanten', edges: ['top-front', 'top-back', 'bottom-front', 'bottom-back'] },
]

const de = (n: number) => n.toLocaleString('de', { maximumFractionDigits: 1 })
export function routeText(r: Pick<Route, 'kind' | 'size' | 'depth'>) {
  if (r.kind === 'round') return `Abrunden, Radius ${de(r.size)} mm`
  if (r.kind === 'chamfer') return `Fase 45°, ${de(r.size)} mm`
  return `Schräge ${de(r.size)} × ${de(r.depth)} mm (${de(routeAngle(r))}°)`
}
/** Winkel der Schräge gegen die Fläche, auf der `size` gemessen wird */
export const routeAngle = (r: Pick<Route, 'size' | 'depth'>) => (Math.atan2(r.depth, r.size) * 180) / Math.PI

export function edgesText(edges: EdgeKey[]) {
  const left = new Set(edges), out: string[] = []
  for (const g of EDGE_GROUPS) if (g.edges.every((k) => left.has(k))) { out.push(g.name); g.edges.forEach((k) => left.delete(k)) }
  return [...out, ...EDGE_KEYS.filter((k) => left.has(k)).map(edgeName)].join(', ')
}

/** Kante, wenn das Teil gewendet wird; `sign` sind die Vorzeichen der Achsen X, Y, Z. */
export function turnEdge(key: EdgeKey, sign: number[]): EdgeKey {
  const axis = (f: Face) => (f === 'start' || f === 'end' ? 0 : f === 'top' || f === 'bottom' ? 1 : 2)
  return EDGES[key].faces.map((f) => (sign[axis(f)] < 0 ? OPPOSITE[f] : f)).join('-') as EdgeKey
}

function frame(part: WoodPart, dims: Dims) {
  const { planes, verts } = woodConvex(part, dims)
  return (key: EdgeKey) => {
    const { faces, verts: [i, j] } = EDGES[key]
    const [n1, n2] = faces.map((f) => planes[PLANES.indexOf(f)].n)
    const cos = n1.dot(n2), a = verts[i], b = verts[j]
    return {
      a, b, n1, n2, along: b.clone().sub(a).normalize(),
      // Auf jeder Fläche von der Kante weg ins Teil hinein
      in1: n2.clone().addScaledVector(n1, -cos).normalize().negate(),
      in2: n1.clone().addScaledVector(n2, -cos).normalize().negate(),
      /** Winkel zwischen den Flächennormalen, am geraden Teil 90° */
      turn: Math.acos(cos),
    }
  }
}

/** Segmentpunkte von zwei Kanten derselben Fläche: kleinster Abstand quer zur ersten */
const spanBetween = (o: Vector3, along: Vector3, ends: Vector3[]) =>
  Math.min(...ends.map((p) => p.clone().sub(o).cross(along).length()))

/** Alle Bedingungen „Fräsung + gegenüberliegende Fräsung ≤ Platz auf der Fläche“ */
function limits(part: WoodPart, dims: Dims) {
  const at = frame(part, dims)
  const owner = new Map((part.routes ?? []).flatMap((r) => r.edges.map((k) => [k, r] as const)))
  /** Wie weit ragt die Fräsung in die Fläche, als Vielfaches von size bzw. depth */
  const reach = (key: EdgeKey, face: Face, r: Route): { field: 'size' | 'depth'; k: number } =>
    r.kind === 'round' ? { field: 'size', k: Math.tan(at(key).turn / 2) }
      : { field: r.kind === 'bevel' && EDGES[key].faces[1] === face ? 'depth' : 'size', k: 1 }
  return [...owner].flatMap(([key, route]) => EDGES[key].faces.map((face, i) => {
    const other = OPPOSITE[EDGES[key].faces[1 - i]]
    const facing = EDGE_KEYS.find((k) => EDGES[k].faces.includes(face) && EDGES[k].faces.includes(other))!
    const e = at(key), f = at(facing), rival = owner.get(facing)
    return {
      span: spanBetween(e.a, e.along, [f.a, f.b]),
      uses: [{ route, ...reach(key, face, route) }, ...(rival ? [{ route: rival, ...reach(facing, face, rival) }] : [])],
    }
  }))
}

/** Passen alle Fräsungen auf das Teil, ohne sich zu überschneiden? */
export const routesFit = (part: WoodPart, dims: Dims) =>
  limits(part, dims).every(({ span, uses }) => uses.reduce((n, u) => n + u.k * u.route[u.field], 0) <= span + 0.01)

/** Größtes mögliches Maß einer Fräsung, wenn alles andere bleibt */
export function maxRoute(part: WoodPart, dims: Dims, route: Route, field: 'size' | 'depth') {
  let max = 200
  for (const { span, uses } of limits(part, dims)) {
    const own = uses.filter((u) => u.route.id === route.id && u.field === field)
    if (!own.length) continue
    const rest = uses.filter((u) => !own.includes(u)).reduce((n, u) => n + u.k * u.route[u.field], 0)
    max = Math.min(max, (span - rest) / own.reduce((n, u) => n + u.k, 0))
  }
  return Math.max(0, Math.floor(max * 10 + 1e-6) / 10)
}

/** Fräsung einsetzen oder ersetzen. Jede Kante gehört zu höchstens einer Fräsung. */
export function withRoute(part: WoodPart, route: Route): WoodPart {
  const old = part.routes ?? []
  const others = old.map((r) => (r.id === route.id ? route : { ...r, edges: r.edges.filter((k) => !route.edges.includes(k)) }))
    .filter((r) => r.id === route.id || r.edges.length)
  return { ...part, routes: old.some((r) => r.id === route.id) ? others : [...others, route] }
}

/** Kante, die einem lokalen Punkt am nächsten liegt */
export function nearestEdge(part: WoodPart, dims: Dims, p: Vector3) {
  const at = frame(part, dims)
  return EDGE_KEYS.map((key) => {
    const { a, b, along } = at(key)
    const t = Math.min(a.distanceTo(b), Math.max(0, p.clone().sub(a).dot(along)))
    return { key, distance: a.clone().addScaledVector(along, t).distanceTo(p) }
  }).reduce((x, y) => (y.distance < x.distance ? y : x))
}

export const edgeLine = (part: WoodPart, dims: Dims, key: EdgeKey): [Vector3, Vector3] => {
  const { a, b } = frame(part, dims)(key)
  return [a, b]
}

// ---------- Körper ----------

/** Ebene des fertigen Körpers; `axis` gibt es bei Rundungen, damit sie glatt schattiert werden. */
interface Cut { n: Vector3; d: number; group: string; axis?: { o: Vector3; dir: Vector3 } }

function cuts(part: WoodPart, dims: Dims): Cut[] {
  const at = frame(part, dims)
  const out: Cut[] = woodConvex(part, dims).planes.map((p, i) => ({ ...p, group: PLANES[i] }))
  for (const r of part.routes ?? []) for (const key of r.edges) {
    const { a, n1, n2, in1, in2, along, turn } = at(key)
    if (!(r.size > 0) || (r.kind === 'bevel' && !(r.depth > 0))) continue
    if (r.kind !== 'round') {
      const p1 = a.clone().addScaledVector(in1, r.size), p2 = a.clone().addScaledVector(in2, r.kind === 'bevel' ? r.depth : r.size)
      const n = p2.sub(p1).cross(along).normalize()
      if (n.dot(n1) < 0) n.negate()
      out.push({ n, d: n.dot(p1), group: key })
      continue
    }
    const o = a.clone().addScaledVector(in1, r.size * Math.tan(turn / 2)).addScaledVector(n1, -r.size)
    const radial = (s: number) => n1.clone().multiplyScalar(Math.sin((1 - s) * turn)).addScaledVector(n2, Math.sin(s * turn)).normalize()
    const steps = r.size > 25 ? 16 : 8
    for (let i = 0; i < steps; i++) {
      const n = radial((i + 0.5) / steps)
      out.push({ n, d: n.dot(o.clone().addScaledVector(radial(i / steps), r.size)), group: key, axis: { o, dir: along } })
    }
  }
  return out
}

function clip(poly: Vector3[], { n, d }: Cut): Vector3[] {
  const E = 1e-6
  return poly.flatMap((p, i) => {
    const q = poly[(i + 1) % poly.length], dp = n.dot(p) - d, dq = n.dot(q) - d
    const out = dp <= E ? [p] : []
    if ((dp < -E && dq > E) || (dp > E && dq < -E)) out.push(p.clone().lerp(q, dp / (dp - dq)))
    return out
  })
}

/** Fertiger Körper mit Schnitten und gefrästen Kanten als Dreiecke, dazu die sichtbaren Kantenlinien */
export function woodSolid(part: WoodPart, dims: Dims) {
  const all = cuts(part, dims), size = 4 * (dims.l + dims.w + dims.t)
  const position: number[] = [], normal: number[] = []
  /** Jede Strecke des Körpers mit den beiden Ebenen, die dort zusammentreffen */
  const sides = new Map<string, { ends: [Vector3, Vector3]; cuts: Cut[] }>()
  // Gleiche Ecken benachbarter Flächen müssen exakt zusammenfallen, sonst wird der Körper undicht
  const snap = (p: Vector3) => new Vector3(...p.toArray().map((v) => Math.round(v * 1e4) / 1e4 + 0))
  for (const c of all) {
    const u = new Vector3(Math.abs(c.n.x) < 0.9 ? 1 : 0, Math.abs(c.n.x) < 0.9 ? 0 : 1, 0).cross(c.n).normalize(), v = c.n.clone().cross(u)
    const o = c.n.clone().multiplyScalar(c.d)
    let poly = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([s, t]) => o.clone().addScaledVector(u, s * size).addScaledVector(v, t * size))
    for (const x of all) if (x !== c && poly.length) poly = clip(poly, x)
    poly = poly.map(snap)
    poly = poly.filter((p, i) => p.distanceTo(poly[(i + 1) % poly.length]) > 1e-3)
    if (poly.length < 3) continue
    const shade = (p: Vector3) => {
      if (!c.axis) return c.n
      const r = p.clone().sub(c.axis.o)
      return r.addScaledVector(c.axis.dir, -r.dot(c.axis.dir)).normalize()
    }
    for (let i = 1; i < poly.length - 1; i++) for (const p of [poly[0], poly[i], poly[i + 1]]) {
      position.push(...p.toArray()); normal.push(...shade(p).toArray())
    }
    poly.forEach((p, i) => {
      const q = poly[(i + 1) % poly.length], key = [p.toArray().join(), q.toArray().join()].sort().join('|')
      const side = sides.get(key)
      if (side) side.cuts.push(c)
      else sides.set(key, { ends: [p, q], cuts: [c] })
    })
  }
  // Innerhalb einer Rundung und zwischen zwei fließend ineinander übergehenden keine Linie
  const lines = [...sides.values()].filter(({ cuts: [a, b] }) => !b || (a.group !== b.group && !(a.axis && b.axis && a.n.dot(b.n) > 0.95)))
    .flatMap((x) => x.ends)
  return { position, normal, lines, contains: (p: Vector3) => all.every(({ n, d }) => n.dot(p) <= d + 1e-3) }
}
