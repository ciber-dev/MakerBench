import type { Objective } from '../model/types'

/**
 * Zuschnittoptimierung für Stangen (1D) und Platten (2D, Guillotine-Schnitte).
 * Startlösungen per Best-Fit, danach „Ruin & Recreate“: einzelne Stangen/Platten werden
 * aufgelöst und neu gepackt, solange das Ergebnis nicht schlechter wird.
 */
export interface Piece { id: string; l: number; w: number }
export interface StockType { id: string; l: number; w: number; price: number; qty: number | null }
export interface Placed { piece: Piece; x: number; y: number; rotated: boolean }
interface Free { x: number; y: number; l: number; w: number }
export interface Bin { stock: StockType; placed: Placed[]; free: Free[] }
export interface Result {
  bins: Bin[]
  unplaced: Piece[]
  cost: number
  /** Verschnitt in mm (1D) bzw. mm² (2D), inkl. Sägespalt */
  waste: number
  used: number
}
export interface Options { mode: '1d' | '2d'; kerf: number; objective: Objective; rotate?: boolean; iterations?: number }

const EPS = 1e-6

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function optimize(pieces: Piece[], stocks: StockType[], opt: Options): Result {
  const { kerf, objective } = opt
  const flat = opt.mode === '2d'
  const rand = rng(42)
  const size = (s: { l: number; w: number }) => (flat ? s.l * s.w : s.l)
  const orientations = () => (flat && opt.rotate ? [false, true] : [false])
  const inside = (p: Piece, f: { l: number; w: number }, r: boolean) =>
    (r ? p.w : p.l) <= f.l + EPS && (!flat || (r ? p.l : p.w) <= f.w + EPS)
  const open = (stock: StockType): Bin => ({ stock, placed: [], free: [{ x: 0, y: 0, l: stock.l, w: stock.w }] })

  /** Bester freier Platz; score klein = passt genau. */
  function find(bin: Bin, p: Piece) {
    let best: { i: number; r: boolean; score: number } | null = null
    bin.free.forEach((f, i) => {
      for (const r of orientations()) {
        if (!inside(p, f, r)) continue
        const dl = f.l - (r ? p.w : p.l), dw = flat ? f.w - (r ? p.l : p.w) : 0
        const score = flat ? Math.min(dl, dw) : dl
        if (!best || score < best.score) best = { i, r, score }
      }
    })
    return best as { i: number; r: boolean; score: number } | null
  }

  function place(bin: Bin, p: Piece, at: { i: number; r: boolean }, splitLong: boolean): Bin {
    const f = bin.free[at.i]
    const l = at.r ? p.w : p.l, w = at.r ? p.l : p.w
    const rl = f.l - l - kerf, rw = f.w - w - kerf
    const free = bin.free.filter((_, i) => i !== at.i)
    if (!flat) {
      if (rl > EPS) free.push({ x: f.x + l + kerf, y: 0, l: rl, w: f.w })
    } else if (splitLong) {
      if (rl > EPS) free.push({ x: f.x + l + kerf, y: f.y, l: rl, w: f.w })
      if (rw > EPS) free.push({ x: f.x, y: f.y + w + kerf, l, w: rw })
    } else {
      if (rl > EPS) free.push({ x: f.x + l + kerf, y: f.y, l: rl, w })
      if (rw > EPS) free.push({ x: f.x, y: f.y + w + kerf, l: f.l, w: rw })
    }
    return { stock: bin.stock, placed: [...bin.placed, { piece: p, x: f.x, y: f.y, rotated: at.r }], free }
  }

  const available = (bins: Bin[], s: StockType) =>
    s.qty === null || bins.reduce((n, b) => n + (b.stock.id === s.id ? 1 : 0), 0) < s.qty
  const rate = (s: StockType) => (objective === 'cost' ? s.price / size(s) : size(s))

  type Solution = { bins: Bin[]; unplaced: Piece[] }

  function insert(start: Bin[], order: Piece[], random: boolean): Solution {
    const bins = [...start], unplaced: Piece[] = []
    for (const p of order) {
      let target = -1, spot: ReturnType<typeof find> = null
      bins.forEach((b, i) => {
        const s = find(b, p)
        if (s && (!spot || s.score < spot.score)) { spot = s; target = i }
      })
      const split = random ? rand() < 0.5 : true
      if (spot) { bins[target] = place(bins[target], p, spot, split); continue }
      const options = stocks.filter((s) => available(bins, s) && orientations().some((r) => inside(p, s, r)))
        .sort((a, b) => rate(a) - rate(b))
      if (!options.length) { unplaced.push(p); continue }
      const bin = open(options[random && rand() < 0.6 ? Math.floor(rand() * options.length) : 0])
      bins.push(place(bin, p, find(bin, p)!, split))
    }
    // Jede Stange/Platte durch die günstigste ersetzen, auf die ihr Inhalt noch passt
    for (let i = 0; i < bins.length; i++) {
      const rest = bins.filter((_, k) => k !== i)
      const cheaper = stocks
        .filter((s) => less([s.price, size(s)], [bins[i].stock.price, size(bins[i].stock)]) && available(rest, s))
        .sort((a, b) => (less([a.price, size(a)], [b.price, size(b)]) ? -1 : 1))
      for (const s of cheaper) {
        const packed = repack(bins[i], s)
        if (packed) { bins[i] = packed; break }
      }
    }
    return { bins, unplaced }
  }

  const less = (a: [cost: number, size: number], b: [cost: number, size: number]) => {
    const [a1, a2, b1, b2] = objective === 'cost' ? [a[0], a[1], b[0], b[1]] : [a[1], a[0], b[1], b[0]]
    return a1 < b1 - EPS || (a1 < b1 + EPS && a2 < b2 - EPS)
  }

  function repack(bin: Bin, stock: StockType): Bin | null {
    for (const split of flat ? [true, false] : [true]) {
      let next: Bin | null = open(stock)
      for (const { piece } of [...bin.placed].sort((a, b) => size(b.piece) - size(a.piece))) {
        const spot = find(next, piece)
        if (!spot) { next = null; break }
        next = place(next, piece, spot, split)
      }
      if (next) return next
    }
    return null
  }

  const missing = (s: Solution) => s.unplaced.reduce((n, p) => n + size(p), 0)
  const totals = (s: Solution): [number, number] => [
    s.bins.reduce((n, b) => n + b.stock.price, 0), s.bins.reduce((n, b) => n + size(b.stock), 0),
  ]
  /** Bei Gleichstand: lieber wenige volle Stangen und ein großer Rest als viele kleine Reste. */
  const compactness = (s: Solution) => s.bins.reduce((n, b) => n + Math.max(0, ...b.free.map(size)) ** 2, 0)
  function compare(a: Solution, b: Solution) {
    const m = missing(a) - missing(b)
    if (Math.abs(m) > EPS) return m
    const ta = totals(a), tb = totals(b)
    if (less(ta, tb)) return -1
    if (less(tb, ta)) return 1
    return compactness(b) - compactness(a)
  }

  const byLength = [...pieces].sort((a, b) => b.l - a.l || b.w - a.w)
  const bySize = [...pieces].sort((a, b) => size(b) - size(a))
  const byWidth = [...pieces].sort((a, b) => b.w - a.w || b.l - a.l)
  let best = [byLength, bySize, byWidth].map((o) => insert([], o, false)).reduce((a, b) => (compare(b, a) < 0 ? b : a))

  const iterations = opt.iterations ?? Math.max(300, Math.min(4000, Math.round(120_000 / Math.max(1, pieces.length))))
  let current = best
  for (let k = 0; k < iterations && pieces.length > 1; k++) {
    const restart = k % 25 === 0
    const drop = new Set<number>()
    if (!restart) {
      const n = Math.min(current.bins.length, 1 + Math.floor(rand() * 4))
      while (drop.size < n) drop.add(Math.floor(rand() * current.bins.length))
    }
    const kept = restart ? [] : current.bins.filter((_, i) => !drop.has(i))
    const loose = restart
      ? pieces
      : [...current.unplaced, ...current.bins.flatMap((b, i) => (drop.has(i) ? b.placed.map((x) => x.piece) : []))]
    const noise = rand() * 0.6
    const order = loose.map((p) => ({ p, key: size(p) * (1 - noise * rand()) })).sort((a, b) => b.key - a.key).map((x) => x.p)
    const next = insert(kept, order, true)
    if (compare(next, current) <= 0) current = next
    if (compare(current, best) < 0) best = current
    else if (restart) current = best
  }

  const [cost, total] = totals(best)
  const used = best.bins.reduce((n, b) => n + b.placed.reduce((m, x) => m + size(x.piece), 0), 0)
  return { ...best, cost, waste: total - used, used }
}
