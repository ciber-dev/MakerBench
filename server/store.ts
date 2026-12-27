import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Gelöschte Projekte bleiben als Datei erhalten, damit andere Geräte die Löschung mitbekommen. */
export interface Entry { rev: number; updatedAt: string; deleted: boolean; project: { id: string; name: string } }

export const ID = /^[a-z0-9]{1,40}$/i

/** Projektordner. Alles läuft synchron: zwischen Lesen und Schreiben kommt keine andere Anfrage dazwischen. */
export function openStore(dir: string) {
  mkdirSync(dir, { recursive: true })
  const listeners = new Set<(id: string, rev: number) => void>()
  const file = (id: string) => join(dir, `${id}.json`)

  const read = (id: string): Entry | null => {
    let text: string
    try { text = readFileSync(file(id), 'utf8') } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    }
    return JSON.parse(text) as Entry
  }

  return {
    read,
    list: (): (Entry & { id: string })[] => readdirSync(dir).filter((f) => f.endsWith('.json') && ID.test(f.slice(0, -5))).flatMap((f) => {
      try { return [{ id: f.slice(0, -5), ...read(f.slice(0, -5))! }] } catch (e) { console.error(`MakerBench: ${f} ist nicht lesbar`, e); return [] }
    }),
    /** Schreibt die nächste Fassung und meldet sie allen Geräten; gibt ihre Nummer zurück. */
    write: (id: string, project: Entry['project'], deleted = false): number => {
      const rev = (read(id)?.rev ?? 0) + 1
      const entry: Entry = { rev, updatedAt: new Date().toISOString(), deleted, project }
      // Erst daneben schreiben, dann umbenennen: ein Absturz hinterlässt nie eine halbe Datei
      writeFileSync(`${file(id)}.tmp`, JSON.stringify(entry))
      renameSync(`${file(id)}.tmp`, file(id))
      for (const l of listeners) l(id, rev)
      return rev
    },
    onWrite: (l: (id: string, rev: number) => void) => { listeners.add(l) },
  }
}

export type Store = ReturnType<typeof openStore>
