import { lchownSync, lstatSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// In Docker startet der Server als root, damit ein Ordner der NAS unabhängig von seinem Besitzer funktioniert.
// Er übergibt den Ordner an PUID:PGID und gibt root ab, bevor er Projekte liest.

/** Ändert den Besitzer von `dir` samt Inhalt, aber nur wo er abweicht. Folgt keinen Links. */
export function handOver(dir: string, uid: number, gid: number, chown: typeof lchownSync = lchownSync) {
  const visit = (path: string) => {
    const s = lstatSync(path)
    if (s.uid !== uid || s.gid !== gid) chown(path, uid, gid)
    if (s.isDirectory()) for (const name of readdirSync(path)) visit(join(path, name))
  }
  mkdirSync(dir, { recursive: true })
  visit(dir)
}

const parseId = (name: string, value: string) => {
  if (!/^\d+$/.test(value)) throw new Error(`${name} muss eine Zahl sein, nicht „${value}“.`)
  return Number(value)
}

/** Wirkt nur als root und mit gesetzter PUID (setzt das Docker-Image). */
export function dropRoot(dir: string, env: NodeJS.ProcessEnv = process.env) {
  if (process.getuid?.() !== 0 || env.PUID === undefined) return
  const uid = parseId('PUID', env.PUID), gid = parseId('PGID', env.PGID ?? env.PUID)
  if (uid === 0) return
  // Netzlaufwerke verbieten den Besitzerwechsel mitunter, sind aber trotzdem beschreibbar: das prüft main.ts danach
  try { handOver(dir, uid, gid) } catch (e) { console.warn(`Besitzer von ${dir} lässt sich nicht ändern:`, e) }
  process.setgroups!([gid])
  process.setgid!(gid)
  process.setuid!(uid)
}
