import { bracketById, brackets } from '../model/catalog'
import { cutsFit, dimsOf, faceFrame, MAX_ANGLE, sawSetting } from '../model/geometry'
import { analyseScrew, materialOf, SCREW_SIZES, screwLabel, type Advice } from '../model/screws'
import type { BracketPart, EndCut, Face, Hole, Screw, Vec3, WoodPart } from '../model/types'
import { useStore } from '../store'
import { Choice, nf, Num, Section, Text } from './fields'

export const FACES: [Face, string][] = [
  ['top', 'Oberseite'], ['bottom', 'Unterseite'], ['front', 'Kante vorne'], ['back', 'Kante hinten'], ['start', 'Stirnseite Anfang'], ['end', 'Stirnseite Ende'],
]

export function AdviceView({ advice }: { advice: Advice }) {
  return (
    <>
      {advice.warnings.map((w) => <p key={w} className="warn">{w}</p>)}
      {advice.notes.length > 0 && <ul className="notes">{advice.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
    </>
  )
}

function Placement({ part }: { part: WoodPart | BracketPart }) {
  const { patchPart, rotate90, toFloor } = useStore.getState()
  const set = (key: 'position' | 'rotation', i: number, n: number) =>
    patchPart(part.id, { [key]: part[key].map((v, k) => (k === i ? n : v)) as Vec3 })
  return (
    <Section title="Lage">
      <div className="row3">
        {['X', 'Y (Höhe)', 'Z'].map((l, i) => <Num key={l} label={l} value={part.position[i]} onChange={(n) => set('position', i, n)} />)}
      </div>
      <div className="row3">
        {['Drehung X', 'Drehung Y', 'Drehung Z'].map((l, i) => <Num key={l} label={l} unit="°" value={part.rotation[i]} onChange={(n) => set('rotation', i, n)} />)}
      </div>
      <div className="buttons">
        <button onClick={() => rotate90(0)}>90° um X</button>
        <button onClick={() => rotate90(1)}>90° um Y</button>
        <button onClick={() => rotate90(2)}>90° um Z</button>
        <button onClick={toFloor}>Auf den Boden</button>
      </div>
    </Section>
  )
}

function WoodInspector({ part }: { part: WoodPart }) {
  const project = useStore((s) => s.project)
  const patchPart = useStore((s) => s.patchPart)
  const material = materialOf(part, project.materials)
  const dims = dimsOf(part, project.materials)
  /** Änderungen, die keinen gültigen Körper ergeben, werden nicht übernommen. */
  const patch = (p: Partial<WoodPart>) => {
    const next = { ...part, ...p }
    if (cutsFit(next, dimsOf(next, project.materials))) patchPart(part.id, p)
    else alert('Das Teil ist zu kurz für diese Schnitte: Die beiden Enden würden sich treffen.')
  }
  const setHole = (id: string, h: Partial<Hole>) => patchPart(part.id, { holes: part.holes.map((x) => (x.id === id ? { ...x, ...h } : x)) })

  const end = (key: 'start' | 'end', title: string) => {
    const c: EndCut = part[key]
    const set = (e: Partial<EndCut>) => patch({ [key]: { ...c, ...e } })
    const saw = sawSetting(c)
    return (
      <div className="card" key={key}>
        <b>{title}</b>
        <div className="row2">
          <Num label="Gehrung (Breite)" unit="°" min={-MAX_ANGLE} max={MAX_ANGLE} value={c.miter} onChange={(miter) => set({ miter })} />
          <Num label="Neigung (Dicke)" unit="°" min={-MAX_ANGLE} max={MAX_ANGLE} value={c.bevel} onChange={(bevel) => set({ bevel })} />
        </div>
        <div className="buttons">
          <button onClick={() => patch({ [key]: { miter: 0, bevel: 0 } })}>Gerade</button>
          <button onClick={() => set({ miter: 45 })}>45°</button>
          <button disabled={!c.miter && !c.bevel} onClick={() => set({ miter: -c.miter + 0, bevel: -c.bevel + 0 })}>Seite wechseln</button>
        </div>
        {c.miter !== 0 && c.bevel !== 0 && <p className="hint">Säge: Gehrung {nf(saw.miter)}°, Blatt {nf(saw.tilt)}° neigen</p>}
      </div>
    )
  }

  return (
    <>
      <Section title="Teil">
        <Text label="Bezeichnung" value={part.name} onChange={(name) => patchPart(part.id, { name })} />
        <Choice label="Material" value={part.materialId} options={project.materials.map((m) => [m.id, m.name])}
          onChange={(materialId) => {
            const m = project.materials.find((x) => x.id === materialId)!
            patch({ materialId, width: m.kind === 'sheet' ? part.width || 300 : 0 })
          }} />
        <div className="row3">
          <Num label="Länge" min={5} max={20000} value={part.length} onChange={(length) => patch({ length })} />
          {material?.kind === 'sheet'
            ? <Num label="Breite" min={5} max={5000} value={part.width} onChange={(width) => patch({ width })} />
            : <div className="fixed"><span>Breite</span>{nf(dims.w)} mm</div>}
          <div className="fixed"><span>Dicke</span>{nf(dims.t)} mm</div>
        </div>
        <p className="hint">Länge von Spitze zu Spitze gemessen.</p>
      </Section>
      <Section title="Schnitte an den Enden">{end('start', 'Anfang')}{end('end', 'Ende')}</Section>
      <Section title={`Bohrungen (${part.holes.length})`}>
        {part.holes.map((h) => {
          const f = faceFrame(h.face, dims)
          return (
            <div className="card" key={h.id}>
              <div className="cardhead">
                <Choice label="Fläche" value={h.face} options={FACES} onChange={(face) => {
                  const n = faceFrame(face, dims)
                  setHole(h.id, { face, u: Math.min(h.u, n.uMax), v: Math.min(h.v, n.vMax) })
                }} />
                <button className="danger" onClick={() => patchPart(part.id, { holes: part.holes.filter((x) => x.id !== h.id) })}>Löschen</button>
              </div>
              <div className="row2">
                <Num label={h.face === 'start' || h.face === 'end' ? 'Von Hinterkante' : 'Vom Anfang'} min={0} max={f.uMax} value={h.u} onChange={(u) => setHole(h.id, { u })} />
                <Num label={h.face === 'top' || h.face === 'bottom' ? 'Von Hinterkante' : 'Von Unterseite'} min={0} max={f.vMax} value={h.v} onChange={(v) => setHole(h.id, { v })} />
              </div>
              <div className="row3">
                <Num label="Bohrer Ø" min={1} max={150} value={h.d} onChange={(d) => setHole(h.id, { d })} />
                <Num label="Tiefe (0 = durch)" min={0} max={f.through} value={h.depth ?? 0} onChange={(n) => setHole(h.id, { depth: n > 0 && n < f.through ? n : null })} />
                <Num label="Senkung Ø" min={0} max={150} value={h.countersink} onChange={(countersink) => setHole(h.id, { countersink })} />
              </div>
            </div>
          )
        })}
        <div className="buttons">
          <button onClick={() => patchPart(part.id, {
            holes: [...part.holes, { id: Date.now().toString(36), face: 'top', u: Math.round(dims.l / 2), v: dims.w / 2, d: 8, depth: null, countersink: 0 }],
          })}>Bohrung in der Mitte</button>
          <button onClick={() => useStore.getState().setTool('drill')}>Im Modell antippen</button>
        </div>
      </Section>
    </>
  )
}

function ScrewInspector({ screw }: { screw: Screw }) {
  const project = useStore((s) => s.project)
  const patchScrew = useStore((s) => s.patchScrew)
  const { advice, effective, basePart } = analyseScrew(project, screw)
  const owner = project.parts.find((p) => p.id === screw.partId)
  const lengths = SCREW_SIZES.find(([d]) => d === effective.d)?.[1] ?? [effective.length]
  const manual = (p: Partial<Screw>) => patchScrew(screw.id, { ...effective, auto: false, ...p })
  const dims = owner?.type === 'wood' ? dimsOf(owner, project.materials) : null
  const main = screw.direction.reduce((b, v, i) => (Math.abs(v) > Math.abs(screw.direction[b]) ? i : b), 0)
  const axes = dims ? ([[0, 'Vom Anfang', dims.l], [1, 'Von Unterseite', dims.t], [2, 'Von Hinterkante', dims.w]] as const).filter(([i]) => i !== main) : []
  return (
    <>
      <Section title="Schraube">
        <p className="big">{screwLabel(effective)}</p>
        <p className="hint">{owner?.name ?? '–'} → {basePart?.name ?? 'kein zweites Teil'}</p>
        <AdviceView advice={advice} />
      </Section>
      <Section title="Größe">
        <label className="check">
          <input type="checkbox" checked={screw.auto}
            onChange={(e) => patchScrew(screw.id, e.target.checked ? { auto: true } : { ...effective, auto: false })} />
          Automatisch passend wählen
        </label>
        <div className="row3">
          <Choice label="Ø" value={String(effective.d)} options={SCREW_SIZES.map(([d]) => [String(d), `${nf(d)} mm`])} onChange={(v) => {
            const d = Number(v), l = SCREW_SIZES.find(([x]) => x === d)![1]
            manual({ d, length: l.reduce((a, b) => (Math.abs(b - effective.length) < Math.abs(a - effective.length) ? b : a)) })
          }} />
          <Choice label="Länge" value={String(effective.length)} options={lengths.map((l) => [String(l), `${l} mm`])} onChange={(v) => manual({ length: Number(v) })} />
          <Choice label="Kopf" value={effective.head} options={[['senk', 'Senkkopf'], ['pan', 'Pan-Head']]} onChange={(head) => manual({ head })} />
        </div>
        {!screw.auto && advice.spec && <p className="hint">Empfehlung: {screwLabel(advice.spec)}</p>}
      </Section>
      {axes.length > 0 && (
        <Section title="Position">
          <div className="row2">
            {axes.map(([i, label, size]) => (
              <Num key={i} label={label} min={0} max={size} value={screw.position[i] + size / 2}
                onChange={(n) => patchScrew(screw.id, { position: screw.position.map((v, k) => (k === i ? n - size / 2 : v)) as Vec3 })} />
            ))}
          </div>
        </Section>
      )}
    </>
  )
}

export function Inspector() {
  const { project, selection, select, duplicate, removeSelected, patchPart } = useStore()
  const part = selection?.type === 'part' ? project.parts.find((p) => p.id === selection.id) : undefined
  const screw = selection?.type === 'screw' ? project.screws.find((s) => s.id === selection.id) : undefined
  if (!part && !screw) return null
  return (
    <aside className="inspector">
      <header>
        <h2>{part?.name ?? 'Schraube'}</h2>
        <button onClick={() => select(null)} aria-label="Auswahl schließen">✕</button>
      </header>
      {part?.type === 'wood' && <WoodInspector key={part.id} part={part} />}
      {part?.type === 'bracket' && (
        <Section title="Beschlag">
          <Choice label="Typ" value={part.bracketId} options={brackets.map((b) => [b.id, b.name])}
            onChange={(bracketId) => patchPart(part.id, { bracketId, name: bracketById(bracketId).name })} />
          <p className="hint">Mit dem Werkzeug „Schrauben“ auf ein Loch tippen, um es zu verschrauben.</p>
        </Section>
      )}
      {part && <Placement part={part} />}
      {screw && <ScrewInspector key={screw.id} screw={screw} />}
      <div className="buttons foot">
        {part && <button onClick={duplicate}>Duplizieren</button>}
        <button className="danger" onClick={removeSelected}>Löschen</button>
      </div>
    </aside>
  )
}
