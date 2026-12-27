import { useEffect, useRef, useState } from 'react'
import { brackets } from '../model/catalog'
import { demoProject, emptyProject } from '../model/demo'
import type { SyncStatus } from '../sync/sync'
import { savedProjects, useStore, type Tool, type View } from '../store'
import { Scene } from '../three/Scene'
import { CutPlan } from './CutPlan'
import { Inspector } from './Inspector'
import { Lists } from './Lists'
import { Materials } from './Materials'
import { ScrewHelp } from './ScrewHelp'

const VIEWS: [View, string][] = [['3d', '3D-Plan'], ['cut', 'Schnittplan'], ['list', 'Stückliste'], ['material', 'Material'], ['screws', 'Schraubenhilfe']]
const TOOLS: [Tool, string, string][] = [
  ['move', 'Bewegen', ''], ['rotate', 'Drehen', ''],
  ['drill', 'Bohren', 'Auf ein Holzteil tippen, um dort ein Loch zu setzen.'],
  ['edge', 'Fräsen', 'Kante antippen, um sie mit dem eingestellten Profil zu fräsen. Nochmal antippen nimmt sie zurück.'],
  ['screw', 'Schrauben', 'Auf ein Holzteil oder ein Winkelloch tippen. Die passende Schraube wird automatisch gewählt.'],
  ['dowel', 'Dübeln', 'Außen auf ein Teil tippen, hinter dem ein anderes anliegt. Der Dübel sitzt unsichtbar in der Fuge.'],
  ['hinge', 'Scharniere', 'Auf die Tür oder Klappe tippen, nahe an der Seite, an der sie angeschlagen wird.'],
  ['align', 'Ausrichten', ''],
]

function ProjectMenu() {
  const { project, update, open, openSaved, importText, removeProject } = useStore()
  const [shown, setShown] = useState(false)
  const [name, setName] = useState(project.name)
  const file = useRef<HTMLInputElement>(null)
  useEffect(() => setName(project.name), [project.name])
  const run = (fn: () => void) => () => { setShown(false); fn() }
  const exportFile = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' }))
    a.download = `${project.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'projekt'}.makerbench.json`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  return (
    <div className="menuwrap">
      <button className="project" onClick={() => setShown(!shown)} aria-expanded={shown}>{project.name} ▾</button>
      {shown && <>
        <div className="scrim" onClick={() => setShown(false)} />
        <div className="menu">
          <label className="field"><span>Projektname</span><span className="box"><input value={name} onChange={(e) => setName(e.target.value)}
            onBlur={() => { if (name.trim() && name.trim() !== project.name) update((p) => ({ ...p, name: name.trim() })) }}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} /></span></label>
          <button onClick={run(() => open(emptyProject()))}>Neues Projekt</button>
          <button onClick={run(() => open(demoProject()))}>Beispiel: Beistelltisch</button>
          <button onClick={run(exportFile)}>Als Datei speichern</button>
          <button onClick={() => file.current?.click()}>Datei öffnen</button>
          {savedProjects().filter((p) => p.id !== project.id).map((p) => <button key={p.id} className="saved" onClick={run(() => openSaved(p.id))}>{p.name}</button>)}
          <button className="danger" onClick={run(() => { if (confirm(`„${project.name}“ auf allen Geräten löschen?`)) removeProject() })}>Projekt löschen</button>
        </div>
      </>}
      <input ref={file} type="file" accept=".json,application/json" hidden onChange={async (e) => {
        const f = e.target.files?.[0]
        e.target.value = ''
        if (!f) return
        try { importText(await f.text()); setShown(false) } catch { alert('Diese Datei ist kein gültiges MakerBench-Projekt.') }
      }} />
    </div>
  )
}

function Workspace() {
  const { project, tool, setTool, addWood, addBracket, selection, toolMiss, alignTo } = useStore()
  const [xray, setXray] = useState(false)
  const [glue, setGlue] = useState(false)
  const [fit, setFit] = useState(0)
  const holeActive = project.parts.some((p) => p.type === 'wood' && p.id === selection?.id && p.holes.some((h) => h.id === selection.holeId))
  const hint = tool === 'align' ? (alignTo ? 'Lage im Menü wählen. Ein weiteres Teil antippen, um es am selben Bezugsteil auszurichten.'
    : selection?.type === 'part' ? 'Jetzt das zweite Teil antippen, an dem ausgerichtet wird.' : 'Zuerst das Teil antippen, das sich bewegen soll.') : holeActive ? 'Am pinken Griff ziehen, um das Loch oder die ganze Reihe zu verschieben.' : TOOLS.find(([t]) => t === tool)![2]
  return (
    <div className={selection ? 'workspace open' : 'workspace'}>
      <div className="stage">
        <Scene xray={xray} glue={glue} fit={fit} />
        <div className="bar top">
          <select value="" aria-label="Teil hinzufügen" onChange={(e) => {
            const [type, id] = e.target.value.split('|')
            if (type === 'wood') addWood(id)
            else addBracket(id)
          }}>
            <option value="" disabled>+ Teil hinzufügen</option>
            <optgroup label="Leisten und Balken">{project.materials.filter((m) => m.kind === 'beam').map((m) => <option key={m.id} value={`wood|${m.id}`}>{m.name}</option>)}</optgroup>
            <optgroup label="Platten">{project.materials.filter((m) => m.kind === 'sheet').map((m) => <option key={m.id} value={`wood|${m.id}`}>{m.name}</option>)}</optgroup>
            <optgroup label="Winkel und Verbinder">{brackets.map((b) => <option key={b.id} value={`bracket|${b.id}`}>{b.name}</option>)}</optgroup>
          </select>
          <div className="group" role="group" aria-label="Werkzeug">
            {TOOLS.map(([t, label]) => <button key={t} aria-pressed={tool === t} onClick={() => setTool(t)}>{label}</button>)}
          </div>
          <div className="group">
            <button aria-pressed={xray} onClick={() => setXray(!xray)}>Durchsicht</button>
            <button aria-pressed={glue} onClick={() => setGlue(!glue)}>Leimflächen</button>
            <button onClick={() => setFit(fit + 1)}>Alles zeigen</button>
          </div>
        </div>
        {(toolMiss ?? hint) && <p className={toolMiss ? 'toolhint miss' : 'toolhint'} role="status">{toolMiss ?? hint}</p>}
        {project.parts.length === 0 && <p className="toolhint">Leeres Projekt. Oben links ein Teil hinzufügen.</p>}
      </div>
      <Inspector />
    </div>
  )
}

const STATUS: Record<SyncStatus, [string, string]> = {
  connecting: ['Verbinde …', 'Verbindung zum MakerBench-Server wird aufgebaut'],
  pending: ['Überträgt …', 'Änderungen werden übertragen'],
  synced: ['Abgeglichen', 'Alle Geräte haben denselben Stand'],
  offline: ['Offline', 'Der Server ist nicht erreichbar. Änderungen bleiben auf diesem Gerät und werden später abgeglichen.'],
}

export function App() {
  const { view, setView, undo, redo, past, future, saveError, syncStatus, notice } = useStore()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, select, textarea')) return
      const s = useStore.getState(), mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase()
      if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) s.redo(); else s.undo() }
      else if (mod && k === 'y') { e.preventDefault(); s.redo() }
      else if (s.view !== '3d') return
      else if (mod && k === 'd') { e.preventDefault(); s.duplicate() }
      else if (k === 'delete' || k === 'backspace') s.removeSelected()
      else if (k === 'escape') { s.select(null); s.setTool('move') }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">MakerBench</span>
        <ProjectMenu />
        <nav>{VIEWS.map(([v, l]) => <button key={v} aria-current={view === v ? 'page' : undefined} onClick={() => setView(v)}>{l}</button>)}</nav>
        <div className="history">
          <span className={`sync ${syncStatus}`} role="status" title={STATUS[syncStatus][1]}>{STATUS[syncStatus][0]}</span>
          <button onClick={undo} disabled={!past.length} aria-label="Rückgängig" title="Rückgängig">↶</button>
          <button onClick={redo} disabled={!future.length} aria-label="Wiederholen" title="Wiederholen">↷</button>
        </div>
      </header>
      {saveError && <p className="warn banner">Automatisches Speichern ist fehlgeschlagen. Bitte das Projekt über das Menü als Datei speichern.</p>}
      {notice && <p className="warn banner notice">{notice}<button onClick={() => useStore.setState({ notice: null })}>Verstanden</button></p>}
      {view === '3d' && <Workspace />}
      {view === 'cut' && <CutPlan />}
      {view === 'list' && <Lists />}
      {view === 'material' && <Materials />}
      {view === 'screws' && <ScrewHelp />}
    </div>
  )
}
