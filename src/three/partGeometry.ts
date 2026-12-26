import { BoxGeometry, BufferGeometry, CylinderGeometry, Float32BufferAttribute, Quaternion, Vector3 } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { Brush, Evaluator, SUBTRACTION } from 'three-bvh-csg'
import { bracketById } from '../model/catalog'
import { dimsOf, faceFrame, woodConvex } from '../model/geometry'
import type { Bore } from '../model/joints'
import type { Material, Part } from '../model/types'

const evaluator = new Evaluator()
evaluator.attributes = ['position', 'normal']
evaluator.useGroups = false
const UP = new Vector3(0, 1, 0)

// Ecken: Bit 0 = x, Bit 1 = y, Bit 2 = z; gegen den Uhrzeigersinn von außen gesehen
const QUADS = [[2, 6, 7, 3], [0, 1, 5, 4], [4, 5, 7, 6], [1, 0, 2, 3], [5, 1, 3, 7], [0, 4, 6, 2]]
const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]

function solid(verts: Vector3[]) {
  const pos = QUADS.flatMap(([a, b, c, d]) => [a, b, c, a, c, d].flatMap((i) => verts[i].toArray()))
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

/** Zylinder/Kegel ab `from` in Richtung `dir` */
function drill(from: Vector3, dir: Vector3, length: number, r1: number, r2 = r1) {
  const g = new CylinderGeometry(r2, r1, length, 28)
  g.translate(0, length / 2, 0)
  g.applyQuaternion(new Quaternion().setFromUnitVectors(UP, dir))
  g.translate(from.x, from.y, from.z)
  return g
}

function subtract(base: BufferGeometry, tools: BufferGeometry[]) {
  let brush = new Brush(base)
  for (const t of tools) {
    const cutter = new Brush(t)
    brush.updateMatrixWorld(); cutter.updateMatrixWorld()
    brush = evaluator.evaluate(brush, cutter, SUBTRACTION)
  }
  return brush.geometry
}

export function buildPart(part: Part, materials: Material[], bores: Bore[] = []): { solid: BufferGeometry; edges: BufferGeometry } {
  if (part.type === 'bracket') {
    const b = bracketById(part.bracketId)
    const boxes = [new BoxGeometry(b.a, b.t, b.width).translate(b.a / 2, b.t / 2, 0)]
    if (b.b) boxes.push(new BoxGeometry(b.t, b.b - b.t, b.width).translate(b.t / 2, (b.b + b.t) / 2, 0))
    boxes.forEach((g) => g.deleteAttribute('uv'))
    const tools = [
      ...b.holesA.map(([x, z]) => drill(new Vector3(x, -1, z), UP, b.t + 2, b.holeD / 2)),
      ...b.holesB.map(([y, z]) => drill(new Vector3(-1, y, z), new Vector3(1, 0, 0), b.t + 2, b.holeD / 2)),
    ]
    // Schenkel getrennt bohren, damit jeder Körper für CSG geschlossen bleibt
    const legs = boxes.map((g, i) => subtract(g, i === 0 ? tools.slice(0, b.holesA.length) : tools.slice(b.holesA.length)))
    return { solid: mergeGeometries(legs.map((g) => (g.index ? g.toNonIndexed() : g)))!, edges: new BufferGeometry() }
  }

  const dims = dimsOf(part, materials)
  const { verts } = woodConvex(part, dims)
  const lines = EDGES.flatMap(([a, b]) => [verts[a], verts[b]])
  const tools: BufferGeometry[] = []
  for (const h of part.holes) {
    const f = faceFrame(h.face, dims)
    const p = f.point(h.u, h.v)
    const outside = p.clone().addScaledVector(f.inward, -1)
    tools.push(drill(outside, f.inward, 1 + (h.depth ?? f.through + 1), h.d / 2))
    if (h.countersink > h.d) {
      const depth = (h.countersink - h.d) / 2
      tools.push(drill(p.clone().addScaledVector(f.inward, -0.05), f.inward, depth, h.countersink / 2, h.d / 2))
    }
    const r = Math.max(h.d, h.countersink) / 2
    const rim = Array.from({ length: 25 }, (_, i) => {
      const a = (i / 24) * Math.PI * 2
      return p.clone().addScaledVector(f.u, Math.cos(a) * r).addScaledVector(f.v, Math.sin(a) * r)
    })
    if (h.face !== 'start' && h.face !== 'end') for (let i = 0; i < 24; i++) lines.push(rim[i], rim[i + 1])
  }
  for (const b of bores) {
    const dir = new Vector3(...b.dir).normalize()
    tools.push(drill(new Vector3(...b.point).addScaledVector(dir, -1), dir, b.depth + 1, b.d / 2))
  }
  const base = solid(verts)
  return { solid: tools.length ? subtract(base, tools) : base, edges: new BufferGeometry().setFromPoints(lines) }
}
