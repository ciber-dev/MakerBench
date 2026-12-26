import { useMemo } from 'react'
import { cutOffset, type Dims } from '../model/geometry'
import { cutPlan, positions, type Position } from '../model/lists'
import type { Material, WoodPart } from '../model/types'
import type { Bin, Placed } from '../optimizer/engine'
import { useStore } from '../store'
import { Choice, eur, nf, Num } from './fields'

interface Info { pos: Position; part: WoodPart }

/** Umriss von oben: Gehrungen sind als Schrägen sichtbar. */
function outline(part: WoodPart, dims: Dims, p: Placed) {
  const { l, w } = dims
  const x = (key: 'start' | 'end', z: number) => cutOffset({ ...part[key], bevel: 0 }, dims, 0, z)
  const pts = [[x('start', -w / 2), 0], [l - x('end', -w / 2), 0], [l - x('end', w / 2), w], [x('start', w / 2), w]]
  return pts.map(([a, b]) => (p.rotated ? `${p.x + b},${p.y + a}` : `${p.x + a},${p.y + b}`)).join(' ')
}

function BinView({ bin, count, material, info }: { bin: Bin; count: number; material: Material; info: Map<string, Info> }) {
  const { l, w } = bin.stock
  const sheet = material.kind === 'sheet'
  // Stangen in der Breite überhöht zeichnen, sonst wären sie nur ein Strich
  const sy = sheet ? 1 : Math.max(1, l / 22 / w)
  const font = sheet ? Math.min(l, w) / 18 : l / 48
  const longest = Math.max(0, ...bin.free.map((f) => f.l))
  return (
    <figure className={sheet ? 'bin sheet' : 'bin'}>
      <figcaption>
        <b>{count}×</b> {nf(l)}{sheet && ` × ${nf(w)}`} mm · {bin.stock.price ? `${eur(bin.stock.price)} je Stück` : 'vorhanden'}
        {!sheet && longest > 0 && ` · Rest ${nf(longest)} mm`}
      </figcaption>
      <svg viewBox={`0 0 ${l} ${w * sy}`} role="img" aria-label="Schnittplan">
        <rect width={l} height={w * sy} className="waste" />
        {bin.placed.map((p) => {
          const it = info.get(p.piece.id)
          if (!it) return null
          const pl = p.rotated ? p.piece.w : p.piece.l, pw = p.rotated ? p.piece.l : p.piece.w
          const size = Math.min(font, pl / 4.5, (pw * sy) / 2.4)
          const cx = p.x + pl / 2, cy = (p.y + pw / 2) * sy
          return (
            <g key={p.piece.id}>
              <title>{it.part.name}</title>
              <polygon points={outline(it.part, it.pos.dims, p)} transform={`scale(1 ${sy})`} fill={material.color} className="piece" />
              <text x={cx} y={cy - size * 0.1} fontSize={size} className="pos">{it.pos.pos}</text>
              <text x={cx} y={cy + size * 0.85} fontSize={size * 0.8}>{nf(p.piece.l)}{sheet && `×${nf(p.piece.w)}`}</text>
            </g>
          )
        })}
      </svg>
    </figure>
  )
}

export function CutPlan() {
  const project = useStore((s) => s.project)
  const update = useStore((s) => s.update)
  const { parts, materials, kerf, objective } = project
  const { plan, info } = useMemo(() => {
    const info = new Map<string, Info>()
    positions(project).forEach((pos) => pos.parts.forEach((part) => info.set(part.id, { pos, part })))
    return { plan: cutPlan(project), info }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parts, materials, kerf, objective])
  const total = plan.reduce((n, p) => n + p.result.cost, 0)

  return (
    <main className="page">
      <div className="pagehead">
        <div><h1>Schnittplan</h1><p>{project.name}</p></div>
        <div className="total"><span>Holz gesamt</span><b>{eur(total)}</b></div>
      </div>
      <div className="settings noprint">
        <Choice label="Optimieren nach" value={objective} options={[['cost', 'Geringste Kosten'], ['waste', 'Geringster Verschnitt']]}
          onChange={(o) => update((p) => ({ ...p, objective: o }))} />
        <Num label="Sägeblatt (Schnittbreite)" min={0} max={20} value={kerf} onChange={(k) => update((p) => ({ ...p, kerf: k }))} />
        <button onClick={() => window.print()} disabled={!plan.length}>Drucken / PDF</button>
      </div>
      {!plan.length && <p className="empty">Noch keine Teile. Füge in der 3D-Ansicht Holz hinzu, dann erscheint hier der Plan.</p>}
      {plan.map(({ material, result }) => {
        const groups = new Map<string, { bin: Bin; count: number }>()
        for (const bin of result.bins) {
          const key = bin.stock.id + JSON.stringify(bin.placed.map((p) => [info.get(p.piece.id)?.pos.pos, p.x, p.y, p.rotated]))
          const g = groups.get(key)
          if (g) g.count++
          else groups.set(key, { bin, count: 1 })
        }
        const share = result.used + result.waste ? (100 * result.waste) / (result.used + result.waste) : 0
        return (
          <section className="plan" key={material.id}>
            <h2>{material.name}<span>{eur(result.cost)} · {nf(share)} % Verschnitt</span></h2>
            {[...groups.values()].map(({ bin, count }, i) => <BinView key={i} bin={bin} count={count} material={material} info={info} />)}
            {result.unplaced.length > 0 && (
              <p className="warn">
                Kein passendes Rohmaterial für: {result.unplaced.map((u) => `Pos. ${info.get(u.id)?.pos.pos} (${nf(u.l)}${material.kind === 'sheet' ? `×${nf(u.w)}` : ''} mm)`).join(', ')}.
                Unter „Material“ eine größere Handelsgröße oder mehr Stück eintragen.
              </p>
            )}
          </section>
        )
      })}
      {plan.length > 0 && <p className="hint">Die Nummern entsprechen den Positionen der Stückliste. Gehrungsteile sind mit ihrer vollen Länge eingeplant.</p>}
    </main>
  )
}
