import type { Material, Stock, WoodType } from './types'

const beam = (
  id: string, name: string, thickness: number, width: number, color: string,
  stocks: [length: number, price: number][], wood: WoodType = 'soft',
): Material => ({
  id, name, kind: 'beam', wood, width, thickness, grain: true, color,
  stocks: stocks.map(([length, price], i): Stock => ({ id: `${id}-${i}`, length, width, price, qty: null })),
})

const sheet = (
  id: string, name: string, thickness: number, wood: WoodType, grain: boolean, color: string,
  stocks: [length: number, width: number, price: number][],
): Material => ({
  id, name, kind: 'sheet', wood, width: 0, thickness, grain, color,
  stocks: stocks.map(([length, width, price], i): Stock => ({ id: `${id}-${i}`, length, width, price, qty: null })),
})

/** Startkatalog. Die Preise sind nur Beispielwerte und müssen angepasst werden. */
export const defaultMaterials = (): Material[] => [
  beam('latte-24-48', 'Latte Fichte 24×48', 24, 48, '#e2bd83', [[2000, 2.5], [3000, 3.6]]),
  beam('brett-18-95', 'Glattkantbrett 18×95', 18, 95, '#e8c892', [[2000, 6], [2500, 7.2]]),
  beam('rahmen-45-45', 'Rahmenholz 45×45', 45, 45, '#d9ae6e', [[2000, 6.5], [2500, 7.9], [3000, 9.2]]),
  beam('kvh-60-60', 'KVH 60×60', 60, 60, '#d3a562', [[3000, 11], [5000, 17.5]]),
  beam('kvh-60-120', 'KVH 60×120', 60, 120, '#cc9c58', [[3000, 21], [5000, 34]]),
  sheet('leimholz-18', 'Leimholz Fichte 18', 18, 'soft', true, '#ecd0a0', [[1200, 600, 17], [2000, 600, 28], [2500, 600, 36]]),
  sheet('multiplex-18', 'Multiplex Birke 18', 18, 'board', true, '#ead9b5', [[2500, 1250, 98], [1250, 1250, 56]]),
  sheet('osb-18', 'OSB/3 18', 18, 'board', false, '#cfa66a', [[2500, 1250, 34], [2050, 675, 17]]),
  sheet('mdf-16', 'MDF 16', 16, 'board', false, '#b89672', [[2800, 2070, 62], [1200, 600, 12]]),
]

export interface BracketSpec {
  id: string
  name: string
  a: number
  /** 0 = Flachverbinder */
  b: number
  width: number
  t: number
  holeD: number
  /** Lochmitten: Abstand von der Ecke, Abstand von der Mittellinie */
  holesA: [number, number][]
  holesB: [number, number][]
}

const angle = (a: number, width: number, t: number, holeD: number, holes: [number, number][]): BracketSpec => ({
  id: `winkel-${a}-${width}`, name: `Winkel ${a}×${a}×${width}`, a, b: a, width, t, holeD, holesA: holes, holesB: holes,
})

export const brackets: BracketSpec[] = [
  angle(40, 15, 2, 4.5, [[15, 0], [32, 0]]),
  angle(50, 35, 2.5, 5, [[18, -9], [18, 9], [39, 0]]),
  angle(70, 55, 2.5, 5, [[25, -16], [25, 16], [55, -16], [55, 16]]),
  angle(90, 65, 2.5, 5, [[30, -20], [30, 20], [55, 0], [75, -20], [75, 20]]),
  {
    id: 'flach-100-35', name: 'Flachverbinder 100×35', a: 100, b: 0, width: 35, t: 2.5, holeD: 5,
    holesA: [[12, 0], [35, 0], [65, 0], [88, 0]], holesB: [],
  },
]

export const bracketById = (id: string) => brackets.find((b) => b.id === id) ?? brackets[0]
