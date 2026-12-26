// Alle Längen in mm, alle Winkel in Grad.
export type Vec3 = [number, number, number]

export type WoodType = 'soft' | 'hard' | 'board'

export interface Stock {
  id: string
  length: number
  /** Nur bei Platten relevant. */
  width: number
  price: number
  /** null = beliebig nachkaufbar, sonst vorhandene Stückzahl (z. B. Reststücke). */
  qty: number | null
}

export interface Material {
  id: string
  name: string
  kind: 'beam' | 'sheet'
  wood: WoodType
  /** Querschnittsbreite; nur bei Leisten/Balken. */
  width: number
  thickness: number
  /** Platten: Maserung läuft in Längsrichtung, Teile dürfen nicht gedreht werden. */
  grain: boolean
  color: string
  stocks: Stock[]
}

export type Face = 'top' | 'bottom' | 'front' | 'back' | 'start' | 'end'

export interface Hole {
  id: string
  face: Face
  u: number
  v: number
  d: number
  /** null = durchgehend */
  depth: number | null
  /** Senkdurchmesser, 0 = keine Senkung */
  countersink: number
}

export interface EndCut {
  /** Gehrung über die Breite. Positiv: Vorderkante (+Z) ist die lange Seite. */
  miter: number
  /** Neigung über die Dicke. Positiv: Oberseite (+Y) ist die lange Seite. */
  bevel: number
}

/** Lokale Achsen: X = Länge, Y = Dicke, Z = Breite; Ursprung in der Mitte. */
export interface WoodPart {
  id: string
  type: 'wood'
  name: string
  materialId: string
  /** Größte Länge (Spitze zu Spitze). */
  length: number
  /** Nur bei Platten; Balken nehmen die Breite aus dem Material. */
  width: number
  position: Vec3
  rotation: Vec3
  start: EndCut
  end: EndCut
  holes: Hole[]
}

/** Ursprung in der Außenecke: Schenkel A entlang +X, Schenkel B entlang +Y. */
export interface BracketPart {
  id: string
  type: 'bracket'
  name: string
  bracketId: string
  position: Vec3
  rotation: Vec3
}

export type Part = WoodPart | BracketPart

export type ScrewHead = 'senk' | 'pan'

export interface ScrewSpec {
  d: number
  length: number
  head: ScrewHead
}

/** Position und Richtung sind lokal zum Teil, durch das geschraubt wird. */
export interface Screw extends ScrewSpec {
  id: string
  partId: string
  position: Vec3
  direction: Vec3
  /** true = Größe folgt immer der Empfehlung */
  auto: boolean
}

export type Objective = 'cost' | 'waste'

export interface Project {
  version: 1
  id: string
  name: string
  parts: Part[]
  screws: Screw[]
  materials: Material[]
  kerf: number
  objective: Objective
}

export const uid = () =>
  // crypto.randomUUID gibt es nur über HTTPS – im Heimnetz läuft das Tablet oft über HTTP.
  Date.now().toString(36) + Math.random().toString(36).slice(2, 9)
