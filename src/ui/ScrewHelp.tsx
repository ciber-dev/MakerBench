import { useState } from 'react'
import { recommendScrew, screwLabel, type ScrewCase } from '../model/screws'
import type { WoodType } from '../model/types'
import { AdviceView } from './Inspector'
import { Choice, Num } from './fields'

export function ScrewHelp() {
  const [c, setC] = useState<ScrewCase>({ through: 18, base: 45, metal: false, holeD: 5, endGrain: false, wood: 'soft' })
  const set = (p: Partial<ScrewCase>) => setC({ ...c, ...p })
  const advice = recommendScrew(c)
  return (
    <main className="page narrow">
      <div className="pagehead"><div><h1>Schraubenhilfe</h1><p>Welche Schraube passt? Ohne Modell, nur mit den Maßen.</p></div></div>
      <div className="helper">
        <div>
          <Choice label="Was wird befestigt?" value={c.metal ? 'metal' : 'wood'} options={[['wood', 'Holz auf Holz'], ['metal', 'Winkel / Beschlag auf Holz']]}
            onChange={(v) => set(v === 'metal' ? { metal: true, through: 2.5 } : { metal: false, through: 18 })} />
          <Num label={c.metal ? 'Dicke des Beschlags' : 'Dicke des oberen Teils'} min={0.5} max={250} value={c.through} onChange={(through) => set({ through })} />
          {c.metal && <Num label="Loch im Beschlag Ø" min={3} max={12} value={c.holeD ?? 5} onChange={(holeD) => set({ holeD })} />}
          <Num label="Dicke des unteren Teils" min={1} max={500} value={c.base} onChange={(base) => set({ base })} />
          <Choice label="Holz des unteren Teils" value={c.wood} options={[['soft', 'Weichholz'], ['hard', 'Hartholz'], ['board', 'Plattenwerkstoff']] as [WoodType, string][]} onChange={(wood) => set({ wood })} />
          <label className="check"><input type="checkbox" checked={c.endGrain} onChange={(e) => set({ endGrain: e.target.checked })} /> Schraube geht ins Hirnholz (Stirnseite)</label>
        </div>
        <div className="result" aria-live="polite">
          <span>Empfehlung</span>
          <p className="big">{advice.spec ? screwLabel(advice.spec) : 'Keine passende Schraube'}</p>
          <AdviceView advice={advice} />
        </div>
      </div>
      <p className="hint">Faustregeln für Möbel und Hobbybau. Für tragende Konstruktionen wie Carport, Balkon oder Dach braucht es eine statische Bemessung.</p>
    </main>
  )
}
