import { useEffect, useState, type ReactNode } from 'react'

export const nf = (n: number, digits = 1) => n.toLocaleString('de', { maximumFractionDigits: digits })
export const eur = (n: number) => n.toLocaleString('de', { style: 'currency', currency: 'EUR' })

/** Zahlenfeld: übernimmt erst bei Enter/Verlassen, versteht Komma, hält Grenzen ein. */
export function Num({ label, value, onChange, unit = 'mm', min = -Infinity, max = Infinity }: {
  label: string; value: number; onChange: (n: number) => void; unit?: string; min?: number; max?: number
}) {
  const show = (n: number) => String(Math.round(n * 100) / 100).replace('.', ',')
  const [text, setText] = useState(show(value))
  useEffect(() => setText(show(value)), [value])
  const commit = () => {
    const n = Number(text.trim().replace(',', '.'))
    if (text.trim() === '' || !Number.isFinite(n)) { setText(show(value)); return }
    const next = Math.min(max, Math.max(min, n))
    setText(show(next))
    if (text !== show(value) && next !== value) onChange(next)
  }
  return (
    <label className="field">
      <span>{label}</span>
      <span className="box">
        <input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} onBlur={commit}
          onFocus={(e) => e.target.select()} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
        {unit && <i>{unit}</i>}
      </span>
    </label>
  )
}

export function Text({ label, value, onChange, optional }: { label: string; value: string; optional?: boolean; onChange: (s: string) => void }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  return (
    <label className="field">
      <span>{label}</span>
      <span className="box">
        <input value={text} onChange={(e) => setText(e.target.value)}
          onBlur={() => { const t = text.trim(); if (!t && !optional) setText(value); else if (t !== value) onChange(t) }}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
      </span>
    </label>
  )
}

export function Choice<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: [T, string][]; onChange: (v: T) => void
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  )
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="section"><h3>{title}</h3>{children}</section>
}
