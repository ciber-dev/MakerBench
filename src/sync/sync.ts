import { uid, type Project } from '../model/types'
import { parseProject, PREFIX } from './storage'

/**
 * Abgleich zwischen Gerät und Server. Das Gerät arbeitet immer mit seiner lokalen Kopie;
 * je Projekt merkt es sich die zuletzt abgeglichene Serverfassung (rev) und ob es seither geändert wurde.
 */
interface Meta { rev: number; dirty: boolean; deleted?: boolean }
interface Remote { id: string; rev: number; updatedAt: string; deleted: boolean }
export type SyncStatus = 'connecting' | 'pending' | 'synced' | 'offline'

export interface SyncOptions {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>
  base?: string
  onStatus: (s: SyncStatus) => void
  /** Neue Fassung vom Server liegt lokal vor. */
  onApplied: (p: Project) => void
  onRemoved: (id: string) => void
  /** Beide Seiten hatten Änderungen: die lokale Fassung lebt als eigenes Projekt weiter. */
  onForked: (id: string, copy: Project) => void
  /** Nach dem ersten erfolgreichen Abgleich: zuletzt bearbeitetes Projekt auf dem Server. */
  onReady: (latest: string | null) => void
}

const META = 'makerbench.sync.'

export function createSync(o: SyncOptions) {
  const { storage } = o
  const url = (id = '') => `${o.base ?? ''}/api/projects${id && `/${id}`}`
  const getMeta = (id: string): Meta | null => {
    try { return JSON.parse(storage.getItem(META + id) ?? 'null') } catch { return null }
  }
  const setMeta = (id: string, m: Meta) => storage.setItem(META + id, JSON.stringify(m))
  const ids = (prefix: string) => Array.from({ length: storage.length }, (_, i) => storage.key(i)!)
    .filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length))

  async function request(method: string, target: string, body?: unknown) {
    const res = await fetch(target, {
      method, cache: 'no-store', signal: AbortSignal.timeout(10_000),
      ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    })
    if (!res.headers.get('content-type')?.includes('application/json')) throw new Error('Kein MakerBench-Server')
    if (!res.ok && res.status !== 409) throw new Error(`Server antwortet mit ${res.status}`)
    return { conflict: res.status === 409, data: await res.json() }
  }

  let again = false
  let status: SyncStatus = 'connecting'
  const report = (s: SyncStatus) => { status = s; o.onStatus(s) }

  async function push(id: string, text: string, baseRev: number) {
    const { conflict, data } = await request('PUT', url(id), { baseRev, project: JSON.parse(text) })
    if (conflict) { again = true; return }
    // Während der Übertragung kann weitergearbeitet oder gelöscht worden sein
    const now = getMeta(id), dirty = storage.getItem(PREFIX + id) !== text
    setMeta(id, now?.deleted ? { rev: data.rev, dirty: true, deleted: true } : { rev: data.rev, dirty })
    if (dirty) again = true
  }

  function fork(id: string, text: string) {
    const original = parseProject(text)
    const copy: Project = { ...original, id: uid(), name: `${original.name} (Kopie ${new Date().toLocaleString('de', { dateStyle: 'short', timeStyle: 'short' })})` }
    storage.setItem(PREFIX + copy.id, JSON.stringify(copy))
    setMeta(copy.id, { rev: 0, dirty: true })
    again = true
    o.onForked(id, copy)
  }

  /** Serverfassung holen; lokale Änderungen werden dabei nie verworfen. */
  async function pull(id: string) {
    const { data } = await request('GET', url(id))
    const incoming = JSON.stringify(data.project)
    const project = parseProject(incoming)
    const meta = getMeta(id), local = storage.getItem(PREFIX + id)
    if (meta?.deleted) { again = true; return }
    if (local !== null && local !== incoming && (meta?.dirty ?? true)) fork(id, local)
    storage.setItem(PREFIX + id, incoming)
    setMeta(id, { rev: data.rev, dirty: false })
    if (local !== incoming) o.onApplied(project)
  }

  async function reconcile(id: string, remote: Remote | undefined) {
    const meta = getMeta(id), local = storage.getItem(PREFIX + id)
    if (meta?.deleted) {
      if (remote && !remote.deleted) {
        const { conflict } = await request('DELETE', url(id), { baseRev: meta.rev })
        // Woanders inzwischen geändert: dann bleibt das Projekt erhalten
        if (conflict) again = true
      }
      if (getMeta(id)?.deleted) storage.removeItem(META + id)
      return
    }
    if (local === null) {
      if (remote && !remote.deleted) await pull(id)
      return
    }
    const { rev, dirty } = meta ?? { rev: 0, dirty: true }
    if (!remote) return push(id, local, 0)
    if (remote.deleted) {
      if (dirty) fork(id, local)
      storage.removeItem(PREFIX + id)
      storage.removeItem(META + id)
      if (!dirty) o.onRemoved(id)
      return
    }
    if (remote.rev !== rev) return pull(id)
    if (dirty) return push(id, local, rev)
  }

  let running: Promise<void> | null = null
  let ready = false

  async function run() {
    let rounds = 0
    try {
      do {
        again = false
        const list = (await request('GET', url())).data as Remote[]
        const remote = new Map(list.map((r) => [r.id, r]))
        for (const id of new Set([...ids(PREFIX), ...ids(META), ...remote.keys()])) {
          try { await reconcile(id, remote.get(id)) } catch (e) {
            // Verbindungsfehler beenden den Lauf, ein einzelnes defektes Projekt nicht
            if (e instanceof TypeError || (e as Error).name === 'TimeoutError') throw e
            console.error(`Abgleich von ${id} fehlgeschlagen`, e)
          }
        }
        if (!ready) {
          ready = true
          o.onReady(list.filter((r) => !r.deleted).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.id ?? null)
        }
      } while (again && ++rounds < 5)
      report(ids(META).some((id) => getMeta(id)?.dirty) ? 'pending' : 'synced')
    } catch { report('offline') }
  }

  /** Läufe nie parallel; Anstöße während eines Laufs lösen genau eine weitere Runde aus. */
  function sync(): Promise<void> {
    if (running) { again = true; return running }
    running = run().finally(() => { running = null })
    return running
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const soon = () => { if (status === 'synced') report('pending'); clearTimeout(timer); timer = setTimeout(sync, 400) }

  return {
    sync,
    changed(id: string) {
      const m = getMeta(id)
      setMeta(id, { rev: m && !m.deleted ? m.rev : 0, dirty: true })
      soon()
    },
    deleted(id: string) {
      const m = getMeta(id)
      // Auch ohne bekannte Serverfassung merken: die Übertragung könnte gerade laufen
      setMeta(id, { rev: m?.rev ?? 0, dirty: true, deleted: true })
      soon()
    },
    start() {
      let events: EventSource | null = null
      const connect = () => {
        if (events && events.readyState !== EventSource.CLOSED) return
        events = new EventSource(`${o.base ?? ''}/api/events`)
        events.onopen = events.onmessage = () => void sync()
        events.onerror = () => report('offline')
      }
      const wake = () => { if (document.visibilityState === 'visible') { connect(); void sync() } }
      connect()
      void sync()
      // Tablets kappen Verbindungen im Ruhezustand oft unbemerkt
      document.addEventListener('visibilitychange', wake)
      window.addEventListener('online', wake)
      setInterval(wake, 20_000)
    },
  }
}
