import type { IncomingMessage, ServerResponse } from 'node:http'
import { toNodeHandler } from '@modelcontextprotocol/node'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { Vector3 } from 'three'
import { z } from 'zod'
import { alignedPosition } from '../src/model/align'
import { bracketById, brackets } from '../src/model/catalog'
import { EDGE_KEYS, edgesText, routesFit, routeText, withRoute } from '../src/model/edges'
import { emptyProject, newWood, straight } from '../src/model/demo'
import { cutsFit, dimsOf, faceAt, faceFrame, lineConvex, matrixOf, MAX_ANGLE, sawSetting, woodConvex, worldBox } from '../src/model/geometry'
import { addHingeSet, analyseHinge, HINGE_SIDES } from '../src/model/hinges'
import { analyseDowel, glueJoints, jointBehind, pairKey } from '../src/model/joints'
import { cutPlan, hardware, positions } from '../src/model/lists'
import { overlaps, removePart } from '../src/model/parts'
import { createRow, dowelSpan, editRow, holeGroups, holeSpan, MAX_ROW, overhangs, reanchor, reflowRows, removeRow, screwSpan, toPitch, type Span } from '../src/model/rows'
import { analyseScrew, screwLabel } from '../src/model/screws'
import { uid, type Dowel, type Face, type Hinge, type Hole, type Material, type Part, type Project, type Route, type Row, type Screw, type Vec3, type WoodPart } from '../src/model/types'
import { parseProject } from '../src/sync/storage'
import { ID, type Store } from './store.ts'

const INSTRUCTIONS = `MakerBench plant Holzprojekte in 3D. Maße in mm, Winkel in Grad, Preise in Euro. Weltachsen: X = rechts, Y = oben, Z = vorne; der Boden ist Y = 0.
Holzteil: lokale Achsen X = Länge, Y = Dicke, Z = Breite, position ist die Mitte des Teils. Ohne Drehung liegt es flach. rotation [0,0,90] stellt es senkrecht (Länge nach oben), [0,90,0] legt die Länge entlang Z, [90,90,0] stellt eine Tür auf (Länge nach oben, Dicke nach vorne).
Winkel und Flachverbinder: position ist die Außenecke, Schenkel A läuft entlang +X, Schenkel B entlang +Y, die Breite liegt mittig um Z.
Flächen eines Holzteils: top/bottom = ±Y, front/back = ±Z, start/end = Stirnseiten bei -X/+X. Punkte darauf sind u/v: u ab dem Anfang des Teils (auf Stirnseiten ab der Hinterkante), v ab der Hinterkante (auf front, back, start und end ab der Unterseite). get_part zeigt, wohin die Flächen in der Welt zeigen.
Vorgehen: get_catalog, create_project, add_parts, dann Schrauben, Dübel, Winkel und Scharniere. Teile müssen bündig aneinanderliegen, damit Verbindungen halten. Zum Schluss mit get_project auf Überschneidungen und Warnungen prüfen.
Änderungen sind sofort auf allen Geräten sichtbar und dort mit „Rückgängig“ umkehrbar, solange das Projekt geöffnet ist.`

const r = (n: number, f = 10) => Math.round(n * f) / f + 0
const FACES = ['top', 'bottom', 'front', 'back', 'start', 'end'] as const satisfies readonly Face[]
const AXES = { length: 0, thickness: 1, width: 2 } as const

// ---------- Eingaben ----------

const mm = z.number().min(-100_000).max(100_000)
const size = z.number().positive().max(100_000)
const vec = z.tuple([mm, mm, mm])
const angle = z.number().min(-MAX_ANGLE).max(MAX_ANGLE)
const cut = z.object({
  miter: angle.default(0).describe('Gehrung über die Breite; positiv: Vorderkante (+Z) ist die lange Seite'),
  bevel: angle.default(0).describe('Neigung über die Dicke; positiv: Oberseite (+Y) ist die lange Seite'),
})
const name = z.string().trim().min(1).max(200)
const projectId = z.string().regex(ID).describe('Kennung aus list_projects')
const woodFields = {
  name, materialId: z.string().describe('Kennung aus get_catalog'),
  length: size.describe('Größte Länge, bei Gehrungen von Spitze zu Spitze'),
  width: size.describe('Nur bei Platten; Leisten nehmen die Breite aus dem Material'),
  position: vec, rotation: vec.describe('Euler-Winkel XYZ in Grad'), start: cut, end: cut,
}
const row = z.object({
  along: z.enum(['length', 'thickness', 'width']).describe('Achse des Teils, entlang der verteilt wird'),
  count: z.number().int().min(2).max(MAX_ROW).optional(),
  startGap: z.number().min(0).max(100_000).optional().describe('Abstand der ersten Stelle vom Rand'),
  endGap: z.number().min(0).max(100_000).optional(),
  pitch: size.optional().describe('Festes Raster ab startGap (z. B. 32 für Bodenträger); sonst gleichmäßig zwischen den Rändern'),
}).describe('Gleichmäßige Reihe statt einer einzelnen Stelle')
type RowInput = z.infer<typeof row>
const spot = {
  partId: z.string(), face: z.enum(FACES),
  u: mm.describe('Abstand vom Anfang des Teils, auf Stirnseiten von der Hinterkante'),
  v: mm.describe('Abstand von der Hinterkante, auf front/back/start/end von der Unterseite'),
}

// ---------- Ausgaben ----------

const box = (p: Part, project: Project) => {
  const { min, max } = worldBox(p, project.materials)
  return { min: min.toArray().map((n) => r(n)), max: max.toArray().map((n) => r(n)) }
}

const describePart = (p: Part, project: Project) => {
  const base = { id: p.id, type: p.type, name: p.name, position: p.position, rotation: p.rotation, worldBox: box(p, project) }
  if (p.type === 'bracket') return { ...base, bracketId: p.bracketId }
  const { l, w, t } = dimsOf(p, project.materials)
  const cuts = [p.start, p.end].some((c) => c.miter || c.bevel) ? { start: p.start, end: p.end } : {}
  return {
    ...base, materialId: p.materialId, length: l, width: w, thickness: t, ...cuts,
    ...(p.routes?.length && { routedEdges: p.routes }),
    ...(p.holes.length && {
      holes: holeGroups(p).map(({ title, hole: h, members }) => ({
        ids: members.map((m) => m.id), title, face: h.face, at: members.map((m) => [m.u, m.v]), d: h.d, depth: h.depth ?? 'durchgehend', countersink: h.countersink,
      })),
    }),
  }
}

/** Alle Stellen einer Reihe zu einem Eintrag zusammenfassen */
function byRow<T extends { id: string; row?: Row }>(items: T[]): T[][] {
  const groups = new Map<string, T[]>()
  for (const x of items) groups.set(x.row?.id ?? x.id, [...(groups.get(x.row?.id ?? x.id) ?? []), x])
  return [...groups.values()]
}

const describeScrews = (project: Project, screws: Screw[]) => byRow(screws).map((g) => {
  const all = g.map((s) => analyseScrew(project, s))
  return {
    ids: g.map((s) => s.id), throughPartId: g[0].partId, intoPartIds: [...new Set(all.flatMap((a) => a.basePart?.id ?? []))],
    size: [...new Set(all.map((a) => screwLabel(a.effective)))], notes: [...new Set(all.flatMap((a) => a.advice.notes))],
    warnings: [...new Set(all.flatMap((a) => a.advice.warnings))],
  }
})

const describeDowels = (project: Project, dowels: Dowel[]) => byRow(dowels).map((g) => {
  const all = g.map((d) => analyseDowel(project, d))
  return {
    ids: g.map((d) => d.id), partIds: [...new Set([g[0].partId, ...all.flatMap((a) => a.base?.part.id ?? [])])],
    size: [...new Set(all.map((a) => `${a.d}×${a.length}`))], drillDepths: [...new Set(all.map((a) => `${r(a.depthA)} / ${r(a.depthB)}`))],
    warnings: [...new Set(all.flatMap((a) => a.warnings))],
  }
})

const describeHinges = (project: Project, hinges: Hinge[]) => byRow(hinges).map((g) => {
  const all = g.map((h) => analyseHinge(project, h))
  return {
    ids: g.map((h) => h.id), doorId: g[0].partId, bodyIds: [...new Set(all.flatMap((a) => a.body?.id ?? []))], kind: g[0].kind,
    type: [...new Set(all.map((a) => a.title))], overlay: [...new Set(all.map((a) => a.overlay))],
    notes: [...new Set(all.flatMap((a) => a.notes))], warnings: [...new Set(all.flatMap((a) => a.warnings))],
  }
})

const describeOverlaps = (project: Project, ids?: Set<string>) => overlaps(project.parts, project.materials)
  .filter((o) => !ids || ids.has(o.a.id) || ids.has(o.b.id))
  .map((o) => ({ parts: [o.a, o.b].map(({ id, name }) => ({ id, name })), depth: r(o.depth) }))

const describeProject = (p: Project) => ({
  id: p.id, name: p.name, kerf: p.kerf, objective: p.objective,
  parts: p.parts.map((x) => describePart(x, p)),
  screws: describeScrews(p, p.screws), dowels: describeDowels(p, p.dowels), hinges: describeHinges(p, p.hinges),
  contacts: glueJoints(p).map((j) => ({
    partIds: [j.a.id, j.b.id], names: [j.a.name, j.b.name], areaCm2: r(j.area / 100), dowels: j.dowels, glued: j.glued, hints: j.hints,
  })),
  overlaps: describeOverlaps(p),
})

const describeMaterials = (materials: Material[]) => materials.map(({ color: _, stocks, ...m }) => ({
  ...m, stocks: stocks.map(({ id, length, width, price, qty }) => ({ id, length, ...(m.kind === 'sheet' && { width }), price, qty: qty ?? 'nachkaufbar' })),
}))

// ---------- Prüfen und Platzieren ----------

const partOf = (p: Project, id: string): Part => {
  const part = p.parts.find((x) => x.id === id)
  if (!part) throw new Error(`Teil „${id}“ gibt es in diesem Projekt nicht.`)
  return part
}
const woodOf = (p: Project, id: string): WoodPart => {
  const part = partOf(p, id)
  if (part.type !== 'wood') throw new Error(`„${part.name}“ ist kein Holzteil.`)
  return part
}

function checkWood(p: Project, part: WoodPart): WoodPart {
  const material = p.materials.find((m) => m.id === part.materialId)
  if (!material) throw new Error(`Material „${part.materialId}“ gibt es nicht. Vorhanden: ${p.materials.map((m) => m.id).join(', ')}`)
  if (material.kind === 'sheet' && !(part.width > 0)) throw new Error(`„${part.name}“ ist aus einer Platte und braucht width.`)
  if (!cutsFit(part, dimsOf(part, p.materials))) throw new Error(`„${part.name}“ ist zu kurz für diese Schrägen.`)
  if (!routesFit(part, dimsOf(part, p.materials))) throw new Error(`„${part.name}“ ist zu klein für seine gefrästen Kanten.`)
  return part
}

/** Punkt auf der echten Oberfläche; auf schrägen Schnitten rechtwinklig dazu ins Holz. */
function onFace(p: Project, part: WoodPart, face: Face, u: number, v: number) {
  const dims = dimsOf(part, p.materials), f = faceFrame(face, dims)
  const miss = new Error(`u=${u}, v=${v} liegt nicht auf der Fläche ${face} von „${part.name}“ (u 0–${r(f.uMax)}, v 0–${r(f.vMax)}, Schrägen abziehen).`)
  if (u <= 0 || v <= 0 || u >= f.uMax || v >= f.vMax) throw miss
  const o = f.point(u, v).addScaledVector(f.inward, -1), hit = lineConvex(o, f.inward, woodConvex(part, dims))
  if (!hit) throw miss
  const point = o.addScaledVector(f.inward, hit[0]), at = faceAt(part, dims, point)
  if (at.face !== face) throw miss
  return { point, inward: at.normal.negate() }
}

const vec3 = (v: Vector3) => v.toArray().map((n) => r(n, 1e6)) as Vec3

/** Aus dem Element `id` eine Reihe machen, mit denselben Regeln wie in der App. */
function spread(p: Project, id: string, input: RowInput, spanOf: (axis: Row['axis']) => Span | null, find: (p: Project) => Row | undefined): Project {
  const axis = AXES[input.along], span = spanOf(axis)
  if (!span) throw new Error(`Entlang „${input.along}“ lässt sich an dieser Stelle keine Reihe setzen.`)
  const next = createRow(p, id, span, axis), made = find(next)!
  const gaps = { startGap: input.startGap ?? made.startGap, endGap: input.endGap ?? made.endGap }
  const full = { ...made, ...gaps }
  const patch = input.pitch
    ? { ...gaps, ...toPitch(span, full, input.pitch), ...(input.count && { count: input.count }) }
    : { ...gaps, count: input.count ?? made.count }
  if (overhangs(span, { ...full, ...patch })) throw new Error(`Die Reihe ist länger als die verfügbare Strecke von ${r(span[1] - span[0])} mm.`)
  return editRow(next, made.id, patch)
}

const fresh = <T extends { id: string }>(before: T[], after: T[]) => {
  const known = new Set(before.map((x) => x.id))
  return after.filter((x) => !known.has(x.id))
}

/** Freie Löcher eines Beschlags */
function bracketSpots(p: Project, part: Part & { type: 'bracket' }) {
  const b = bracketById(part.bracketId)
  const all: { position: Vec3; direction: Vec3 }[] = [
    ...b.holesA.map(([x, z]) => ({ position: [x, b.t, z] as Vec3, direction: [0, -1, 0] as Vec3 })),
    ...b.holesB.map(([y, z]) => ({ position: [b.t, y, z] as Vec3, direction: [-1, 0, 0] as Vec3 })),
  ]
  const taken = p.screws.filter((s) => s.partId === part.id).map((s) => new Vector3(...s.position))
  return all.filter((s) => !taken.some((t) => t.distanceTo(new Vector3(...s.position)) < 1))
}

// ---------- Server ----------

function build(store: Store) {
  const server = new McpServer({ name: 'makerbench', version: '0.1.0' }, { instructions: INSTRUCTIONS })
  const reply = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data) }] })
  const READ = { readOnlyHint: true, openWorldHint: false }
  const ADD = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  const EDIT = { readOnlyHint: false, destructiveHint: true, openWorldHint: false }

  const load = (id: string): Project => {
    const entry = store.read(id)
    if (!entry || entry.deleted) throw new Error(`Projekt „${id}“ gibt es nicht.`)
    return parseProject(JSON.stringify(entry.project))
  }
  /** Lesen, ändern, schreiben ohne Unterbrechung; bei einem Fehler bleibt das Projekt unverändert. */
  const change = (id: string, fn: (p: Project) => Project) => {
    const before = load(id), after = reflowRows(reanchor(before, fn(before)))
    store.write(id, after)
    return { before, after }
  }

  server.registerTool('list_projects', { description: 'Alle Projekte, zuletzt geänderte zuerst', annotations: READ }, () =>
    reply(store.list().filter((e) => !e.deleted).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((e) => ({ id: e.id, name: e.project.name, updatedAt: e.updatedAt }))))

  server.registerTool('get_project', {
    description: 'Ganzes Projekt: Teile mit Lage und Bohrungen, Schrauben und Dübel mit Empfehlungen und Warnungen, Berührflächen, Überschneidungen',
    inputSchema: z.object({ projectId }), annotations: READ,
  }, ({ projectId }) => reply(describeProject(load(projectId))))

  server.registerTool('get_part', {
    description: 'Ein Holzteil mit allen Flächen: wohin sie und ihre u/v-Achsen in der Welt zeigen und wo u=0, v=0 liegt',
    inputSchema: z.object({ projectId, partId: z.string() }), annotations: READ,
  }, ({ projectId, partId }) => {
    const p = load(projectId), part = woodOf(p, partId), m = matrixOf(part), dims = dimsOf(part, p.materials)
    const turn = (v: Vector3) => v.clone().transformDirection(m).toArray().map((n) => r(n, 1000))
    return reply({
      ...describePart(part, p),
      faces: Object.fromEntries(FACES.map((face) => {
        const f = faceFrame(face, dims)
        return [face, {
          facing: turn(f.inward.clone().negate()), uDirection: turn(f.u), vDirection: turn(f.v),
          origin: f.origin.clone().applyMatrix4(m).toArray().map((n) => r(n)), uMax: f.uMax, vMax: f.vMax,
        }]
      })),
    })
  })

  server.registerTool('get_catalog', {
    description: 'Verfügbare Materialien mit Handelsgrößen und Preisen sowie Winkel und Verbinder. Ohne projectId der Startkatalog neuer Projekte',
    inputSchema: z.object({ projectId: projectId.optional() }), annotations: READ,
  }, ({ projectId }) => reply({ materials: describeMaterials((projectId ? load(projectId) : emptyProject()).materials), brackets }))

  server.registerTool('get_lists', {
    description: 'Stückliste mit Sägeeinstellungen, Beschläge, Schrauben und Dübel',
    inputSchema: z.object({ projectId }), annotations: READ,
  }, ({ projectId }) => {
    const p = load(projectId), hw = hardware(p)
    const items = (list: [string, number][]) => list.map(([name, count]) => ({ name, count }))
    return reply({
      parts: positions(p).map((x) => ({
        pos: x.pos, count: x.parts.length, names: [...new Set(x.parts.map((y) => y.name))], material: x.material.name,
        length: x.dims.l, width: x.dims.w, thickness: x.dims.t, routedEdges: (x.parts[0].routes ?? []).filter((e) => e.edges.length).map((e) => `${routeText(e)}: ${edgesText(e.edges)}`),
        startCut: sawSetting(x.parts[0].start), endCut: sawSetting(x.parts[0].end),
      })),
      brackets: items(hw.brackets), screws: items(hw.screws), dowels: items(hw.dowels), hinges: items(hw.hinges),
    })
  })

  server.registerTool('get_cut_plan', {
    description: 'Optimierter Zuschnitt: welche Stangen und Platten zu kaufen sind, was daraus gesägt wird, Kosten und Verschnitt',
    inputSchema: z.object({ projectId }), annotations: READ,
  }, ({ projectId }) => {
    const p = load(projectId), plan = cutPlan(p)
    const nr = new Map(positions(p).flatMap((x) => x.parts.map((part) => [part.id, x.pos] as const)))
    return reply({
      totalCost: r(plan.reduce((n, x) => n + x.result.cost, 0), 100),
      materials: plan.map(({ material, result }) => ({
        material: material.name, cost: r(result.cost, 100), wastePercent: r((100 * result.waste) / (result.used + result.waste || 1)),
        boards: result.bins.map((b) => ({
          length: b.stock.l, width: b.stock.w, price: b.stock.price,
          pieces: b.placed.map((x) => ({ pos: nr.get(x.piece.id), length: x.piece.l, width: x.piece.w, x: r(x.x), y: r(x.y), rotated: x.rotated })),
        })),
        withoutStock: result.unplaced.map((x) => ({ pos: nr.get(x.id), length: x.l, width: x.w })),
      })),
    })
  })

  server.registerTool('create_project', {
    description: 'Neues leeres Projekt mit dem Startkatalog anlegen', inputSchema: z.object({ name }), annotations: ADD,
  }, ({ name }) => {
    const p = emptyProject(name)
    store.write(p.id, p)
    return reply({ id: p.id, name: p.name })
  })

  server.registerTool('update_project', {
    description: 'Name, Sägeblattbreite oder Ziel des Schnittplans ändern', annotations: EDIT,
    inputSchema: z.object({
      projectId, name: name.optional(), kerf: z.number().min(0).max(20).optional().describe('Schnittbreite des Sägeblatts'),
      objective: z.enum(['cost', 'waste']).optional().describe('Geringste Kosten oder geringster Verschnitt'),
    }),
  }, ({ projectId, ...patch }) => {
    const { after } = change(projectId, (p) => ({ ...p, ...patch }))
    return reply({ id: after.id, name: after.name, kerf: after.kerf, objective: after.objective })
  })

  server.registerTool('add_material', {
    description: 'Eigenes Material mit Handelsgrößen in ein Projekt aufnehmen, wenn im Katalog nichts passt', annotations: ADD,
    inputSchema: z.object({
      projectId, name, kind: z.enum(['beam', 'sheet']).describe('beam = Leiste/Balken, sheet = Platte'),
      wood: z.enum(['soft', 'hard', 'board']).describe('Weichholz, Hartholz oder Plattenwerkstoff'),
      thickness: size, width: size.optional().describe('Querschnittsbreite, Pflicht bei beam'),
      grain: z.boolean().default(true).describe('Platten: Maserung beachten, Teile nicht drehen'),
      stocks: z.array(z.object({
        length: size, width: size.optional().describe('Pflicht bei sheet'), price: z.number().min(0).max(100_000),
        qty: z.number().int().min(0).nullable().default(null).describe('Vorhandene Stückzahl, null = nachkaufbar'),
      })).min(1).max(50),
    }),
  }, ({ projectId, stocks, width = 0, ...m }) => {
    if (m.kind === 'beam' && !width) throw new Error('Leisten brauchen width.')
    if (m.kind === 'sheet' && stocks.some((s) => !s.width)) throw new Error('Handelsgrößen von Platten brauchen width.')
    const material: Material = {
      ...m, id: uid(), width: m.kind === 'beam' ? width : 0, color: '#d9b57c',
      stocks: stocks.map((s) => ({ ...s, id: uid(), width: m.kind === 'beam' ? width : s.width! })),
    }
    change(projectId, (p) => ({ ...p, materials: [...p.materials, material] }))
    return reply(describeMaterials([material])[0])
  })

  server.registerTool('add_parts', {
    description: 'Holzteile und Beschläge hinzufügen. Antwort enthält Kennungen, Lage und Überschneidungen', annotations: ADD,
    inputSchema: z.object({
      projectId,
      parts: z.array(z.discriminatedUnion('type', [
        z.object({ type: z.literal('wood'), ...woodFields }).partial({ width: true, rotation: true, start: true, end: true }),
        z.object({ type: z.literal('bracket'), bracketId: z.string().describe('Kennung aus get_catalog'), name: name.optional(), position: vec, rotation: vec.default([0, 0, 0]) }),
      ])).min(1).max(200),
    }),
  }, ({ projectId, parts }) => {
    const { before, after } = change(projectId, (p) => ({
      ...p, parts: [...p.parts, ...parts.map((x): Part => {
        if (x.type === 'wood') return checkWood(p, newWood({ ...x, width: x.width ?? 0, rotation: x.rotation ?? [0, 0, 0], start: x.start ?? straight(), end: x.end ?? straight() }))
        const spec = brackets.find((b) => b.id === x.bracketId)
        if (!spec) throw new Error(`Beschlag „${x.bracketId}“ gibt es nicht. Vorhanden: ${brackets.map((b) => b.id).join(', ')}`)
        return { ...x, id: uid(), name: x.name ?? spec.name }
      })],
    }))
    const added = fresh(before.parts, after.parts)
    return reply({ parts: added.map((x) => describePart(x, after)), overlaps: describeOverlaps(after, new Set(added.map((x) => x.id))) })
  })

  server.registerTool('update_parts', {
    description: 'Maße, Lage, Material, Schnitte oder Namen vorhandener Teile ändern; nur angegebene Felder. Schrauben und Dübel wandern mit', annotations: EDIT,
    inputSchema: z.object({ projectId, parts: z.array(z.object({ id: z.string(), ...woodFields }).partial().required({ id: true })).min(1).max(200) }),
  }, ({ projectId, parts }) => {
    const { after } = change(projectId, (p) => parts.reduce((p, { id, ...patch }) => {
      const old = partOf(p, id)
      if (old.type === 'bracket' && Object.keys(patch).some((k) => !['name', 'position', 'rotation'].includes(k))) {
        throw new Error(`Beim Beschlag „${old.name}“ lassen sich nur name, position und rotation ändern.`)
      }
      const next = { ...old, ...patch } as Part
      if (next.type === 'wood') checkWood(p, next)
      return { ...p, parts: p.parts.map((x) => (x === old ? next : x)) }
    }, p))
    const ids = new Set(parts.map((x) => x.id))
    return reply({ parts: after.parts.filter((x) => ids.has(x.id)).map((x) => describePart(x, after)), overlaps: describeOverlaps(after, ids) })
  })

  server.registerTool('align_part', {
    description: 'Ein Teil entlang einer Weltachse an einem Bezugsteil ausrichten. before/after setzt es außen an, start/end macht es innen bündig, center mittig', annotations: EDIT,
    inputSchema: z.object({
      projectId, partId: z.string(), referenceId: z.string(), axis: z.enum(['x', 'y', 'z']),
      mode: z.enum(['before', 'start', 'center', 'end', 'after']), gap: mm.default(0).describe('Abstand zum Bezugsteil'),
    }),
  }, ({ projectId, partId, referenceId, axis, mode, gap }) => {
    if (partId === referenceId) throw new Error('Teil und Bezugsteil müssen verschieden sein.')
    const { after } = change(projectId, (p) => {
      const part = partOf(p, partId)
      const position = alignedPosition(p, part, partOf(p, referenceId), (['x', 'y', 'z'] as const).indexOf(axis) as 0 | 1 | 2, mode, gap)
      return { ...p, parts: p.parts.map((x) => (x === part ? { ...x, position } : x)) }
    })
    return reply({ part: describePart(partOf(after, partId), after), overlaps: describeOverlaps(after, new Set([partId])) })
  })

  server.registerTool('add_hole', {
    description: 'Bohrung oder Lochreihe in ein Holzteil setzen. Löcher für Dübel, Schrauben und Scharniere nicht extra anlegen, die ergeben sich von selbst', annotations: ADD,
    inputSchema: z.object({
      projectId, ...spot, d: z.number().min(1).max(500).describe('Durchmesser'),
      depth: size.nullable().default(null).describe('null = durchgehend'),
      countersink: z.number().min(0).max(500).default(0).describe('Senkdurchmesser, 0 = keine Senkung'),
      label: name.optional().describe('Eigener Name, z. B. „Regalböden links“'), row: row.optional(),
    }),
  }, ({ projectId, partId, row, ...h }) => {
    const { after } = change(projectId, (p) => {
      const part = woodOf(p, partId), hole: Hole = { ...h, id: uid() }
      onFace(p, part, h.face, h.u, h.v)
      const own = (q: Project) => woodOf(q, partId).holes
      const next: Project = { ...p, parts: p.parts.map((x) => (x === part ? { ...part, holes: [...part.holes, hole] } : x)) }
      return row ? spread(next, hole.id, row, (axis) => holeSpan(next, part, hole, axis), (q) => own(q).find((x) => x.id === hole.id)?.row) : next
    })
    return reply(describePart(partOf(after, partId), after))
  })

  server.registerTool('route_edges', {
    description: 'Kanten von Holzteilen fräsen: abrunden, 45°-Fase oder Schräge. Ersetzt ein vorhandenes Profil auf diesen Kanten. Rückgängig mit remove_items und der id aus routedEdges', annotations: EDIT,
    inputSchema: z.object({
      projectId, partIds: z.array(z.string()).min(1).max(200),
      edges: z.array(z.enum(EDGE_KEYS)).min(1).describe('Kante zwischen zwei Flächen, z. B. top-front'),
      kind: z.enum(['round', 'chamfer', 'bevel']).describe('Abrunden, Fase 45°, Schräge mit eigenem Winkel'),
      size: z.number().min(0.5).max(200).describe('Radius bzw. Breite auf der zuerst genannten Fläche der Kante'),
      depth: z.number().min(0.5).max(200).optional().describe('Pflicht bei bevel: Maß auf der zweiten Fläche'),
    }),
  }, ({ projectId, partIds, edges, kind, size, depth }) => {
    if (kind === 'bevel' && !depth) throw new Error('Eine Schräge braucht depth.')
    const ids = new Set(partIds)
    const { after } = change(projectId, (p) => [...ids].reduce((p, id) => {
      const part = woodOf(p, id)
      const route: Route = { id: uid(), kind, size, depth: kind === 'bevel' ? depth! : size, edges: [...new Set(edges)] }
      const next = checkWood(p, withRoute(part, route))
      return { ...p, parts: p.parts.map((x) => (x === part ? next : x)) }
    }, p))
    return reply(after.parts.filter((x) => ids.has(x.id)).map((x) => describePart(x, after)))
  })

  server.registerTool('add_screws', {
    description: 'Von einer Fläche aus durch ein Holzteil ins dahinterliegende Teil schrauben, einzeln oder als Reihe. Ohne size wird die empfohlene Größe verwendet', annotations: ADD,
    inputSchema: z.object({
      projectId, ...spot, row: row.optional(),
      size: z.object({ d: z.number().min(1).max(20), length: z.number().min(5).max(500), head: z.enum(['senk', 'pan']).default('senk') }).optional(),
    }),
  }, ({ projectId, partId, face, u, v, row, size }) => {
    const { before, after } = change(projectId, (p) => {
      const { point, inward } = onFace(p, woodOf(p, partId), face, u, v)
      const screw: Screw = {
        id: uid(), partId, position: vec3(point), direction: vec3(inward), ...(size ?? { d: 4, length: 40, head: 'senk' }), auto: !size,
      }
      const next = { ...p, screws: [...p.screws, screw] }
      return row ? spread(next, screw.id, row, (axis) => screwSpan(next, screw, axis), (q) => q.screws.find((x) => x.id === screw.id)?.row) : next
    })
    return reply(describeScrews(after, fresh(before.screws, after.screws)))
  })

  server.registerTool('screw_brackets', {
    description: 'In alle freien Löcher von Winkeln oder Verbindern passende Schrauben setzen', annotations: ADD,
    inputSchema: z.object({ projectId, bracketPartIds: z.array(z.string()).min(1).max(200) }),
  }, ({ projectId, bracketPartIds }) => {
    const { before, after } = change(projectId, (p) => ({
      ...p, screws: [...p.screws, ...[...new Set(bracketPartIds)].flatMap((id) => {
        const part = partOf(p, id)
        if (part.type !== 'bracket') throw new Error(`„${part.name}“ ist kein Beschlag.`)
        return bracketSpots(p, part).map((s): Screw => ({ ...s, id: uid(), partId: id, d: 4, length: 30, head: 'pan', auto: true }))
      })],
    }))
    return reply(describeScrews(after, fresh(before.screws, after.screws)))
  })

  server.registerTool('add_dowels', {
    description: 'Holzdübel in die Fuge zwischen zwei bündig anliegenden Holzteilen setzen. face/u/v ist eine Stelle außen auf dem einen Teil, hinter der das andere anliegt', annotations: ADD,
    inputSchema: z.object({
      projectId, ...spot, row: row.optional(),
      size: z.object({ d: z.number().min(3).max(30), length: z.number().min(10).max(300) }).optional().describe('Ohne Angabe die empfohlene Größe'),
    }),
  }, ({ projectId, partId, face, u, v, row, size }) => {
    const { before, after } = change(projectId, (p) => {
      const part = woodOf(p, partId), { point, inward } = onFace(p, part, face, u, v)
      const joint = jointBehind(p, part, point, inward)
      if (!joint) throw new Error('Hinter dieser Stelle liegt kein zweites Holzteil bündig an.')
      const dowel: Dowel = { id: uid(), partId, ...joint, ...(size ?? { d: 8, length: 40 }), auto: !size }
      const next = { ...p, dowels: [...p.dowels, dowel] }
      return row ? spread(next, dowel.id, row, (axis) => dowelSpan(next, dowel, axis), (q) => q.dowels.find((x) => x.id === dowel.id)?.row) : next
    })
    return reply(describeDowels(after, fresh(before.dowels, after.dowels)))
  })

  server.registerTool('add_hinges', {
    description: 'Tür oder Klappe mit einem Satz Scharniere anschlagen, samt Bohrungen. Die Tür liegt geschlossen vor oder bündig neben der Korpusseite, mit höchstens 5 mm Luft. Voll-, Halbaufschlag oder einliegend wird erkannt', annotations: ADD,
    inputSchema: z.object({
      projectId, doorId: z.string(), side: z.enum(HINGE_SIDES).describe('Schmalseite der Tür, an der die Scharniere sitzen'),
      kind: z.enum(['cup', 'butt']).describe('Topfscharnier oder normales Scharnier mit zwei Lappen'),
      mount: z.enum(['outside', 'between']).default('outside').describe('Nur butt: außen aufgeschraubt oder in der Fuge'),
      count: z.number().int().min(2).max(20).optional().describe('Ohne Angabe passend zur Türhöhe'),
      startGap: z.number().min(0).max(100_000).optional().describe('Vom Ende der Tür bis zur Mitte des ersten Scharniers'),
      endGap: z.number().min(0).max(100_000).optional(),
    }),
  }, ({ projectId, doorId, side, kind, mount, ...row }) => {
    const { before, after } = change(projectId, (p) => {
      const made = addHingeSet(p, woodOf(p, doorId).id, side, { kind, mount }, row)
      if (!made) throw new Error(`An der Seite ${side} liegt keine Korpusseite an.`)
      return made.project
    })
    return reply(describeHinges(after, fresh(before.hinges, after.hinges)))
  })

  server.registerTool('set_glue', {
    description: 'Festlegen, ob zwei sich berührende Holzteile verleimt werden. Gedübelte Verbindungen gelten ohnehin als geleimt', annotations: EDIT,
    inputSchema: z.object({ projectId, partIds: z.tuple([z.string(), z.string()]), glued: z.boolean() }),
  }, ({ projectId, partIds, glued }) => {
    const key = pairKey(...partIds)
    const { after } = change(projectId, (p) => {
      if (!glueJoints(p).some((j) => j.key === key)) throw new Error('Diese beiden Holzteile berühren sich nicht flächig.')
      return { ...p, glue: { ...p.glue, [key]: glued } }
    })
    return reply({ glued, hints: glueJoints(after).find((j) => j.key === key)?.hints ?? [] })
  })

  server.registerTool('remove_items', {
    description: 'Teile, Schrauben, Dübel, Scharniere, Bohrungen oder Fräsungen löschen. Mit einem Teil verschwinden auch seine Schrauben und Dübel; bei Reihen wird die ganze Reihe gelöscht', annotations: EDIT,
    inputSchema: z.object({ projectId, ids: z.array(z.string()).min(1).max(500) }),
  }, ({ projectId, ids }) => {
    const count = (p: Project) => ({ parts: p.parts.length, screws: p.screws.length, dowels: p.dowels.length, hinges: p.hinges.length, holes: holesOf(p).length, routes: routesOf(p).length })
    const routesOf = (p: Project) => p.parts.flatMap((x) => (x.type === 'wood' ? x.routes ?? [] : []))
    const holesOf = (p: Project) => p.parts.flatMap((x) => (x.type === 'wood' ? x.holes : []))
    const { before, after } = change(projectId, (start) => ids.reduce((p, id) => {
      if (p.parts.some((x) => x.id === id)) return removePart(p, id)
      if (routesOf(p).some((x) => x.id === id)) {
        return { ...p, parts: p.parts.map((x) => (x.type === 'wood' && x.routes ? { ...x, routes: x.routes.filter((e) => e.id !== id) } : x)) }
      }
      const all = (q: Project) => [...q.screws, ...q.dowels, ...q.hinges, ...holesOf(q)] as { id: string; row?: Row }[]
      const item = all(p).find((x) => x.id === id)
      if (!item) {
        // Schon mit seinem Teil oder seiner Reihe verschwunden
        if ([...all(start), ...routesOf(start)].some((x) => x.id === id)) return p
        throw new Error(`„${id}“ gibt es in diesem Projekt nicht.`)
      }
      if (item.row) return removeRow(p, item.row.id)
      return {
        ...p, screws: p.screws.filter((x) => x.id !== id), dowels: p.dowels.filter((x) => x.id !== id), hinges: p.hinges.filter((x) => x.id !== id),
        parts: p.parts.map((x) => (x.type === 'wood' && x.holes.some((h) => h.id === id) ? { ...x, holes: x.holes.filter((h) => h.id !== id) } : x)),
      }
    }, start))
    const a = count(before), b = count(after)
    return reply({ removed: { parts: a.parts - b.parts, screws: a.screws - b.screws, dowels: a.dowels - b.dowels, hinges: a.hinges - b.hinges, holes: a.holes - b.holes, routes: a.routes - b.routes } })
  })

  return server
}

/** Bearbeitet /mcp; gibt false zurück, wenn die Anfrage nicht dazugehört. */
export function createMcp(store: Store) {
  const onerror = (e: Error) => console.error('MCP:', e.message)
  const handle = toNodeHandler(createMcpHandler(() => build(store), { onerror }), { onerror })
  return (req: IncomingMessage, res: ServerResponse): boolean => {
    if (new URL(req.url ?? '/', 'http://localhost').pathname !== '/mcp') return false
    // Fremde Webseiten im Browser aussperren; MCP-Programme schicken keinen Origin
    const { origin, host } = req.headers
    if (origin && (!URL.canParse(origin) || new URL(origin).host !== host)) { res.writeHead(403).end(); return true }
    void handle(req, res)
    return true
  }
}
