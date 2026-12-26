import { cutsFit, dimsOf } from '../model/geometry'
import { uid, type Material, type Stock, type WoodType } from '../model/types'
import { useStore } from '../store'
import { Choice, Num, Section, Text } from './fields'

const WOOD: [WoodType, string][] = [['soft', 'Weichholz (Fichte, Kiefer)'], ['hard', 'Hartholz (Buche, Eiche)'], ['board', 'Plattenwerkstoff']]

export function Materials() {
  const project = useStore((s) => s.project)
  const update = useStore((s) => s.update)
  const patch = (id: string, m: Partial<Material>) => {
    const materials = project.materials.map((x) => (x.id === id ? { ...x, ...m } : x))
    const broken = project.parts.find((p) => p.type === 'wood' && p.materialId === id && !cutsFit(p, dimsOf(p, materials)))
    if (broken) alert(`Geht nicht: „${broken.name}“ wäre mit diesem Querschnitt zu kurz für seine Gehrungen.`)
    else update((p) => ({ ...p, materials }))
  }
  const stock = (m: Material, id: string, s: Partial<Stock>) => patch(m.id, { stocks: m.stocks.map((x) => (x.id === id ? { ...x, ...s } : x)) })
  const add = (kind: Material['kind']) => update((p) => ({
    ...p,
    materials: [{
      id: uid(), name: kind === 'beam' ? 'Neue Leiste' : 'Neue Platte', kind, wood: 'soft', width: kind === 'beam' ? 40 : 0,
      thickness: kind === 'beam' ? 20 : 18, grain: true, color: '#d8b880',
      stocks: [{ id: uid(), length: 2000, width: kind === 'beam' ? 0 : 600, price: 0, qty: null }],
    }, ...p.materials],
  }))
  return (
    <main className="page">
      <div className="pagehead"><div><h1>Material</h1><p>Handelsgrößen und Reststücke für „{project.name}“</p></div></div>
      <p className="note">Die vorgegebenen Preise sind Beispielwerte. Trage die Preise deines Händlers ein, damit die Kostenoptimierung stimmt.</p>
      <div className="buttons"><button onClick={() => add('beam')}>+ Leiste / Balken</button><button onClick={() => add('sheet')}>+ Platte</button></div>
      <div className="materials">
        {project.materials.map((m) => {
          const used = project.parts.some((p) => p.type === 'wood' && p.materialId === m.id)
          return (
            <Section title={m.name} key={m.id}>
              <Text label="Name" value={m.name} onChange={(name) => patch(m.id, { name })} />
              <div className="row3">
                {m.kind === 'beam' && <Num label="Breite" min={2} max={1000} value={m.width} onChange={(width) => patch(m.id, { width })} />}
                <Num label="Dicke" min={1} max={500} value={m.thickness} onChange={(thickness) => patch(m.id, { thickness })} />
                <Choice label="Holzart" value={m.wood} options={WOOD} onChange={(wood) => patch(m.id, { wood })} />
              </div>
              {m.kind === 'sheet' && (
                <label className="check"><input type="checkbox" checked={m.grain} onChange={(e) => patch(m.id, { grain: e.target.checked })} />
                  Maserung beachten (Teile im Zuschnitt nicht drehen)</label>
              )}
              {m.stocks.map((s) => (
                <div className="card stock" key={s.id}>
                  <Num label="Länge" min={10} max={20000} value={s.length} onChange={(length) => stock(m, s.id, { length })} />
                  {m.kind === 'sheet' && <Num label="Breite" min={10} max={5000} value={s.width} onChange={(width) => stock(m, s.id, { width })} />}
                  <Num label="Preis" unit="€" min={0} value={s.price} onChange={(price) => stock(m, s.id, { price })} />
                  <Num label="Vorrat (0 = beliebig)" unit="" min={0} max={999} value={s.qty ?? 0} onChange={(q) => stock(m, s.id, { qty: q >= 1 ? Math.round(q) : null })} />
                  <button className="danger" aria-label="Größe löschen" onClick={() => patch(m.id, { stocks: m.stocks.filter((x) => x.id !== s.id) })}>✕</button>
                </div>
              ))}
              <div className="buttons">
                <button onClick={() => patch(m.id, { stocks: [...m.stocks, { id: uid(), length: 2000, width: 600, price: 0, qty: null }] })}>+ Handelsgröße</button>
                <button onClick={() => patch(m.id, { stocks: [...m.stocks, { id: uid(), length: 500, width: 300, price: 0, qty: 1 }] })}>+ Reststück</button>
                <button className="danger" disabled={used} title={used ? 'Wird im Projekt verwendet' : ''}
                  onClick={() => update((p) => ({ ...p, materials: p.materials.filter((x) => x.id !== m.id) }))}>Material löschen</button>
              </div>
            </Section>
          )
        })}
      </div>
    </main>
  )
}
