import { useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber'
import { GizmoHelper, GizmoViewport, Grid, OrbitControls, TransformControls } from '@react-three/drei'
import { Box3, BufferGeometry, MathUtils, Quaternion, Vector3, type Group, type Object3D, type Ray } from 'three'
import { bracketById } from '../model/catalog'
import { dimsOf, eulerDeg, faceAt, faceFrame, matrixOf, snapDelta, worldBox } from '../model/geometry'
import { analyseDowel, boresOf, glueJoints, jointBehind, type Bore, type GlueJoint } from '../model/joints'
import { analyseScrew } from '../model/screws'
import { uid, type Dowel, type Part, type Screw, type ScrewSpec, type Vec3 } from '../model/types'
import { useStore } from '../store'
import { buildPart } from './partGeometry'

const ACCENT = '#0b7f8c'
const round = (n: number, f = 1) => Math.round(n * f) / f + 0

/** Klick knapp neben ein Winkelloch soll trotzdem mittig darin landen. */
function nearestBracketHole(parts: Part[], ray: Ray, maxDistance: number) {
  let best: { partId: string; position: Vec3; direction: Vec3; along: number } | null = null
  for (const part of parts) {
    if (part.type !== 'bracket') continue
    const b = bracketById(part.bracketId), m = matrixOf(part)
    const holes: [Vec3, Vec3][] = [
      ...b.holesA.map(([x, z]): [Vec3, Vec3] => [[x, b.t, z], [0, -1, 0]]),
      ...b.holesB.map(([y, z]): [Vec3, Vec3] => [[b.t, y, z], [-1, 0, 0]]),
    ]
    for (const [position, direction] of holes) {
      const world = new Vector3(...position).applyMatrix4(m)
      const along = world.clone().sub(ray.origin).dot(ray.direction)
      if (ray.distanceToPoint(world) < b.holeD && along < maxDistance + 10 && (!best || along < best.along)) {
        best = { partId: part.id, position, direction, along }
      }
    }
  }
  return best
}

function ScrewMesh({ screw, spec, warn, selected }: { screw: Screw; spec: ScrewSpec; warn: boolean; selected: boolean }) {
  const select = useStore((s) => s.select)
  const quat = useMemo(() =>
    new Quaternion().setFromUnitVectors(new Vector3(0, -1, 0), new Vector3(...screw.direction).normalize()), [screw.direction])
  const color = selected ? ACCENT : warn ? '#d9480f' : '#6b7280'
  const headH = spec.d * 0.55
  const pan = spec.head === 'pan'
  return (
    <group position={screw.position} quaternion={quat} onClick={(e) => {
      if (e.delta > 8) return
      e.stopPropagation(); select({ type: 'screw', id: screw.id })
    }}>
      <mesh position-y={pan ? headH / 2 : -headH / 2 + 0.3}>
        <cylinderGeometry args={[spec.d, pan ? spec.d : spec.d / 2, headH, 20]} />
        <meshStandardMaterial color={color} metalness={0.4} roughness={0.4} />
      </mesh>
      <mesh position-y={-spec.length / 2}>
        <cylinderGeometry args={[spec.d / 2, spec.d / 4, spec.length, 12]} />
        <meshStandardMaterial color={color} metalness={0.4} roughness={0.4} />
      </mesh>
    </group>
  )
}

function DowelMesh({ dowel }: { dowel: Dowel }) {
  const project = useStore((s) => s.project)
  const selection = useStore((s) => s.selection)
  const select = useStore((s) => s.select)
  const a = analyseDowel(project, dowel)
  const current = selection?.type === 'dowel' ? project.dowels.find((x) => x.id === selection.id) : undefined
  const selected = current?.id === dowel.id
  // Dübel stecken unsichtbar im Holz: ausgewählt scheinen sie samt ihrer Reihe durch
  const shine = selected || (!!dowel.row && current?.row?.id === dowel.row.id)
  const quat = useMemo(() =>
    new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), new Vector3(...dowel.direction).normalize()), [dowel.direction])
  return (
    <group position={dowel.position} quaternion={quat}>
      <mesh position-y={a.depthA ? a.length / 2 - (a.depthA - 1) : 0} renderOrder={shine ? 10 : 0} onClick={(e) => {
        if (e.delta > 8) return
        e.stopPropagation(); select({ type: 'dowel', id: dowel.id })
      }}>
        <cylinderGeometry args={[a.d / 2, a.d / 2, a.length, 20]} />
        <meshStandardMaterial key={String(shine)} color={a.warnings.length ? '#d9480f' : selected ? ACCENT : shine ? '#58b3bd' : '#8a5a24'}
          depthTest={!shine} transparent={shine} />
      </mesh>
    </group>
  )
}

function GlueMesh({ joint, bold }: { joint: GlueJoint; bold: boolean }) {
  const geo = useMemo(() => new BufferGeometry().setFromPoints(
    joint.polygons.flatMap((p) => p.slice(2).flatMap((_, i) => [p[0], p[i + 1], p[i + 2]]))), [joint])
  useEffect(() => () => geo.dispose(), [geo])
  return (
    <mesh geometry={geo} raycast={() => null} renderOrder={5}>
      <meshBasicMaterial color="#d6248a" transparent opacity={bold ? 0.6 : 0.4} side={2} depthTest={false} />
    </mesh>
  )
}

const NO_BORES: Bore[] = []

function PartMesh({ part, attach, xray, blockClick, bores }: {
  part: Part; bores: Bore[]; attach: ((o: Group | null) => void) | null; xray: boolean; blockClick: () => boolean
}) {
  const project = useStore((s) => s.project)
  const selection = useStore((s) => s.selection)
  const { materials } = project
  const geo = useMemo(() => {
    // Lage ist für die Form egal – sonst würde jedes Verschieben neu bohren
    return buildPart(part, materials, bores)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [part.type === 'wood' ? JSON.stringify([part.length, part.width, part.start, part.end, part.holes, part.materialId, bores]) : part.bracketId, materials])
  useEffect(() => () => { geo.solid.dispose(); geo.edges.dispose() }, [geo])

  const selected = selection?.type === 'part' && selection.id === part.id
  const color = part.type === 'bracket' ? '#9aa3ab' : materials.find((m) => m.id === part.materialId)?.color ?? '#ccc'

  function click(e: ThreeEvent<MouseEvent>) {
    if (e.delta > 8 || blockClick()) return
    e.stopPropagation()
    const s = useStore.getState()
    const local = e.point.clone().applyMatrix4(matrixOf(part).invert())
    if (s.tool === 'drill' && part.type === 'wood') {
      const dims = dimsOf(part, materials)
      const { face } = faceAt(part, dims, local)
      const f = faceFrame(face, dims)
      const rel = local.sub(f.origin)
      const u = round(rel.dot(f.u)), v = round(rel.dot(f.v))
      const last = part.holes.at(-1)
      s.patchPart(part.id, {
        holes: [...part.holes, { d: last?.d ?? 8, depth: last ? last.depth : null, countersink: last?.countersink ?? 0, id: uid(), face, u, v }],
      })
      s.select({ type: 'part', id: part.id })
    } else if (s.tool === 'dowel') {
      if (part.type !== 'wood') return
      const { normal } = faceAt(part, dimsOf(part, materials), local)
      const joint = jointBehind(project, part, local.set(...(local.toArray().map((v) => round(v)) as Vec3)), normal.negate())
      if (joint) s.addDowel({ partId: part.id, ...joint, d: 8, length: 40, auto: true })
      else useStore.setState({ toolMiss: 'Hinter dieser Stelle liegt kein zweites Holzteil bündig an. Tippe außen auf ein Teil, hinter dem die Fuge liegt.' })
    } else if (s.tool === 'screw') {
      const hole = nearestBracketHole(project.parts, e.ray, e.distance)
      if (hole) {
        s.addScrew({ partId: hole.partId, position: hole.position, direction: hole.direction, d: 4, length: 30, head: 'pan', auto: true })
      } else if (part.type === 'wood') {
        const { face, normal } = faceAt(part, dimsOf(part, materials), local)
        const p = local.toArray() as Vec3
        const main = face === 'top' || face === 'bottom' ? 1 : face === 'front' || face === 'back' ? 2 : 0
        const position = (main === 0 ? p : p.map((v, i) => (i === main ? round(v, 100) : round(v)))) as Vec3
        s.addScrew({ partId: part.id, position, direction: normal.negate().toArray() as Vec3, d: 4, length: 40, head: 'senk', auto: true })
      }
    } else s.select({ type: 'part', id: part.id })
  }

  return (
    <group ref={attach} position={part.position} rotation={part.rotation.map(MathUtils.degToRad) as Vec3} userData={{ partId: part.id }}>
      <mesh geometry={geo.solid} onClick={click} castShadow receiveShadow>
        <meshStandardMaterial key={String(xray)} color={color} roughness={part.type === 'bracket' ? 0.35 : 0.85} metalness={part.type === 'bracket' ? 0.6 : 0}
          transparent={xray} opacity={xray ? 0.35 : 1} depthWrite={!xray}
          emissive={selected ? ACCENT : '#000'} emissiveIntensity={selected ? 0.28 : 0}
          polygonOffset polygonOffsetFactor={1} polygonOffsetUnits={1} />
      </mesh>
      {part.type === 'wood' && (
        <lineSegments geometry={geo.edges} raycast={() => null}>
          <lineBasicMaterial color={selected ? ACCENT : '#6b4e25'} />
        </lineSegments>
      )}
      {project.screws.filter((s) => s.partId === part.id).map((s) => {
        const a = analyseScrew(project, s)
        return <ScrewMesh key={s.id} screw={s} spec={a.effective} warn={a.advice.warnings.length > 0}
          selected={selection?.type === 'screw' && selection.id === s.id} />
      })}
      {project.dowels.filter((w) => w.partId === part.id).map((w) => <DowelMesh key={w.id} dowel={w} />)}
    </group>
  )
}

/** Holt das ganze Projekt ins Bild, wenn ein Projekt geöffnet oder die Taste gedrückt wird. */
function Fit({ signal }: { signal: number }) {
  const { camera, controls, size, invalidate } = useThree()
  const id = useStore((s) => s.project.id)
  useEffect(() => {
    const orbit = controls as unknown as { target: Vector3; update: () => void } | null
    if (!orbit) return
    const { parts, materials } = useStore.getState().project
    const box = parts.reduce((b, p) => b.union(worldBox(p, materials)), new Box3())
    if (box.isEmpty()) box.set(new Vector3(-400, 0, -400), new Vector3(400, 400, 400))
    const center = box.getCenter(new Vector3())
    const radius = Math.max(150, box.getSize(new Vector3()).length() / 2)
    const distance = (radius * 1.15) / Math.sin(MathUtils.degToRad(20)) / Math.min(1, size.width / size.height)
    camera.position.copy(center).add(new Vector3(0.65, 0.55, 1).normalize().multiplyScalar(distance))
    orbit.target.copy(center)
    orbit.update()
    invalidate()
    // Größenänderungen sollen die Ansicht nicht zurücksetzen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, signal, controls])
  return null
}

export function Scene({ xray, glue, fit }: { xray: boolean; glue: boolean; fit: number }) {
  const dowels = useStore((s) => s.project.dowels)
  const glueMap = useStore((s) => s.project.glue)
  const parts = useStore((s) => s.project.parts)
  const materials = useStore((s) => s.project.materials)
  const selection = useStore((s) => s.selection)
  const tool = useStore((s) => s.tool)
  const select = useStore((s) => s.select)
  const patchPart = useStore((s) => s.patchPart)
  const bores = useMemo(() => boresOf({ parts, materials, dowels, glue: {} }), [parts, materials, dowels])
  const glued = useMemo(() => (glue ? glueJoints({ parts, materials, dowels, glue: glueMap }).filter((j) => j.glued) : []), [glue, parts, materials, dowels, glueMap])
  const [target, setTarget] = useState<Group | null>(null)
  const gizmo = useRef<{ axis: string | null }>(null)
  const gizmoUsed = useRef(0)
  const blockClick = () => performance.now() - gizmoUsed.current < 300

  const part = selection?.type === 'part' ? parts.find((p) => p.id === selection.id) : undefined
  const showGizmo = part && target && target.userData.partId === part.id && (tool === 'move' || tool === 'rotate')
  const others = useMemo(() => parts.filter((p) => p.id !== part?.id).map((p) => worldBox(p, materials)), [parts, materials, part?.id])

  function snap() {
    if (!target || !part || tool !== 'move') return
    const axis = gizmo.current?.axis ?? 'XYZ'
    const pos = target.position
    ;(['x', 'y', 'z'] as const).forEach((k) => { if (axis.includes(k.toUpperCase())) pos[k] = Math.round(pos[k]) })
    const now = { ...part, position: pos.toArray() as Vec3 }
    const delta = snapDelta(worldBox(now, materials), others)
    ;(['x', 'y', 'z'] as const).forEach((k, i) => { if (axis.includes(k.toUpperCase())) pos[k] += delta[i] })
  }
  function commit() {
    gizmoUsed.current = performance.now()
    if (!target || !part) return
    const position = target.position.toArray().map((v) => round(v, 100)) as Vec3
    const rotation = eulerDeg(target.quaternion)
    target.position.set(...position)
    if (tool === 'move') { if (position.some((v, i) => v !== part.position[i])) patchPart(part.id, { position }) }
    else if (rotation.some((v, i) => v !== part.rotation[i])) patchPart(part.id, { rotation })
  }

  return (
    <Canvas frameloop="demand" shadows dpr={[1, 2]} camera={{ fov: 40, near: 5, far: 40000, position: [900, 800, 1400] }}
      onPointerMissed={(e) => { if (e.type === 'click' && !blockClick()) select(null) }}>
      <color attach="background" args={['#dfe5e6']} />
      <hemisphereLight args={['#ffffff', '#9aa5a3', 1.7]} />
      <directionalLight position={[1200, 2400, 1600]} intensity={2} castShadow shadow-mapSize={[2048, 2048]} shadow-normalBias={3}
        shadow-camera-left={-2000} shadow-camera-right={2000} shadow-camera-top={2000} shadow-camera-bottom={-2000} shadow-camera-far={8000} />
      <Grid position={[0, -0.6, 0]} args={[10, 10]} infiniteGrid cellSize={100} sectionSize={1000} cellColor="#b3bfc0" sectionColor="#7f9092"
        fadeDistance={9000} cellThickness={0.7} sectionThickness={1.1} />
      {parts.map((p) => (
        <PartMesh key={p.id} part={p} xray={xray} blockClick={blockClick} bores={bores.get(p.id) ?? NO_BORES} attach={p.id === part?.id ? setTarget : null} />
      ))}
      {glued.map((j) => <GlueMesh key={j.key} joint={j} bold={j.a.id === part?.id || j.b.id === part?.id} />)}
      <OrbitControls makeDefault enableDamping={false} minDistance={60} maxDistance={15000} />
      <Fit signal={fit} />
      {showGizmo && (
        <TransformControls ref={gizmo as never} object={target as Object3D} mode={tool === 'rotate' ? 'rotate' : 'translate'} size={1.1}
          rotationSnap={MathUtils.degToRad(5)} onObjectChange={snap}
          onMouseDown={() => { gizmoUsed.current = Infinity }} onMouseUp={commit} />
      )}
      <GizmoHelper alignment="bottom-right" margin={[60, 60]}>
        <GizmoViewport axisColors={['#c2452d', '#3f8f4f', '#2f6fb5']} labelColor="white" />
      </GizmoHelper>
    </Canvas>
  )
}
