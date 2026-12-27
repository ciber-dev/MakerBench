import { hardware, positions } from '../model/lists'
import { analyseScrew, screwLabel } from '../model/screws'
import { faceFrame, sawSetting } from '../model/geometry'
import { edgesText, routeText } from '../model/edges'
import { holeGroups } from '../model/rows'
import { boresOf, glueJoints, type Bore } from '../model/joints'
import type { EndCut, Face, WoodPart } from '../model/types'
import { useStore } from '../store'
import { FACES } from './Inspector'
import { nf } from './fields'

const cutText = (c: EndCut) => {
  const s = sawSetting(c)
  if (!s.miter && !s.tilt) return 'gerade'
  return [s.miter && `Gehrung ${nf(s.miter)}°`, s.tilt && `Blatt ${nf(s.tilt)}° geneigt`].filter(Boolean).join(', ')
}

/** Stehen die Schrägen beider Enden gegeneinander (Bilderrahmen) oder laufen sie parallel? */
const relation = (a: number, b: number) => (a && b ? (a * b > 0 ? 'gegenläufig' : 'parallel') : '')
const shape = ({ start, end }: { start: EndCut; end: EndCut }) => {
  const m = relation(start.miter, end.miter), b = relation(start.bevel, end.bevel)
  return [m && (b ? `Gehrung ${m}` : m), b && (m ? `Neigung ${b}` : b)].filter(Boolean).join(', ') || '–'
}

interface DrillLine { face: Face; u: number; v: number; d: number; depth: number | null; countersink: number; purpose: string; slanted: boolean; rowKey?: string }

/** Gleichmäßige Lochreihen in einer Zeile zusammenfassen; lückenhafte einzeln aufführen. */
function drillRows(part: WoodPart, bores: Bore[]) {
  const all: DrillLine[] = [
    ...holeGroups(part).flatMap((g) => g.members.map((h) => ({ ...h, purpose: g.title, slanted: false, rowKey: h.row?.id }))),
    ...bores.map((b) => ({ ...b, countersink: 0, purpose: b.purpose ?? 'Dübel' })),
  ]
  const seen = new Set<string>()
  return all.flatMap((h): { hole: DrillLine; count: number; step: number; along?: 'u' | 'v' }[] => {
    const single = [{ hole: h, count: 1, step: 0 }]
    if (!h.rowKey) return single
    const members = all.filter((x) => x.rowKey === h.rowKey && x.face === h.face)
    const along = members.some((x) => x.u !== h.u) ? 'u' : 'v', cross = along === 'u' ? 'v' : 'u'
    const at = members.map((x) => x[along]).sort((a, b) => a - b), step = at[1] - at[0]
    const even = members.length > 1 && members.every((x) => x[cross] === h[cross] && x.depth === h.depth)
      && at.every((x, i) => Math.abs(x - at[0] - i * ((at.at(-1)! - at[0]) / (at.length - 1))) < 0.2)
    if (!even) return single
    if (seen.has(h.rowKey + h.face)) return []
    seen.add(h.rowKey + h.face)
    return [{ hole: { ...h, [along]: at[0] }, count: members.length, step, along }]
  })
}

export function Lists() {
  const project = useStore((s) => s.project)
  const pos = positions(project)
  const hw = hardware(project)
  const bores = boresOf(project)
  const drill = pos.map((p) => ({ ...p, rows: drillRows(p.parts[0], bores.get(p.parts[0].id) ?? []) })).filter((p) => p.rows.length)
  const routed = pos.flatMap((p) => (p.parts[0].routes ?? []).filter((r) => r.edges.length).map((route) => ({ ...p, route })))
  const glue = glueJoints(project).filter((j) => j.glued)
  const glueArea = glue.reduce((n, j) => n + j.area, 0)
  const pre = new Map<string, number>()
  for (const s of project.screws) {
    const { advice, effective, basePart } = analyseScrew(project, s)
    if (!basePart || !advice.pilot) continue
    const key = `${screwLabel(effective)}: ${nf(advice.pilot)} mm vorbohren${advice.clearance ? `, oberes Teil ${nf(advice.clearance)} mm` : ''}`
    pre.set(key, (pre.get(key) ?? 0) + 1)
  }
  return (
    <main className="page">
      <div className="pagehead"><div><h1>Stückliste</h1><p>{project.name}</p></div>
        <button className="noprint" onClick={() => window.print()}>Drucken / PDF</button></div>
      {pos.length === 0 ? <p className="empty">Noch keine Teile geplant.</p> : (
        <div className="scroll"><table>
          <thead><tr><th>Pos.</th><th>Stück</th><th>Bezeichnung</th><th>Material</th><th>Länge × Breite × Dicke</th><th>Anfang</th><th>Ende</th><th>Schrägen</th></tr></thead>
          <tbody>{pos.map((p) => (
            <tr key={p.pos}>
              <td><b>{p.pos}</b></td><td>{p.parts.length}</td>
              <td>{[...new Set(p.parts.map((x) => x.name))].join(', ')}</td><td>{p.material.name}</td>
              <td>{nf(p.dims.l)} × {nf(p.dims.w)} × {nf(p.dims.t)} mm</td>
              <td>{cutText(p.parts[0].start)}</td><td>{cutText(p.parts[0].end)}</td><td>{shape(p.parts[0])}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {drill.length > 0 && <>
        <h2>Bohrungen</h2>
        <div className="scroll"><table>
          <thead><tr><th>Pos.</th><th>Löcher je Teil</th><th>Fläche</th><th>Maße</th><th>Bezeichnung</th><th>Ø</th><th>Tiefe</th><th>Senkung</th></tr></thead>
          <tbody>{drill.flatMap((p) => p.rows.map(({ hole: h, count, step, along }, i) => {
            const f = faceFrame(h.face, p.dims)
            const uFrom = h.face === 'start' || h.face === 'end' ? 'von Hinterkante' : 'vom Anfang'
            const vFrom = h.face === 'top' || h.face === 'bottom' ? 'von Hinterkante' : 'von Unterseite'
            const at = (key: 'u' | 'v', from: string) => (along === key
              ? `erstes Loch ${nf(h[key])} mm ${from}, dann alle ${nf(step)} mm` : `${nf(h[key])} mm ${from}`)
            return (
              <tr key={`${p.pos}-${i}`}>
                <td><b>{p.pos}</b></td><td>{count}</td><td>{FACES.find(([k]) => k === h.face)![1]}</td>
                <td>{at('u', uFrom)}; {at('v', vFrom)}{h.slanted && ' (auf der Schnittfläche gemessen, rechtwinklig dazu bohren)'}</td>
                <td>{h.purpose}</td>
                <td>{nf(h.d)} mm</td><td>{h.depth === null ? `durch (${nf(f.through)} mm)` : `${nf(h.depth)} mm`}</td>
                <td>{h.countersink > h.d ? `${nf(h.countersink)} mm` : '–'}</td>
              </tr>
            )
          }))}</tbody>
        </table></div>
      </>}
      {routed.length > 0 && <>
        <h2>Kanten fräsen</h2>
        <div className="scroll"><table>
          <thead><tr><th>Pos.</th><th>Stück</th><th>Bezeichnung</th><th>Profil</th><th>Kanten</th></tr></thead>
          <tbody>{routed.map(({ pos, parts, route }) => (
            <tr key={route.id}><td><b>{pos}</b></td><td>{parts.length}</td><td>{[...new Set(parts.map((x) => x.name))].join(', ')}</td><td>{routeText(route)}</td><td>{edgesText(route.edges)}</td></tr>
          ))}</tbody>
        </table></div>
      </>}
      {glue.length > 0 && <>
        <h2>Leimen</h2>
        <div className="scroll"><table>
          <thead><tr><th>Verbindung</th><th>Fläche</th><th>Dübel</th><th>Hinweis</th></tr></thead>
          <tbody>{glue.map((j) => (
            <tr key={j.key}><td>{j.a.name} + {j.b.name}</td><td>{nf(j.area / 100)} cm²</td><td>{j.dowels || '–'}</td><td>{j.hints.join(' ')}</td></tr>
          ))}</tbody>
        </table></div>
        <p className="hint">Zusammen {nf(glueArea / 100)} cm², dafür reichen etwa {Math.max(5, Math.ceil((glueArea / 1e6) * 200 / 5) * 5)} g Holzleim. Verbindungen bis zum Abbinden pressen; Zeit laut Leimpackung.</p>
      </>}
      <div className="columns">
        <div>
          <h2>Beschläge und Schrauben</h2>
          {hw.brackets.length + hw.hinges.length + hw.dowels.length + hw.screws.length === 0 ? <p className="empty">Keine geplant.</p> : (
            <ul className="shopping">{[...hw.brackets, ...hw.hinges, ...hw.dowels, ...hw.screws].map(([n, c]) => <li key={n}><b>{c}×</b> {n}</li>)}</ul>
          )}
        </div>
        {pre.size > 0 && <div>
          <h2>Vorbohren</h2>
          <ul className="shopping">{[...pre].map(([n, c]) => <li key={n}><b>{c}×</b> {n}</li>)}</ul>
        </div>}
      </div>
    </main>
  )
}
