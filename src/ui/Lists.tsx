import { hardware, positions } from '../model/lists'
import { analyseScrew, screwLabel } from '../model/screws'
import { faceFrame, sawSetting } from '../model/geometry'
import type { EndCut } from '../model/types'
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

export function Lists() {
  const project = useStore((s) => s.project)
  const pos = positions(project)
  const hw = hardware(project)
  const drill = pos.filter((p) => p.parts[0].holes.length)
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
          <thead><tr><th>Pos.</th><th>Fläche</th><th>Maße</th><th>Ø</th><th>Tiefe</th><th>Senkung</th></tr></thead>
          <tbody>{drill.flatMap((p) => p.parts[0].holes.map((h) => {
            const f = faceFrame(h.face, p.dims)
            const side = h.face === 'start' || h.face === 'end'
            return (
              <tr key={h.id}>
                <td><b>{p.pos}</b></td><td>{FACES.find(([k]) => k === h.face)![1]}</td>
                <td>{nf(h.u)} mm {side ? 'von Hinterkante' : 'vom Anfang'}, {nf(h.v)} mm {h.face === 'top' || h.face === 'bottom' ? 'von Hinterkante' : 'von Unterseite'}</td>
                <td>{nf(h.d)} mm</td><td>{h.depth === null ? `durch (${nf(f.through)} mm)` : `${nf(h.depth)} mm`}</td>
                <td>{h.countersink > h.d ? `${nf(h.countersink)} mm` : '–'}</td>
              </tr>
            )
          }))}</tbody>
        </table></div>
      </>}
      <div className="columns">
        <div>
          <h2>Beschläge und Schrauben</h2>
          {hw.brackets.length + hw.screws.length === 0 ? <p className="empty">Keine geplant.</p> : (
            <ul className="shopping">{[...hw.brackets, ...hw.screws].map(([n, c]) => <li key={n}><b>{c}×</b> {n}</li>)}</ul>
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
