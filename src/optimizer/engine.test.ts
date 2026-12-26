import { describe, expect, it } from 'vitest'
import { optimize, type Options, type Piece, type Result, type StockType } from './engine'

const bars = (...l: number[]): Piece[] => l.map((x, i) => ({ id: String(i), l: x, w: 50 }))
const stock = (id: string, l: number, price: number, qty: number | null = null, w = 50): StockType => ({ id, l, w, price, qty })
const o1 = (o: Partial<Options> = {}): Options => ({ mode: '1d', kerf: 3, objective: 'cost', ...o })

function check(r: Result, pieces: Piece[], kerf: number) {
  expect([...r.bins.flatMap((b) => b.placed.map((p) => p.piece.id)), ...r.unplaced.map((p) => p.id)].sort())
    .toEqual(pieces.map((p) => p.id).sort())
  for (const b of r.bins) {
    const rects = b.placed.map((p) => ({ x: p.x, y: p.y, l: p.rotated ? p.piece.w : p.piece.l, w: p.rotated ? p.piece.l : p.piece.w }))
    rects.forEach((a, i) => {
      expect(a.x + a.l).toBeLessThanOrEqual(b.stock.l + 1e-6)
      expect(a.y + a.w).toBeLessThanOrEqual(b.stock.w + 1e-6)
      rects.slice(i + 1).forEach((c) => {
        const apart = a.x + a.l + kerf <= c.x + 1e-6 || c.x + c.l + kerf <= a.x + 1e-6
          || a.y + a.w + kerf <= c.y + 1e-6 || c.y + c.w + kerf <= a.y + 1e-6
        expect(apart).toBe(true)
      })
    })
  }
}

/** Vollständige Suche über alle Aufteilungen. */
function bruteCost(pieces: Piece[], stocks: StockType[], kerf: number) {
  let best = Infinity
  const groups: number[][] = []
  const price = (g: number[]) => {
    const need = g.reduce((a, b) => a + b, 0) + (g.length - 1) * kerf
    return Math.min(...stocks.filter((s) => s.l >= need).map((s) => s.price), Infinity)
  }
  const go = (i: number) => {
    if (i === pieces.length) { best = Math.min(best, groups.reduce((n, g) => n + price(g), 0)); return }
    for (const g of groups) { g.push(pieces[i].l); if (price(g) < Infinity) go(i + 1); g.pop() }
    groups.push([pieces[i].l]); go(i + 1); groups.pop()
  }
  go(0)
  return best
}

describe('Stangenzuschnitt', () => {
  it('rechnet den Sägespalt mit', () => {
    expect(optimize(bars(1000, 1000), [stock('a', 2000, 5)], o1()).bins).toHaveLength(2)
    expect(optimize(bars(1000, 1000), [stock('a', 2003, 5)], o1()).bins).toHaveLength(1)
    expect(optimize(bars(1000, 1000), [stock('a', 2000, 5)], o1({ kerf: 0 })).bins).toHaveLength(1)
  })

  it('erreicht bei kleinen Aufgaben das echte Kostenoptimum', () => {
    let seed = 7
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const stocks = [stock('a', 2000, 6.5), stock('b', 2500, 7.9), stock('c', 3000, 9.2)]
    for (let k = 0; k < 25; k++) {
      const pieces = bars(...Array.from({ length: 8 }, () => 200 + rnd(1300)))
      const r = optimize(pieces, stocks, o1())
      check(r, pieces, 3)
      expect(r.cost).toBeCloseTo(bruteCost(pieces, stocks, 3), 6)
    }
  })

  it('unterscheidet Kosten und Verschnitt', () => {
    const stocks = [stock('kurz', 1000, 10), stock('lang', 3000, 4)]
    expect(optimize(bars(990), stocks, o1()).bins[0].stock.id).toBe('lang')
    expect(optimize(bars(990), stocks, o1({ objective: 'waste' })).bins[0].stock.id).toBe('kurz')
  })

  it('nutzt Reststücke nur so oft wie vorhanden und meldet zu lange Teile', () => {
    const pieces = bars(900, 900, 900, 5000)
    const r = optimize(pieces, [stock('rest', 1000, 0, 1), stock('neu', 2000, 6)], o1())
    check(r, pieces, 3)
    expect(r.bins.filter((b) => b.stock.id === 'rest')).toHaveLength(1)
    expect(r.cost).toBe(6)
    expect(r.unplaced.map((p) => p.l)).toEqual([5000])
  })
})

describe('Plattenzuschnitt', () => {
  const plate = stock('p', 2500, 98, null, 1250)
  it('bleibt überschneidungsfrei und innerhalb der Platte', () => {
    const pieces = Array.from({ length: 24 }, (_, i) => ({ id: String(i), l: 300 + ((i * 137) % 700), w: 150 + ((i * 71) % 400) }))
    for (const rotate of [true, false]) {
      const r = optimize(pieces, [plate, stock('k', 1250, 56, null, 1250)], { mode: '2d', kerf: 3, objective: 'cost', rotate })
      check(r, pieces, 3)
      expect(r.unplaced).toHaveLength(0)
      if (!rotate) expect(r.bins.every((b) => b.placed.every((p) => !p.rotated))).toBe(true)
      expect(r.used / (r.used + r.waste)).toBeGreaterThan(0.7)
    }
  })
  it('dreht nur ohne Maserung', () => {
    const p = [{ id: 'a', l: 1200, w: 2400 }]
    const o: Options = { mode: '2d', kerf: 3, objective: 'cost' }
    expect(optimize(p, [plate], { ...o, rotate: false }).unplaced).toHaveLength(1)
    expect(optimize(p, [plate], { ...o, rotate: true }).unplaced).toHaveLength(0)
  })
})
