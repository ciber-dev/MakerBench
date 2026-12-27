import type { Project } from '../model/types'

export const PREFIX = 'makerbench.project.'

export function parseProject(text: string): Project {
  const p = JSON.parse(text) as Project
  const ok = p && p.version === 1 && typeof p.name === 'string' && typeof p.id === 'string'
    && [p.parts, p.screws, p.materials].every(Array.isArray)
    && p.parts.every((x) => [...x.position, ...x.rotation].every(Number.isFinite) && (x.type === 'bracket' || (x.start && x.end && Array.isArray(x.holes))))
    && p.materials.every((m) => Array.isArray(m.stocks))
  if (!ok) throw new Error('Das ist keine gültige MakerBench-Datei.')
  // Projekte aus älteren Versionen kennen Dübel, Scharniere und Leim noch nicht
  return { ...p, dowels: p.dowels ?? [], hinges: p.hinges ?? [], glue: p.glue ?? {} }
}
