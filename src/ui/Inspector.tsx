import { useEffect, useRef, useState } from 'react'
import { bracketById, brackets } from '../model/catalog'
import { cutsFit, dimsOf, faceFrame, MAX_ANGLE, sawSetting, type Dims } from '../model/geometry'
import { EDGE_GROUPS, EDGE_KEYS, edgeName, edgesText, maxRoute, routeAngle, routesFit, routeText } from '../model/edges'
import { alignedPosition, uniqueNames, type AlignMode, type AxisIndex } from '../model/align'
import { analyseHinge, BUTT_SIZES, CUP_GAP, CUP_SIZES, hingeAxis } from '../model/hinges'
import { analyseDowel, DOWEL_SIZES, glueJoints } from '../model/joints'
import { centered, countFor, dowelSpan, holeGroups, holeKey, holeSpan, MAX_ROW, maxGap, overhangs, rowSpacing, screwSpan, SHELF_PITCH, toPitch, type Axis, type Span } from '../model/rows'
import { analyseScrew, materialOf, SCREW_SIZES, screwLabel, type Advice } from '../model/screws'
import { uid } from '../model/types'
import type { BracketPart, Dowel, EdgeKey, EndCut, Face, Hinge, Hole, Route, Row, Screw, Vec3, WoodPart } from '../model/types'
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

const SPREAD: { axis: Axis; button: string; start: string; end: string }[] = [
  { axis: 0, button: 'Auf Länge verteilen', start: 'Abstand Anfang', end: 'Abstand Ende' },
  { axis: 2, button: 'Auf Breite verteilen', start: 'Abstand Hinterkante', end: 'Abstand Vorderkante' },
  { axis: 1, button: 'Auf Dicke verteilen', start: 'Abstand Unterseite', end: 'Abstand Oberseite' },
]

function SpreadButtons({ id, spanOf }: { id: string; spanOf: (axis: Axis) => Span | null }) {
  const { createRow } = useStore.getState()
  const options = SPREAD.flatMap((o) => {
    const span = spanOf(o.axis)
    // Über die Dicke einer Platte ergibt eine Reihe keinen Sinn
    return span && span[1] - span[0] >= 40 ? [{ ...o, span }] : []
  })
  return <div className="buttons">{options.map((o) => <button key={o.axis} onClick={() => createRow(id, o.span, o.axis)}>{o.button}</button>)}</div>
}

/** Einstellungen einer Reihe, gemeinsam für Schrauben und Bohrungen */
function RowFields({ row, span, shelf }: { row: Row; span: Span | null; shelf?: boolean }) {
  const { editRow, splitRow, removeRow } = useStore.getState()
  if (!span) return <p className="warn">Die Reihe liegt außerhalb des Teils.</p>
  const labels = SPREAD.find((o) => o.axis === row.axis)!
  const spacing = rowSpacing(span, row), size = span[1] - span[0]
  const center = centered(span, row)
  const fits = Math.min(MAX_ROW, Math.max(2, Math.floor((size - row.startGap) / (row.pitch ?? 1) + 1e-6) + 1))
  return (
    <>
      <Choice label="Verteilung" value={row.pitch ? 'pitch' : 'even'} options={[['even', 'Gleichmäßig zwischen den Rändern'], ['pitch', 'Festes Raster']]}
        onChange={(v) => editRow(row.id, v === 'even' ? { pitch: undefined } : toPitch(span, row, shelf ? SHELF_PITCH : Math.max(5, Math.floor(spacing))))} />
      <div className="row2">
        <Num label="Anzahl" unit="" min={2} max={row.pitch ? fits : MAX_ROW} value={row.count} onChange={(n) => editRow(row.id, { count: Math.round(n) })} />
        {row.pitch
          ? <Num label="Rasterabstand" min={1} max={size - row.startGap} value={row.pitch}
              onChange={(pitch) => editRow(row.id, { pitch, count: Math.min(row.count, countFor(span, row, pitch)) })} />
          : <Num key={row.count} label="Abstand höchstens" min={5} value={spacing} onChange={(n) => editRow(row.id, { count: countFor(span, row, n) })} />}
        <Num label={labels.start} min={0} max={maxGap(span, row, 'startGap')} value={row.startGap} onChange={(startGap) => editRow(row.id, { startGap })} />
        {row.pitch
          ? <div className="fixed"><span>{labels.end}</span>{nf(size - row.startGap - (row.count - 1) * row.pitch)} mm</div>
          : <Num label={labels.end} min={0} max={maxGap(span, row, 'endGap')} value={row.endGap} onChange={(endGap) => editRow(row.id, { endGap })} />}
      </div>
      {overhangs(span, row) && <p className="warn">Die Reihe ragt über das Teil hinaus. Anzahl oder Raster verkleinern.</p>}
      <div className="buttons">
        <button disabled={!center} onClick={() => center && editRow(row.id, center)}>Mittig ausrichten</button>
        <button onClick={() => splitRow(row.id)}>Reihe auflösen</button>
        <button className="danger" onClick={() => removeRow(row.id)}>Ganze Reihe löschen</button>
      </div>
    </>
  )
}

function RouteSection({ part, dims }: { part: WoodPart; dims: Dims }) {
  const { setRoute, select, removeSelected, setTool } = useStore.getState()
  const routeId = useStore((s) => s.selection?.routeId)
  const bit = useStore((s) => s.bit)
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => { card.current?.scrollIntoView({ block: 'nearest' }) }, [routeId])
  const routes = part.routes ?? []
  return (
    <Section title={`Kanten fräsen (${routes.reduce((n, r) => n + r.edges.length, 0)})`}>
      {!routesFit(part, dims) && <p className="warn">Das Teil ist für diese Fräsungen zu klein geworden. Maße verkleinern oder Kanten abwählen.</p>}
      {routes.map((r) => {
        if (r.id !== routeId) {
          return (
            <button key={r.id} className="holeitem" onClick={() => select({ type: 'part', id: part.id, routeId: r.id })}>
              <span>{routeText(r)}<small>{edgesText(r.edges) || 'Keine Kante gewählt'}</small></span>
            </button>
          )
        }
        const set = (p: Partial<Route>) => setRoute(part.id, { ...r, ...p })
        const toggle = (edges: EdgeKey[]) => set({
          edges: edges.every((k) => r.edges.includes(k)) ? r.edges.filter((k) => !edges.includes(k)) : [...new Set([...r.edges, ...edges])],
        })
        const all = (kind: Route['kind']) => ({ ...part, routes: routes.map((x) => (x === r ? { ...r, kind } : x)) })
        return (
          <div className="card active" key={r.id} ref={card}>
            <div className="cardtitle"><b>{routeText(r)}</b><button onClick={() => select({ type: 'part', id: part.id })}>Fertig</button></div>
            <Choice label="Profil" value={r.kind} options={[['round', 'Abrunden'], ['chamfer', 'Fasen (45°)'], ['bevel', 'Abschrägen']]}
              onChange={(kind) => {
                const next = { ...r, kind }, room = all(kind)
                const size = Math.min(r.size, maxRoute(room, dims, next, 'size'))
                set({ kind, size, depth: kind === 'bevel' ? Math.min(r.depth, maxRoute(room, dims, next, 'depth')) : size })
              }} />
            <div className="row2">
              <Num label={r.kind === 'round' ? 'Radius' : r.kind === 'chamfer' ? 'Breite der Fase' : 'Breite auf der Fläche'} min={0.5}
                max={Math.max(0.5, maxRoute(part, dims, r, 'size'))} value={r.size} onChange={(size) => set(r.kind === 'bevel' ? { size } : { size, depth: size })} />
              {r.kind === 'bevel' && <Num label="Tiefe an der Seite" min={0.5} max={Math.max(0.5, maxRoute(part, dims, r, 'depth'))} value={r.depth} onChange={(depth) => set({ depth })} />}
            </div>
            {r.kind === 'bevel' && <p className="hint">Winkel zur Fläche: {nf(routeAngle(r))}°. An den senkrechten Ecken zählt die Breite auf der Vorder- oder Hinterkante.</p>}
            <div className="buttons">
              {EDGE_GROUPS.map((g) => <button key={g.name} aria-pressed={g.edges.every((k) => r.edges.includes(k))} onClick={() => toggle(g.edges)}>{g.name}</button>)}
            </div>
            <div className="edgegrid">
              {EDGE_KEYS.map((k) => <button key={k} aria-pressed={r.edges.includes(k)} onClick={() => toggle([k])}>{edgeName(k)}</button>)}
            </div>
            <div className="buttons"><button className="danger" onClick={removeSelected}>Fräsung löschen</button></div>
          </div>
        )
      })}
      <div className="buttons">
        <button onClick={() => setRoute(part.id, { id: uid(), ...bit, edges: [] })}>{routes.length ? 'Weitere Fräsung' : 'Kanten wählen'}</button>
        <button onClick={() => setTool('edge')}>Im Modell antippen</button>
      </div>
    </Section>
  )
}

function WoodInspector({ part }: { part: WoodPart }) {
  const project = useStore((s) => s.project)
  const patchPart = useStore((s) => s.patchPart)
  const select = useStore((s) => s.select)
  const holeId = useStore((s) => s.selection?.holeId)
  const groups = holeGroups(part)
  const activeCard = useRef<HTMLDivElement>(null)
  // Im Modell angetippt: die passenden Einstellungen ins Blickfeld holen
  useEffect(() => { activeCard.current?.scrollIntoView({ block: 'nearest' }) }, [holeId])
  const material = materialOf(part, project.materials)
  const dims = dimsOf(part, project.materials)
  /** Änderungen, die keinen gültigen Körper ergeben, werden nicht übernommen. */
  const patch = (p: Partial<WoodPart>) => {
    const next = { ...part, ...p }
    if (cutsFit(next, dimsOf(next, project.materials))) patchPart(part.id, p)
    else alert('Das Teil ist zu kurz für diese Schnitte: Die beiden Enden würden sich treffen.')
  }
  /** In einer Lochreihe gilt jede Änderung für alle Löcher. */
  const setHole = (hole: Hole, patch: Partial<Hole>) => patchPart(part.id, {
    holes: part.holes.map((x) => (x.id === hole.id || (hole.row && x.row?.id === hole.row.id) ? { ...x, ...patch } : x)),
  })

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
      <RouteSection part={part} dims={dims} />
      <Section title={`Bohrungen (${part.holes.length})`}>
        {groups.length > 0 && <p className="hint">Die Nummern stehen auch im Modell. Loch oder Nummer antippen, dann am pinken Griff verschieben.</p>}
        {groups.map(({ nr, title, hole: first, members: all }) => {
          const h = all.find((x) => x.id === holeId) ?? first
          const active = h.id === holeId
          if (!active) {
            return (
              <button key={first.row?.id ?? first.id} className="holeitem" onClick={() => select({ type: 'part', id: part.id, holeId: first.id })}>
                <b className="nr">{nr}</b>
                <span>{title}<small>{all.length > 1 && `${all.length} Löcher, `}Ø {nf(h.d)} mm, {h.depth === null ? 'durchgehend' : `${nf(h.depth)} mm tief`}, {FACES.find(([k]) => k === h.face)![1]}</small></span>
              </button>
            )
          }
          const f = faceFrame(h.face, dims)
          const { row } = h
          const along = row && holeKey(project, part, h, row.axis)
          return (
            <div className="card active" key={row?.id ?? h.id} ref={activeCard}>
              <div className="cardtitle"><b className="nr">{nr}</b><b>{title}</b>
                <button onClick={() => select({ type: 'part', id: part.id })}>Fertig</button></div>
              <Text label="Name (freiwillig)" optional value={h.label ?? ''} onChange={(label) => setHole(h, { label: label || undefined })} />
              {row ? <p className="hint">{all.length} Löcher, {FACES.find(([k]) => k === h.face)![1]}</p> : (
                <div className="cardhead">
                  <Choice label="Fläche" value={h.face} options={FACES} onChange={(face) => {
                    const n = faceFrame(face, dims)
                    setHole(h, { face, u: Math.min(h.u, n.uMax), v: Math.min(h.v, n.vMax) })
                  }} />
                  <button className="danger" onClick={() => patchPart(part.id, { holes: part.holes.filter((x) => x.id !== h.id) })}>Löschen</button>
                </div>
              )}
              <div className="row2">
                {along !== 'u' && <Num label={h.face === 'start' || h.face === 'end' ? 'Von Hinterkante' : 'Vom Anfang'} min={0} max={f.uMax} value={h.u} onChange={(u) => setHole(h, { u })} />}
                {along !== 'v' && <Num label={h.face === 'top' || h.face === 'bottom' ? 'Von Hinterkante' : 'Von Unterseite'} min={0} max={f.vMax} value={h.v} onChange={(v) => setHole(h, { v })} />}
              </div>
              <div className="row2">
                <Choice label="Art" value={h.depth === null ? 'through' : 'blind'} options={[['through', 'Durchgehend'], ['blind', 'Sackloch']]}
                  onChange={(v) => setHole(h, { depth: v === 'blind' ? Math.round(f.through * 5) / 10 : null })} />
                {h.depth === null
                  ? <div className="fixed"><span>Tiefe</span>{nf(f.through)} mm</div>
                  : <Num label={`Tiefe (von ${nf(f.through)} mm)`} min={0.5} max={f.through - 0.5} value={h.depth} onChange={(depth) => setHole(h, { depth })} />}
              </div>
              <div className="row2">
                <Num label="Bohrer Ø" min={1} max={150} value={h.d} onChange={(d) => setHole(h, { d })} />
                <Num label="Senkung Ø" min={0} max={150} value={h.countersink} onChange={(countersink) => setHole(h, { countersink })} />
              </div>
              {row
                ? <RowFields row={row} span={holeSpan(project, part, h, row.axis)} shelf />
                : <SpreadButtons id={h.id} spanOf={(axis) => holeSpan(project, part, h, axis)} />}
            </div>
          )
        })}
        <div className="buttons">
          <button onClick={() => {
            const id = uid()
            patchPart(part.id, { holes: [...part.holes, { id, face: 'top', u: Math.round(dims.l / 2), v: dims.w / 2, d: 8, depth: null, countersink: 0 }] })
            select({ type: 'part', id: part.id, holeId: id })
          }}>Bohrung in der Mitte</button>
          <button onClick={() => useStore.getState().setTool('drill')}>Im Modell antippen</button>
        </div>
      </Section>
    </>
  )
}

function RowSection({ screw }: { screw: Screw }) {
  const project = useStore((s) => s.project)
  const { row } = screw
  if (!row) {
    if (project.parts.find((p) => p.id === screw.partId)?.type !== 'wood') return null
    return <Section title="Gleichmäßig verteilen"><SpreadButtons id={screw.id} spanOf={(axis) => screwSpan(project, screw, axis)} /></Section>
  }
  const members = project.screws.filter((s) => s.row?.id === row.id)
  const problems = members.filter((s) => analyseScrew(project, s).advice.warnings.length).length
  return (
    <Section title={`Reihe mit ${members.length} Schrauben`}>
      {problems > 0 && <p className="warn">{problems} von {members.length} Schrauben haben Warnungen (im Modell orange).</p>}
      <RowFields row={row} span={screwSpan(project, screw, row.axis)} />
      <p className="hint">Größe und Querlage gelten für die ganze Reihe.</p>
    </Section>
  )
}

/** Nur Achsen quer zur Bohrrichtung: sonst würde sich das Element von seiner Fläche lösen. */
function PositionSection({ item, dims, onChange }: { item: Screw | Dowel; dims: Dims | null; onChange: (p: Vec3) => void }) {
  const axes = dims ? ([[0, 'Vom Anfang', dims.l], [1, 'Von Unterseite', dims.t], [2, 'Von Hinterkante', dims.w]] as const)
    .filter(([i]) => Math.abs(item.direction[i]) < 0.01 && i !== item.row?.axis) : []
  if (!axes.length) return null
  return (
    <Section title="Position">
      <div className="row2">
        {axes.map(([i, label, size]) => (
          <Num key={i} label={label} min={0} max={size} value={item.position[i] + size / 2}
            onChange={(n) => onChange(item.position.map((v, k) => (k === i ? n - size / 2 : v)) as Vec3)} />
        ))}
      </div>
    </Section>
  )
}

function DowelInspector({ dowel }: { dowel: Dowel }) {
  const project = useStore((s) => s.project)
  const patchDowel = useStore((s) => s.patchDowel)
  const a = analyseDowel(project, dowel)
  const owner = project.parts.find((p) => p.id === dowel.partId)
  const lengths = DOWEL_SIZES.find(([d]) => d === a.d)?.[1] ?? [a.length]
  const members = project.dowels.filter((w) => dowel.row && w.row?.id === dowel.row.id)
  const problems = members.filter((w) => analyseDowel(project, w).warnings.length).length
  return (
    <>
      <Section title="Holzdübel">
        <p className="big">{a.d}×{a.length} mm</p>
        {a.warnings.map((w) => <p key={w} className="warn">{w}</p>)}
        {a.base && owner && <ul className="notes">
          <li>{owner.name}: {nf(a.depthA)} mm tief bohren</li>
          <li>{a.base.part.name}: {nf(a.depthB)} mm tief bohren</li>
          <li>Beide Löcher haben Ø {a.d} mm und sind im Modell und in der Stückliste schon enthalten.</li>
        </ul>}
      </Section>
      <Section title="Größe">
        <label className="check">
          <input type="checkbox" checked={dowel.auto} onChange={(e) => patchDowel(dowel.id, e.target.checked ? { auto: true } : { d: a.d, length: a.length, auto: false })} />
          Automatisch passend wählen
        </label>
        <div className="row2">
          <Choice label="Ø" value={String(a.d)} options={DOWEL_SIZES.map(([d]) => [String(d), `${d} mm`])} onChange={(v) => {
            const d = Number(v), l = DOWEL_SIZES.find(([x]) => x === d)![1]
            patchDowel(dowel.id, { auto: false, d, length: l.reduce((x, y) => (Math.abs(y - a.length) < Math.abs(x - a.length) ? y : x)) })
          }} />
          <Choice label="Länge" value={String(a.length)} options={lengths.map((l) => [String(l), `${l} mm`])}
            onChange={(v) => patchDowel(dowel.id, { auto: false, d: a.d, length: Number(v) })} />
        </div>
      </Section>
      {dowel.row ? (
        <Section title={`Reihe mit ${members.length} Dübeln`}>
          {problems > 0 && <p className="warn">{problems} von {members.length} Dübeln haben Warnungen (im Modell orange).</p>}
          <RowFields row={dowel.row} span={dowelSpan(project, dowel, dowel.row.axis)} />
        </Section>
      ) : (
        <Section title="Gleichmäßig verteilen"><SpreadButtons id={dowel.id} spanOf={(axis) => dowelSpan(project, dowel, axis)} /></Section>
      )}
      <PositionSection item={dowel} dims={owner?.type === 'wood' ? dimsOf(owner, project.materials) : null} onChange={(position) => patchDowel(dowel.id, { position })} />
    </>
  )
}

function HingeInspector({ hinge }: { hinge: Hinge }) {
  const project = useStore((s) => s.project)
  const { patchHinge, createRow } = useStore.getState()
  const a = analyseHinge(project, hinge)
  const set = (p: Partial<Hinge>) => patchHinge(hinge.id, p)
  const owner = project.parts.find((p) => p.id === hinge.partId)
  const members = hinge.row ? project.hinges.filter((h) => h.row?.id === hinge.row!.id) : [hinge]
  const problems = members.filter((h) => analyseHinge(project, h).warnings.length).length
  const axis = hingeAxis(hinge), span = screwSpan(project, hinge, axis), cup = hinge.kind === 'cup'
  return (
    <>
      <Section title="Scharnier">
        <p className="big">{a.title}</p>
        <p className="hint">{owner?.name ?? '–'} an {a.body?.name ?? 'keinem Korpus'}{cup && a.body && a.mount !== 'inset' && `, ${nf(a.overlay)} mm Aufschlag`}</p>
        {a.warnings.map((w) => <p key={w} className="warn">{w}</p>)}
        {a.notes.length > 0 && <ul className="notes">{a.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      </Section>
      <Section title="Art und Größe">
        <Choice label="Art" value={hinge.kind} options={[['cup', 'Topfscharnier (verdeckt)'], ['butt', 'Normales Scharnier (zwei Lappen)']]}
          onChange={(kind) => set({ kind, auto: true, cupGap: undefined })} />
        {!cup && <Choice label="Montage" value={hinge.mount} options={[['outside', 'Außen aufgeschraubt'], ['between', 'In der Fuge eingelassen']]} onChange={(mount) => set({ mount })} />}
        <Choice label={cup ? 'Topf' : 'Länge × Breite offen'} value={hinge.auto ? 'auto' : String(hinge.size)}
          options={[['auto', 'Automatisch passend'], ...(cup ? CUP_SIZES.map((c): [string, string] => [String(c.d), `Ø ${c.d} mm`]) : BUTT_SIZES.map((b): [string, string] => [String(b.l), `${b.l} × ${nf(2 * b.w)} mm`]))]}
          onChange={(v) => set(v === 'auto' ? { auto: true } : { auto: false, size: Number(v) })} />
        {cup && a.body && <>
          <Num label="Topfabstand (Türkante bis Topf)" min={CUP_GAP[0]} max={CUP_GAP[1]} value={a.cupGap} onChange={(cupGap) => set({ cupGap })} />
          {hinge.cupGap !== undefined && <div className="buttons"><button onClick={() => set({ cupGap: undefined })}>Passend zum Aufschlag</button></div>}
        </>}
      </Section>
      {hinge.row ? (
        <Section title={`Reihe mit ${members.length} Scharnieren`}>
          {problems > 0 && <p className="warn">{problems} von {members.length} Scharnieren haben Warnungen (im Modell orange).</p>}
          <RowFields row={hinge.row} span={span} />
          <p className="hint">Abstände bis zur Mitte des Scharniers. Für einzelne Höhen die Reihe auflösen.</p>
        </Section>
      ) : span && (
        <Section title="Position">
          <Num label={axis === 0 ? 'Vom Anfang' : 'Von Hinterkante'} min={0} max={span[1] - span[0]} value={hinge.position[axis] - span[0]}
            onChange={(n) => set({ position: hinge.position.map((v, i) => (i === axis ? span[0] + n : v)) as Vec3 })} />
          <div className="buttons"><button onClick={() => createRow(hinge.id, span, axis)}>Gleichmäßig verteilen</button></div>
        </Section>
      )}
    </>
  )
}

/** Alle Teile, die flächig anliegen, mit Leimschalter */
function GlueSection({ part }: { part: WoodPart }) {
  const project = useStore((s) => s.project)
  const setGlue = useStore((s) => s.setGlue)
  const joints = glueJoints(project).filter((j) => j.a.id === part.id || j.b.id === part.id)
  return (
    <Section title="Leimen">
      {!joints.length && <p className="hint">Kein anderes Holzteil liegt bündig an.</p>}
      {joints.map((j) => (
        <div className="card" key={j.key}>
          <label className="check">
            <input type="checkbox" checked={j.glued} onChange={(e) => setGlue(j.key, e.target.checked)} />
            <span>mit „{(j.a.id === part.id ? j.b : j.a).name}“ verleimen<br /><small>{nf(j.area / 100)} cm²{j.dowels > 0 && `, ${j.dowels} Dübel`}</small></span>
          </label>
          {j.hints.map((h) => <p key={h} className="hint">{h}</p>)}
        </div>
      ))}
    </Section>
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
      <RowSection screw={screw} />
      <PositionSection item={screw} dims={dims} onChange={(position) => patchScrew(screw.id, { position })} />
    </>
  )
}

const ALIGN: { axis: AxisIndex; title: string; labels: [string, string, string, string, string] }[] = [
  { axis: 0, title: 'Links – rechts', labels: ['links daneben', 'links bündig', 'mittig', 'rechts bündig', 'rechts daneben'] },
  { axis: 1, title: 'Unten – oben', labels: ['darunter', 'unten bündig', 'mittig', 'oben bündig', 'obendrauf'] },
  { axis: 2, title: 'Hinten – vorne', labels: ['dahinter', 'hinten bündig', 'mittig', 'vorne bündig', 'davor'] },
]
const MODES: AlignMode[] = ['before', 'start', 'center', 'end', 'after']

/** Violett = Bezugsteil, Petrol = gewähltes Teil; die Höhe wird von unten nach oben gezeichnet. */
function AlignIcon({ axis, mode }: { axis: AxisIndex; mode: AlignMode }) {
  const at = { before: 2, start: 11, center: 15.5, end: 20, after: 29 }[mode]
  const bars = <><rect x="11" y="4" width="18" height="10" rx="1.5" fill="#7a3df0" opacity=".45" /><rect x={at} y="17" width="9" height="9" rx="1.5" fill="var(--accent)" /></>
  return <svg viewBox={axis === 1 ? '0 -4 40 40' : '0 0 40 30'} width="40" height="30" aria-hidden="true">{axis === 1 ? <g transform="translate(5 35) rotate(-90)">{bars}</g> : bars}</svg>
}

/** Erscheint statt der Teiledetails, sobald zwei Teile markiert sind. */
function AlignPanel({ part, target }: { part: WoodPart | BracketPart; target: WoodPart | BracketPart }) {
  const { project, patchPart, swapMarked, setTool } = useStore()
  const [gap, setGap] = useState(0)
  const names = uniqueNames(project.parts)
  const tilted = [part, target].some((p) => p.rotation.some((r) => Math.abs(r / 90 - Math.round(r / 90)) > 0.001))
  return (
    <aside className="inspector">
      <header>
        <h2>Ausrichten</h2>
        <button onClick={() => setTool('move')}>Fertig</button>
      </header>
      <div className="pair">
        <p><i className="moving" /><span><b>{names.get(part.id)}</b> bewegt sich</span></p>
        <p><i className="fixed-part" /><span><b>{names.get(target.id)}</b> bleibt stehen</span></p>
        <button onClick={swapMarked}>Tauschen</button>
      </div>
      <div className="aligngroups">
        {ALIGN.map(({ axis, title, labels }) => (
          <div key={axis} role="group" aria-label={title}>
            <p className="hint">{title}</p>
            <div className="aligns">
              {MODES.map((mode, i) => (
                <button key={mode} onClick={() => patchPart(part.id, { position: alignedPosition(project, part, target, axis, mode, gap) })}>
                  <AlignIcon axis={axis} mode={mode} /><small>{labels[i]}</small>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="section">
        <Num label="Abstand (bündig: nach innen, daneben: Luft)" min={-5000} max={5000} value={gap} onChange={setGap} />
        <div className="buttons"><button onClick={() => patchPart(part.id, { rotation: target.rotation })}>Drehung übernehmen</button></div>
        {tilted && <p className="hint">Bei schräg gedrehten Teilen zählen die äußersten Punkte.</p>}
      </div>
    </aside>
  )
}

export function Inspector() {
  const { project, selection, alignTo, select, duplicate, removeSelected, patchPart } = useStore()
  const part = selection?.type === 'part' ? project.parts.find((p) => p.id === selection.id) : undefined
  const screw = selection?.type === 'screw' ? project.screws.find((s) => s.id === selection.id) : undefined
  const dowel = selection?.type === 'dowel' ? project.dowels.find((s) => s.id === selection.id) : undefined
  const hinge = selection?.type === 'hinge' ? project.hinges.find((s) => s.id === selection.id) : undefined
  const target = project.parts.find((p) => p.id === alignTo)
  if (!part && !screw && !dowel && !hinge) return null
  if (part && target) return <AlignPanel part={part} target={target} />
  return (
    <aside className="inspector">
      <header>
        <h2>{part?.name ?? (dowel ? 'Dübel' : hinge ? 'Scharnier' : 'Schraube')}</h2>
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
      {part?.type === 'wood' && <GlueSection part={part} />}
      {part && <Placement part={part} />}
      {dowel && <DowelInspector key={dowel.id} dowel={dowel} />}
      {hinge && <HingeInspector key={hinge.id} hinge={hinge} />}
      {screw && <ScrewInspector key={screw.id} screw={screw} />}
      <div className="buttons foot">
        {part && <button onClick={duplicate}>Duplizieren</button>}
        <button className="danger" onClick={() => { if (part) select({ type: 'part', id: part.id }); removeSelected() }}>{screw?.row || dowel?.row || hinge?.row ? 'Nur einzeln löschen' : 'Löschen'}</button>
      </div>
    </aside>
  )
}
