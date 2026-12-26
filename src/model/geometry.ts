import { Box3, Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three'
import { bracketById } from './catalog'
import type { EndCut, Face, Material, Part, Vec3, WoodPart } from './types'

export interface Dims { l: number; w: number; t: number }
/** Halbraum n·x ≤ d mit normiertem n */
export interface Plane { n: Vector3; d: number }
export interface Convex { planes: Plane[]; verts: Vector3[] }

const tan = (deg: number) => Math.tan(MathUtils.degToRad(deg))

export const MAX_ANGLE = 60

export function dimsOf(part: WoodPart, materials: Material[]): Dims {
  const m = materials.find((x) => x.id === part.materialId)
  if (!m) return { l: part.length, w: part.width || 50, t: 20 }
  return { l: part.length, w: m.kind === 'beam' ? m.width : part.width, t: m.thickness }
}

/** Wie weit der Schnitt an der Stelle (y, z) hinter der Spitze liegt. */
export const cutOffset = (c: EndCut, { w, t }: Dims, y: number, z: number) =>
  Math.abs(tan(c.miter)) * (w / 2) - tan(c.miter) * z + Math.abs(tan(c.bevel)) * (t / 2) - tan(c.bevel) * y

/** Reichen beide Schnitte aneinander vorbei, bliebe kein gültiger Körper übrig. */
export function cutsFit(part: WoodPart, dims: Dims): boolean {
  return [-1, 1].every((sy) => [-1, 1].every((sz) => {
    const y = (sy * dims.t) / 2, z = (sz * dims.w) / 2
    return cutOffset(part.start, dims, y, z) + cutOffset(part.end, dims, y, z) < dims.l - 1
  }))
}

/** Sägeeinstellung: bei Doppelgehrung ist die Blattneigung kleiner als der Winkel an der Kante. */
export function sawSetting(c: EndCut) {
  const tilt = MathUtils.radToDeg(Math.atan(tan(Math.abs(c.bevel)) * Math.cos(MathUtils.degToRad(c.miter))))
  return { miter: Math.abs(c.miter), tilt: Math.round(tilt * 10) / 10 }
}

const plane = (x: number, y: number, z: number, d: number): Plane => {
  const n = new Vector3(x, y, z)
  const len = n.length()
  return { n: n.divideScalar(len), d: d / len }
}

const FACE_ORDER: Face[] = ['top', 'bottom', 'front', 'back', 'end', 'start']

export function woodConvex(part: WoodPart, dims: Dims): Convex {
  const { l, w, t } = dims
  const endPlane = (c: EndCut, s: 1 | -1) =>
    plane(s, -tan(c.bevel), -tan(c.miter), l / 2 - (Math.abs(tan(c.miter)) * w) / 2 - (Math.abs(tan(c.bevel)) * t) / 2)
  // Eckenreihenfolge: Bit 0 = x, Bit 1 = y, Bit 2 = z
  const verts = Array.from({ length: 8 }, (_, i) => {
    const y = (i & 2 ? t : -t) / 2, z = (i & 4 ? w : -w) / 2
    const x = i & 1 ? l / 2 - cutOffset(part.end, dims, y, z) : -l / 2 + cutOffset(part.start, dims, y, z)
    return new Vector3(x, y, z)
  })
  return {
    verts,
    planes: [
      plane(0, 1, 0, t / 2), plane(0, -1, 0, t / 2), plane(0, 0, 1, w / 2), plane(0, 0, -1, w / 2),
      endPlane(part.end, 1), endPlane(part.start, -1),
    ],
  }
}

function boxConvex(min: Vec3, max: Vec3): Convex {
  return {
    verts: Array.from({ length: 8 }, (_, i) =>
      new Vector3(i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2])),
    planes: [
      plane(0, 1, 0, max[1]), plane(0, -1, 0, -min[1]), plane(0, 0, 1, max[2]), plane(0, 0, -1, -min[2]),
      plane(1, 0, 0, max[0]), plane(-1, 0, 0, -min[0]),
    ],
  }
}

export function convexesOf(part: Part, materials: Material[]): Convex[] {
  if (part.type === 'wood') return [woodConvex(part, dimsOf(part, materials))]
  const b = bracketById(part.bracketId)
  const legs = [boxConvex([0, 0, -b.width / 2], [b.a, b.t, b.width / 2])]
  if (b.b) legs.push(boxConvex([0, 0, -b.width / 2], [b.t, b.b, b.width / 2]))
  return legs
}

export const quatOf = (r: Vec3) =>
  new Quaternion().setFromEuler(new Euler(...(r.map(MathUtils.degToRad) as Vec3)))

export const eulerDeg = (q: Quaternion): Vec3 => {
  const e = new Euler().setFromQuaternion(q)
  return [e.x, e.y, e.z].map((v) => Math.round(MathUtils.radToDeg(v) * 100) / 100 + 0) as Vec3
}

export const matrixOf = (p: { position: Vec3; rotation: Vec3 }) =>
  new Matrix4().compose(new Vector3(...p.position), quatOf(p.rotation), new Vector3(1, 1, 1))

export function worldBox(part: Part, materials: Material[], matrix = matrixOf(part)): Box3 {
  const box = new Box3()
  for (const c of convexesOf(part, materials)) for (const v of c.verts) box.expandByPoint(v.clone().applyMatrix4(matrix))
  return box
}

/** Schnitt Gerade–Körper in lokalen Koordinaten; Parameterbereich oder null. */
export function lineConvex(o: Vector3, dir: Vector3, c: Convex): [number, number] | null {
  let lo = -Infinity, hi = Infinity
  for (const { n, d } of c.planes) {
    const den = n.dot(dir), num = d - n.dot(o)
    if (Math.abs(den) < 1e-9) {
      if (num < -1e-6) return null
    } else if (den > 0) hi = Math.min(hi, num / den)
    else lo = Math.max(lo, num / den)
  }
  return hi - lo > 1e-6 ? [lo, hi] : null
}

/** Rahmen einer Fläche: u/v werden vom Teilanfang bzw. von der Kante gemessen. */
export function faceFrame(face: Face, { l, w, t }: Dims) {
  const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1)
  const make = (origin: Vec3, u: Vector3, v: Vector3, inward: Vector3, uMax: number, vMax: number, through: number) => ({
    uMax, vMax, through, inward, u, v, origin: new Vector3(...origin),
    point: (a: number, b: number) => new Vector3(...origin).addScaledVector(u, a).addScaledVector(v, b),
  })
  switch (face) {
    case 'top': return make([-l / 2, t / 2, -w / 2], X, Z, Y.clone().negate(), l, w, t)
    case 'bottom': return make([-l / 2, -t / 2, -w / 2], X, Z, Y, l, w, t)
    case 'front': return make([-l / 2, -t / 2, w / 2], X, Y, Z.clone().negate(), l, t, w)
    case 'back': return make([-l / 2, -t / 2, -w / 2], X, Y, Z, l, t, w)
    case 'start': return make([-l / 2, -t / 2, -w / 2], Z, Y, X, w, t, l)
    case 'end': return make([l / 2, -t / 2, -w / 2], Z, Y, X.clone().negate(), w, t, l)
  }
}

/** Welche Fläche wurde an diesem lokalen Punkt getroffen? */
export function faceAt(part: WoodPart, dims: Dims, p: Vector3) {
  const { planes } = woodConvex(part, dims)
  let best = 0
  planes.forEach((pl, i) => {
    if (Math.abs(pl.n.dot(p) - pl.d) < Math.abs(planes[best].n.dot(p) - planes[best].d)) best = i
  })
  return { index: best, face: FACE_ORDER[best], normal: planes[best].n.clone() }
}

/** Kleinste Verschiebung je Achse, mit der eine Seite bündig an einem anderen Teil oder am Boden liegt. */
export function snapDelta(box: Box3, others: Box3[], threshold = 8): Vec3 {
  const out: Vec3 = [0, 0, 0]
  ;(['x', 'y', 'z'] as const).forEach((ax, i) => {
    let best = threshold
    const near = others.filter((o) =>
      (['x', 'y', 'z'] as const).every((k) => k === ax || (o.min[k] <= box.max[k] + 60 && o.max[k] >= box.min[k] - 60)))
    const targets = near.flatMap((o) => [o.min[ax], o.max[ax]])
    if (ax === 'y') targets.push(0)
    for (const target of targets) for (const own of [box.min[ax], box.max[ax]]) {
      if (Math.abs(target - own) < Math.abs(best)) { best = target - own; out[i] = best }
    }
  })
  return out
}
