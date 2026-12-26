import { create } from 'zustand'
import { brackets } from './model/catalog'
import { demoProject, emptyProject, newWood } from './model/demo'
import { quatOf, eulerDeg, worldBox } from './model/geometry'
import { uid, type Part, type Project, type Screw, type Vec3, type WoodPart } from './model/types'
import { Quaternion, Vector3 } from 'three'
import { parseProject, PREFIX } from './sync/storage'
import { createSync, type SyncStatus } from './sync/sync'

export type Tool = 'move' | 'rotate' | 'drill' | 'screw'
export type Selection = { type: 'part' | 'screw'; id: string } | null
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
  addWood: (materialId: string) => void
  addBracket: (bracketId: string) => void
  addScrew: (s: Omit<Screw, 'id'>) => void
  duplicate: () => void
  removeSelected: () => void
  rotate90: (axis: 0 | 1 | 2) => void
  toFloor: () => void
}

export const useStore = create<State>((set, get) => {
  const addPart = (part: Part) => {
    get().update((p) => ({ ...p, parts: [...p.parts, part] }))
    set({ selection: { type: 'part', id: part.id }, tool: 'move', view: '3d' })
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
    project: loadInitial(), past: [], future: [], selection: null, tool: 'move', view: '3d', saveError: false, syncStatus: 'connecting', notice: null,
    update: (fn) => set((s) => {
      const project = fn(s.project)
      return project === s.project ? s : { project, past: [...s.past.slice(-99), s.project], future: [] }
    }),
    undo: () => set((s) => (s.past.length
      ? { project: s.past.at(-1)!, past: s.past.slice(0, -1), future: [s.project, ...s.future] } : s)),
    redo: () => set((s) => (s.future.length
      ? { project: s.future[0], future: s.future.slice(1), past: [...s.past, s.project] } : s)),
    select: (selection) => set({ selection }),
    setTool: (tool) => set({ tool }),
    setView: (view) => set({ view }),
    open: (project) => set({ project, past: [], future: [], selection: null, tool: 'move', view: '3d' }),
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
    patchScrew: (id, patch) => get().update((p) => ({ ...p, screws: p.screws.map((x) => (x.id === id ? { ...x, ...patch } : x)) })),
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
    duplicate: () => {
      const part = selectedPart()
      if (!part) return
      const copy = structuredClone(part)
      copy.id = uid()
      if (copy.type === 'wood') copy.holes.forEach((h) => (h.id = uid()))
      addPart(freeSpot(copy))
    },
    removeSelected: () => {
      const { selection: s } = get()
      if (!s) return
      get().update((p) => (s.type === 'screw'
        ? { ...p, screws: p.screws.filter((x) => x.id !== s.id) }
        : { ...p, parts: p.parts.filter((x) => x.id !== s.id), screws: p.screws.filter((x) => x.partId !== s.id) }))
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
