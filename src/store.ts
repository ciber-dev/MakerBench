import { create } from 'zustand'
import { brackets } from './model/catalog'
import { demoProject, emptyProject, newWood } from './model/demo'
import { createRow, editRow, moveHole, reanchor, reflowRows, removeRow, splitRow, type Axis, type Span } from './model/rows'
import { maxRoute, routesFit, withRoute } from './model/edges'
import { addHingeSet, hingeSideAt } from './model/hinges'
import { removePart } from './model/parts'
import { dimsOf, quatOf, eulerDeg, worldBox } from './model/geometry'
import { uid, type Dowel, type Hinge, type Part, type EdgeKey, type Project, type Route, type Row, type Screw, type Vec3, type WoodPart } from './model/types'
import { Quaternion, Vector3 } from 'three'
import { parseProject, PREFIX } from './sync/storage'
import { createSync, type SyncStatus } from './sync/sync'

export type Tool = 'move' | 'rotate' | 'drill' | 'edge' | 'screw' | 'dowel' | 'hinge' | 'align'
/** Bei einem Holzteil kann zusätzlich eine seiner Bohrungen oder Fräsungen ausgewählt sein. */
export type Selection = { type: 'part' | 'screw' | 'dowel' | 'hinge'; id: string; holeId?: string; routeId?: string } | null
export type View = '3d' | 'cut' | 'list' | 'material' | 'screws'

const CURRENT = 'makerbench.current'

export function savedProjects(): { id: string; name: string }[] {
  return Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).flatMap((k) => {
    try { const p = parseProject(localStorage.getItem(k)!); return [{ id: p.id, name: p.name }] } catch { return [] }
  }).sort((a, b) => a.name.localeCompare(b.name, 'de'))
}

function loadInitial(): Project {
  try {
    const raw = localStorage.getItem(PREFIX + localStorage.getItem(CURRENT))
    if (raw) return parseProject(raw)
  } catch { /* beschädigt: Beispiel zeigen, der Eintrag selbst bleibt erhalten */ }
  return demoProject()
}

interface State {
  project: Project
  past: Project[]
  future: Project[]
  selection: Selection
  tool: Tool
  view: View
  saveError: boolean
  syncStatus: SyncStatus
  notice: string | null
  /** Warum das letzte Antippen mit einem Werkzeug nichts bewirkt hat */
  toolMiss: string | null
  /** Zweites markiertes Teil: Das ausgewählte wird an diesem ausgerichtet */
  alignTo: string | null
  /** Zuletzt benutzter Fräser, bleibt beim Wechsel zum nächsten Teil eingespannt */
  bit: Pick<Route, 'kind' | 'size' | 'depth'>
  /** Fräsung anlegen oder ändern und auswählen; was nicht aufs Teil passt, wird abgelehnt */
  setRoute: (partId: string, route: Route) => void
  /** Kante im Modell angetippt */
  tapEdge: (partId: string, edge: EdgeKey) => void
  /** Teil zusätzlich markieren bzw. Markierung aufheben */
  mark: (id: string) => void
  swapMarked: () => void
  update: (fn: (p: Project) => Project) => void
  undo: () => void
  redo: () => void
  select: (s: Selection) => void
  setTool: (t: Tool) => void
  setView: (v: View) => void
  open: (p: Project) => void
  openSaved: (id: string) => void
  importText: (text: string) => void
  removeProject: () => void
  openNext: () => void
  patchPart: (id: string, patch: Partial<WoodPart> | { position?: Vec3; rotation?: Vec3; name?: string; bracketId?: string }) => void
  patchScrew: (id: string, patch: Partial<Screw>) => void
  /** Aus einer Schraube oder Bohrung eine Reihe machen */
  createRow: (id: string, span: Span, axis: Axis) => void
  moveHole: (partId: string, holeId: string, u: number, v: number) => void
  editRow: (rowId: string, patch: Partial<Pick<Row, 'count' | 'startGap' | 'endGap' | 'pitch'>>) => void
  splitRow: (rowId: string) => void
  removeRow: (rowId: string) => void
  addWood: (materialId: string) => void
  addBracket: (bracketId: string) => void
  addScrew: (s: Omit<Screw, 'id'>) => void
  addDowel: (s: Omit<Dowel, 'id'>) => void
  patchDowel: (id: string, patch: Partial<Dowel>) => void
  /** Tür angetippt: ganzen Satz Scharniere an die nächstgelegene Kante setzen */
  addHinges: (partId: string, at: Vector3) => void
  patchHinge: (id: string, patch: Partial<Hinge>) => void
  setGlue: (key: string, glued: boolean) => void
  duplicate: () => void
  removeSelected: () => void
  rotate90: (axis: 0 | 1 | 2) => void
  toFloor: () => void
}

export const useStore = create<State>((set, get) => {
  const addPart = (part: Part) => {
    get().update((p) => ({ ...p, parts: [...p.parts, part] }))
    set({ selection: { type: 'part', id: part.id }, tool: 'move', view: '3d', alignTo: null })
  }
  /** Neue Teile vor das bestehende Projekt legen, damit sie nicht darin verschwinden. */
  const freeSpot = (part: Part): Part => {
    const { parts, materials } = get().project
    const own = worldBox(part, materials)
    const front = Math.max(0, ...parts.map((x) => worldBox(x, materials).max.z))
    return { ...part, position: [part.position[0], part.position[1] - own.min.y, Math.round(parts.length ? front + 60 - own.min.z : 0)] }
  }
  const selectedPart = () => {
    const { selection: s, project } = get()
    return s?.type === 'part' ? project.parts.find((x) => x.id === s.id) : undefined
  }

  return {
    project: loadInitial(), past: [], future: [], selection: null, tool: 'move', view: '3d', saveError: false, syncStatus: 'connecting', notice: null, toolMiss: null, alignTo: null, bit: { kind: 'round', size: 5, depth: 5 },
    update: (fn) => set((s) => {
      const next = fn(s.project)
      if (next === s.project) return s
      const project = reflowRows(reanchor(s.project, next))
      return { project, past: [...s.past.slice(-99), s.project], future: [] }
    }),
    undo: () => set((s) => (s.past.length
      ? { project: s.past.at(-1)!, past: s.past.slice(0, -1), future: [s.project, ...s.future] } : s)),
    redo: () => set((s) => (s.future.length
      ? { project: s.future[0], future: s.future.slice(1), past: [...s.past, s.project] } : s)),
    select: (selection) => set({ selection, toolMiss: null, alignTo: null }),
    setTool: (tool) => set({ tool, toolMiss: null, alignTo: null }),
    mark: (id) => {
      const { selection, alignTo } = get()
      const first = selection?.type === 'part' ? selection.id : null
      const pick = (moving: string | null, ref: string | null) =>
        set({ selection: moving ? { type: 'part', id: moving } : null, alignTo: ref, toolMiss: null })
      if (!first) pick(id, null)
      else if (id === first) pick(alignTo, null)
      else if (id === alignTo) pick(first, null)
      else if (!alignTo) pick(first, id)
      // Drittes Teil: Das Bezugsteil bleibt, so lassen sich mehrere Teile nacheinander daran ausrichten
      else pick(id, alignTo)
    },
    swapMarked: () => set((s) => (s.selection?.type === 'part' && s.alignTo
      ? { selection: { type: 'part', id: s.alignTo }, alignTo: s.selection.id } : s)),
    setView: (view) => set({ view }),
    open: (project) => set({ project, past: [], future: [], selection: null, tool: 'move', view: '3d', alignTo: null }),
    openSaved: (id) => {
      const raw = localStorage.getItem(PREFIX + id)
      if (raw) get().open(parseProject(raw))
    },
    importText: (text) => {
      const p = parseProject(text)
      // Nie ein vorhandenes Projekt auf diesem Gerät überschreiben
      const exists = localStorage.getItem(PREFIX + p.id) !== null
      get().open(exists ? { ...p, id: uid(), name: `${p.name} (Import)` } : p)
    },
    removeProject: () => {
      const { id } = get().project
      localStorage.removeItem(PREFIX + id)
      sync.deleted(id)
      get().openNext()
    },
    openNext: () => {
      const next = savedProjects()[0]
      if (next) get().openSaved(next.id)
      else get().open(emptyProject())
    },
    patchPart: (id, patch) => get().update((p) => ({
      ...p, parts: p.parts.map((x) => (x.id === id ? ({ ...x, ...patch } as Part) : x)),
    })),
    // Größe und Querlage gelten für die ganze Reihe
    patchScrew: (id, patch) => get().update((p) => {
      const rowId = p.screws.find((x) => x.id === id)?.row?.id
      return { ...p, screws: p.screws.map((x) => (x.id === id || (rowId && x.row?.id === rowId) ? { ...x, ...patch } : x)) }
    }),
    setRoute: (partId, route) => {
      const { project, patchPart } = get()
      const part = project.parts.find((x) => x.id === partId)
      if (part?.type !== 'wood') return
      const next = withRoute(part, route)
      if (route.size < 0.5 || route.depth < 0.5 || !routesFit(next, dimsOf(part, project.materials))) {
        set({ toolMiss: 'Dafür ist an dieser Kante zu wenig Holz. Ein kleineres Maß wählen.' })
        return
      }
      patchPart(partId, { routes: next.routes })
      const { kind, size, depth } = route
      set({ bit: { kind, size, depth }, selection: { type: 'part', id: partId, routeId: route.id }, toolMiss: null, alignTo: null })
    },
    tapEdge: (partId, edge) => {
      const { project, selection, bit, setRoute, select } = get()
      const part = project.parts.find((x) => x.id === partId)
      if (part?.type !== 'wood') return
      const routes = part.routes ?? [], owner = routes.find((r) => r.edges.includes(edge))
      const active = selection?.id === partId ? routes.find((r) => r.id === selection.routeId) : undefined
      if (active) {
        setRoute(partId, { ...active, edges: owner === active ? active.edges.filter((k) => k !== edge) : [...active.edges, edge] })
      } else if (owner) select({ type: 'part', id: partId, routeId: owner.id })
      else {
        const same = routes.find((r) => r.kind === bit.kind && r.size === bit.size && (r.kind !== 'bevel' || r.depth === bit.depth))
        const route: Route = same ? { ...same, edges: [...same.edges, edge] } : { id: uid(), ...bit, edges: [edge] }
        if (!same) {
          // Der eingespannte Fräser kann für ein dünneres Teil zu groß sein
          const dims = dimsOf(part, project.materials)
          for (const f of ['size', 'depth'] as const) route[f] = Math.min(route[f], maxRoute(withRoute(part, route), dims, route, f))
        }
        setRoute(partId, route)
      }
    },
    createRow: (id, span, axis) => get().update((p) => createRow(p, id, span, axis)),
    moveHole: (partId, holeId, u, v) => get().update((p) => moveHole(p, partId, holeId, u, v)),
    editRow: (rowId, patch) => {
      get().update((p) => editRow(p, rowId, patch))
      // Bei kleinerer Anzahl kann das ausgewählte Element weggefallen sein
      const { selection: sel, project } = get()
      if (!sel) return
      if (sel.type === 'part') {
        const part = project.parts.find((x) => x.id === sel.id)
        if (!sel.holeId || part?.type !== 'wood' || part.holes.some((h) => h.id === sel.holeId)) return
        set({ selection: { ...sel, holeId: part.holes.findLast((h) => h.row?.id === rowId)?.id } })
        return
      }
      const items: (Screw | Dowel | Hinge)[] = { screw: project.screws, dowel: project.dowels, hinge: project.hinges }[sel.type]
      if (items.some((x) => x.id === sel.id)) return
      const last = items.findLast((x) => x.row?.id === rowId)
      set({ selection: last ? { type: sel.type, id: last.id } : null })
    },
    splitRow: (rowId) => get().update((p) => splitRow(p, rowId)),
    removeRow: (rowId) => {
      get().update((p) => removeRow(p, rowId))
      const { selection: sel, project } = get()
      if (sel && sel.type !== 'part' && ![...project.screws, ...project.dowels, ...project.hinges].some((x) => x.id === sel.id)) set({ selection: null })
    },
    addWood: (materialId) => {
      const m = get().project.materials.find((x) => x.id === materialId)!
      addPart(freeSpot(newWood({
        name: m.kind === 'beam' ? 'Leiste' : 'Platte', materialId, length: m.kind === 'beam' ? 500 : 600, width: m.kind === 'beam' ? 0 : 300,
      })))
    },
    addBracket: (bracketId) => addPart(freeSpot({
      id: uid(), type: 'bracket', name: brackets.find((b) => b.id === bracketId)!.name, bracketId, position: [0, 0, 0], rotation: [0, 0, 0],
    })),
    addScrew: (s) => {
      const screw = { ...s, id: uid() }
      get().update((p) => ({ ...p, screws: [...p.screws, screw] }))
      set({ selection: { type: 'screw', id: screw.id } })
    },
    addDowel: (s) => {
      const dowel = { ...s, id: uid() }
      get().update((p) => ({ ...p, dowels: [...p.dowels, dowel] }))
      set({ selection: { type: 'dowel', id: dowel.id }, toolMiss: null })
    },
    patchDowel: (id, patch) => get().update((p) => {
      const rowId = p.dowels.find((x) => x.id === id)?.row?.id
      return { ...p, dowels: p.dowels.map((x) => (x.id === id || (rowId && x.row?.id === rowId) ? { ...x, ...patch } : x)) }
    }),
    addHinges: (partId, at) => {
      const { project, update } = get()
      const part = project.parts.find((x) => x.id === partId)
      const side = part?.type === 'wood' ? hingeSideAt(project, part, at) : null
      const { kind, mount } = project.hinges.at(-1) ?? { kind: 'cup', mount: 'outside' }
      const made = side && addHingeSet(project, partId, side, { kind, mount })
      if (!made) {
        set({ toolMiss: 'An den Kanten dieses Teils liegt kein Korpus an. Auf die Tür oder Klappe tippen, nahe an der Seite mit den Scharnieren.' })
        return
      }
      update(() => made.project)
      set({ selection: { type: 'hinge', id: made.id }, toolMiss: null })
    },
    patchHinge: (id, patch) => get().update((p) => {
      const rowId = p.hinges.find((x) => x.id === id)?.row?.id
      return { ...p, hinges: p.hinges.map((x) => (x.id === id || (rowId && x.row?.id === rowId) ? { ...x, ...patch } : x)) }
    }),
    setGlue: (key, glued) => get().update((p) => ({ ...p, glue: { ...p.glue, [key]: glued } })),
    duplicate: () => {
      const part = selectedPart()
      if (!part) return
      const copy = structuredClone(part)
      copy.id = uid()
      if (copy.type === 'wood') {
        for (const x of copy.routes ?? []) x.id = uid()
        const rowIds = new Map<string, string>()
        for (const h of copy.holes) {
          h.id = uid()
          if (!h.row) continue
          if (!rowIds.has(h.row.id)) rowIds.set(h.row.id, uid())
          h.row.id = rowIds.get(h.row.id)!
        }
      }
      addPart(freeSpot(copy))
    },
    removeSelected: () => {
      const { selection: s } = get()
      if (!s) return
      const owner = selectedPart()
      const hole = owner?.type === 'wood' ? owner.holes.find((h) => h.id === s.holeId) : undefined
      if (owner?.type === 'wood' && hole) {
        get().patchPart(owner.id, { holes: owner.holes.filter((h) => (hole.row ? h.row?.id !== hole.row.id : h !== hole)) })
        set({ selection: { type: 'part', id: owner.id } })
        return
      }
      if (owner?.type === 'wood' && owner.routes?.some((x) => x.id === s.routeId)) {
        get().patchPart(owner.id, { routes: owner.routes.filter((x) => x.id !== s.routeId) })
        set({ selection: { type: 'part', id: owner.id } })
        return
      }
      get().update((p) => {
        if (s.type === 'screw') return { ...p, screws: p.screws.filter((x) => x.id !== s.id) }
        if (s.type === 'dowel') return { ...p, dowels: p.dowels.filter((x) => x.id !== s.id) }
        if (s.type === 'hinge') return { ...p, hinges: p.hinges.filter((x) => x.id !== s.id) }
        return removePart(p, s.id)
      })
      set({ selection: null })
    },
    rotate90: (axis) => {
      const part = selectedPart()
      if (!part) return
      const turn = new Quaternion().setFromAxisAngle(new Vector3().setComponent(axis, 1), Math.PI / 2)
      get().patchPart(part.id, { rotation: eulerDeg(turn.multiply(quatOf(part.rotation))) })
    },
    toFloor: () => {
      const part = selectedPart()
      if (!part) return
      const { min } = worldBox(part, get().project.materials)
      get().patchPart(part.id, { position: [part.position[0], part.position[1] - min.y, part.position[2]] })
    },
  }
})

/** Beim Übernehmen fremder Änderungen liegt der Stand schon im Speicher und gilt nicht als eigene Änderung. */
let applying = false
function apply(state: Partial<State>) {
  applying = true
  try { useStore.setState(state) } finally { applying = false }
}

const sync = createSync({
  storage: localStorage,
  onStatus: (syncStatus) => { if (useStore.getState().syncStatus !== syncStatus) useStore.setState({ syncStatus }) },
  onApplied: (project) => {
    const s = useStore.getState()
    // Bleibt per „Rückgängig“ umkehrbar
    if (s.project.id === project.id) apply({ project, past: [...s.past.slice(-99), s.project], future: [] })
  },
  onRemoved: (id) => {
    const s = useStore.getState()
    if (s.project.id !== id) return
    s.openNext()
    useStore.setState({ notice: `„${s.project.name}“ wurde auf einem anderen Gerät gelöscht.` })
  },
  onForked: (id, copy) => {
    const s = useStore.getState()
    const notice = `„${s.project.id === id ? s.project.name : copy.name}“ wurde auf zwei Geräten gleichzeitig geändert. Beide Fassungen sind im Projektmenü; deine heißt jetzt „${copy.name}“.`
    if (s.project.id !== id) { useStore.setState({ notice }); return }
    const own = (p: Project) => ({ ...p, id: copy.id, name: copy.name })
    localStorage.setItem(CURRENT, copy.id)
    apply({ project: copy, past: s.past.map(own), future: s.future.map(own), notice })
  },
  onReady: (latest) => {
    // Neues Gerät zeigt nur das ungespeicherte Beispiel: gleich das letzte Projekt öffnen
    const s = useStore.getState()
    if (latest && localStorage.getItem(PREFIX + s.project.id) === null) s.openSaved(latest)
  },
})

function save(project: Project) {
  let saveError = false
  try {
    const text = JSON.stringify(project)
    localStorage.setItem(CURRENT, project.id)
    if (localStorage.getItem(PREFIX + project.id) !== text) {
      localStorage.setItem(PREFIX + project.id, text)
      sync.changed(project.id)
    }
  } catch { saveError = true }
  if (useStore.getState().saveError !== saveError) useStore.setState({ saveError })
}
useStore.subscribe((s, prev) => { if (s.project !== prev.project && !applying) save(s.project) })

// Zweiter Tab im selben Browser
window.addEventListener('storage', (e) => {
  const s = useStore.getState()
  if (e.key !== PREFIX + s.project.id || !e.newValue) return
  try { apply({ project: parseProject(e.newValue), past: [...s.past.slice(-99), s.project], future: [] }) } catch { /* unlesbar: eigenen Stand behalten */ }
})
sync.start()
