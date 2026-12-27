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

/** Reihe aus Schrauben oder Bohrungen. Die Position entlang der Achse ergibt sich aus diesen Angaben. */
export interface Row {
  id: string
  /** Lokale Achse des Teils: 0 = Länge, 1 = Dicke, 2 = Breite */
  axis: 0 | 1 | 2
  index: number
  /** Mindestens 2 */
  count: number
  startGap: number
  /** Im festen Raster ohne Wirkung */
  endGap: number
  /** Festes Raster ab startGap; ohne Angabe wird zwischen den Rändern gleichmäßig verteilt */
  pitch?: number
}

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
  /** Eigener Name, z. B. „Regalböden links“; in einer Reihe bei allen Löchern gleich */
  label?: string
  row?: Row
}

export interface EndCut {
  /** Gehrung über die Breite. Positiv: Vorderkante (+Z) ist die lange Seite. */
  miter: number
  /** Neigung über die Dicke. Positiv: Oberseite (+Y) ist die lange Seite. */
  bevel: number
}

export type EdgeKey = `${'top' | 'bottom'}-${'front' | 'back' | 'start' | 'end'}` | `${'front' | 'back'}-${'start' | 'end'}`

/** Ein Durchgang mit der Kantenfräse: ein Profil auf beliebig vielen Kanten des Teils */
export interface Route {
  id: string
  /** Abrunden, 45°-Fase oder Schräge mit eigenem Winkel */
  kind: 'round' | 'chamfer' | 'bevel'
  /** Radius bzw. Breite auf der Fläche */
  size: number
  /** Nur bei Schrägen: Maß auf der angrenzenden Seite */
  depth: number
  edges: EdgeKey[]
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
  /** Fehlt bei Teilen aus älteren Versionen */
  routes?: Route[]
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
  row?: Row
}

/** Sitzt in der Fuge zwischen zwei Teilen: Position auf der Fläche des Teils, Richtung ins Gegenstück (lokal). */
export interface Dowel {
  id: string
  partId: string
  position: Vec3
  direction: Vec3
  d: number
  length: number
  auto: boolean
  row?: Row
}

/** Sitzt an der Kante einer Tür oder Klappe; die Korpusseite wird aus der Lage der Teile ermittelt. */
export interface Hinge {
  id: string
  /** Tür oder Klappe */
  partId: string
  /** Topfscharnier oder Scharnier mit zwei Lappen */
  kind: 'cup' | 'butt'
  /** Nur bei Lappen: außen aufgeschraubt oder in der Fuge */
  mount: 'outside' | 'between'
  /** Mitte auf der Schmalseite der Tür, Richtung ins Holz (lokal) */
  position: Vec3
  direction: Vec3
  /** Topfdurchmesser bzw. Länge des Scharniers, gilt nur ohne auto */
  size: number
  auto: boolean
  /** Holz zwischen Türkante und Topf; ohne Angabe passend zum Aufschlag */
  cupGap?: number
  row?: Row
}

export type Objective = 'cost' | 'waste'

export interface Project {
  version: 1
  id: string
  name: string
  parts: Part[]
  screws: Screw[]
  dowels: Dowel[]
  hinges: Hinge[]
  /** Abweichungen von der Vorgabe „gedübelt = geleimt“, je Teilepaar */
  glue: Record<string, boolean>
  materials: Material[]
  kerf: number
  objective: Objective
}

export const uid = () =>
  // crypto.randomUUID gibt es nur über HTTPS – im Heimnetz läuft das Tablet oft über HTTP.
  Date.now().toString(36) + Math.random().toString(36).slice(2, 9)
