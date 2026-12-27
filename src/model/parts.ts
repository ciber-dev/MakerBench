import { Vector3 } from 'three'
import { convexesOf, matrixOf, worldBox } from './geometry'
import type { Material, Project, WoodPart } from './types'

/** Teil samt allem entfernen, was daran hängt. */
export const removePart = (p: Project, id: string): Project => ({
  ...p, parts: p.parts.filter((x) => x.id !== id), screws: p.screws.filter((x) => x.partId !== id),
  dowels: p.dowels.filter((x) => x.partId !== id),
  hinges: p.hinges.filter((x) => x.partId !== id),
  glue: Object.fromEntries(Object.entries(p.glue).filter(([k]) => !k.split('|').includes(id))),
})

export interface Overlap { a: WoodPart; b: WoodPart; /** So weit müsste man die Teile mindestens auseinanderschieben */ depth: number }

/** Holzteile, die ineinanderstecken (Trennachsen-Verfahren); bloßes Berühren zählt nicht. */
export function overlaps(parts: Project['parts'], materials: Material[], tolerance = 0.5): Overlap[] {
  const list = parts.filter((p): p is WoodPart => p.type === 'wood').map((part) => {
    const matrix = matrixOf(part), [convex] = convexesOf(part, materials)
    const verts = convex.verts.map((v) => v.clone().applyMatrix4(matrix))
    return {
      part, verts, box: worldBox(part, materials, matrix),
      normals: convex.planes.map(({ n }) => n.clone().transformDirection(matrix)),
      // Benachbarte Ecken unterscheiden sich in genau einem Bit
      edges: verts.flatMap((v, i) => [1, 2, 4].filter((bit) => !(i & bit)).map((bit) => verts[i | bit].clone().sub(v).normalize())),
    }
  })
  const range = (verts: Vector3[], axis: Vector3) => {
    const at = verts.map((v) => v.dot(axis))
    return [Math.min(...at), Math.max(...at)]
  }
  return list.flatMap((A, i) => list.slice(i + 1).flatMap((B): Overlap[] => {
    if (!A.box.intersectsBox(B.box)) return []
    const crossed = A.edges.flatMap((a) => B.edges.map((b) => a.clone().cross(b))).filter((v) => v.length() > 1e-3).map((v) => v.normalize())
    let depth = Infinity
    for (const axis of [...A.normals, ...B.normals, ...crossed]) {
      const [a0, a1] = range(A.verts, axis), [b0, b1] = range(B.verts, axis)
      depth = Math.min(depth, a1 - b0, b1 - a0)
      if (depth <= tolerance) return []
    }
    return [{ a: A.part, b: B.part, depth }]
  }))
}
