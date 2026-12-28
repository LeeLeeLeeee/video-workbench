export type Point = [number, number]
export type Transition = '컷' | '페이드' | '디더 디졸브'
export interface Marker { id: string; name: string; ms: number; endOf?: string }
export type MarkerRef = { marker: string; plus?: number }
export type At = { ms: number } | MarkerRef | { after: string; plus?: number }
export interface SoundClip { id: string; sound: string; at: At; volume: number; pan?: 'left' | 'right'; fadeOut?: number; hidden?: true }
export interface SoundInfo { file: string; skip: number; source: string; license: string; checked: string }
export type SoundLibrary = Record<string, SoundInfo>
export type SoundSamples = Record<string, Float32Array[]> // 48 kHz mono or [left, right], before skip and gain
export interface Video {
  backgroundSound?: { sound: string; volume: number; fade: [number, number] }
  title: string
  width: 320
  height: 180
  fps: 60
  // file is a basename relative to scenes/. transition is at the end of this scene.
  scenes: { id: string; file: string; transition: Transition }[]
}

type Base = { id: string; from?: number | MarkerRef; to?: number | MarkerRef }
type Trimmable = Base & { beforeTrim?: Pick<Base, 'from' | 'to'> }
export type AssetItem = Trimmable & {
  asset: string
  animation: string
  speed: number
  // 1-based first cut of the looping motion. Omit for the original order.
  startCut?: number
  flip: boolean
  scale: number
  foot: Point
  // Play the selected motion in this interval, otherwise show the base pose.
  play?: [number, number]
  // Background layer. 0 stays with the camera, 1 is the floor the characters stand on, above 1 is nearer.
  // Layers are left out of the overlap and off-screen checks.
  background?: string
  depth?: number
  // Repeat sideways without end.
  tile?: boolean
}
/** speaker는 씬 안 인물 ID다. null은 해설, 생략은 화자를 지정하지 않은 옛 자막이다. */
export type TextItem = Base & { text: string; speaker?: string | null; wrap?: number; center: Point; size: number; color?: string; edge?: { kind: '테두리' | '받침'; color: string } }
export type LineItem = Trimmable & { line: Point[]; color: string }
export type Item = AssetItem | TextItem | LineItem
export type Ease = '가속' | '감속' | '부드럽게'
type EffectBase = { id: string; at: At } & ({ ms: number; until?: never } | { until: MarkerRef; ms?: never })
// Runs on one item. Slowed by 히트스톱 and 슬로 모션.
export type ItemEffect = EffectBase & { item: string } & (
  | { effect: '리빌' | '디더 디졸브' | '라인 드로잉' }
  | { effect: '이동'; by: Point; ease?: Ease; reverse?: boolean }
  | { effect: '딤'; amount: number }
  // Degrees, clockwise around the foot point. swing sways that many times and settles.
  | { effect: '회전'; turn: number; ease?: Ease; swing?: number }
  | { effect: '동작'; animation: string; speed?: number }
  // Ghosts of where the item was gap ms ago, 2 gap ms ago and so on.
  | { effect: '잔상'; count: number; gap: number; color: string }
)
// A value that holds for the whole effect. fade is [ms to rise, ms to fall].
type Level = { amount: number; fade?: [number, number] }
// Runs on the whole picture, so item is ''. Positions are scene coordinates.
export type ScreenEffect = EffectBase & { item: ''; cut?: number } & (
  | { effect: '카메라'; center?: Point; follow?: string; zoom?: number; ease?: Ease }
  | { effect: '흔들림'; power: number; seed?: number }
  | { effect: '히트스톱' }
  | { effect: '슬로 모션'; rate: number }
  | { effect: '스피드 라인'; count: number; length: number; color: string; angle?: number; center?: Point; inner?: number; behind?: string; seed?: number }
  | Particles
  | { effect: '파동'; center: Point; radius: number; width: number; power: number; rings?: number; squash?: number; color?: string; broken?: number }
  | { effect: '색 분리'; angle?: number } & Level
  | { effect: '방향 블러'; angle?: number } & Level
  | { effect: '블룸'; threshold: number } & Level
  | { effect: '비네트' } & Level
  // keep: hues that stay in color.
  | { effect: '색 빼기'; keep?: string[] } & Level
  | { effect: '빛줄기'; center: Point; angle: number; width: number; length: number; color: string } & Level
  | { effect: '임팩트 프레임'; colors: [string, string]; threshold?: number }
)
export type Particles = {
  effect: '입자'
  count: number
  area: [number, number, number, number]
  life: number
  speed: [number, number]
  angle: number
  spread: number
  colors: string[]
  size?: number
  gravity?: number
  floor?: number
  to?: Point
  asset?: string
  spin?: number
  full?: boolean
  depth?: number
  behind?: string
  seed?: number
}
export type Effect = ItemEffect | ScreenEffect
export interface Scene {
  id: string
  title: string
  ms: number
  fullMs?: number
  items: Item[]
  effects: Effect[]
  markers?: Marker[]
  sounds?: SoundClip[]
  allowOverlap?: [string, string][]
  // An asset name or a #rrggbb color.
  background?: string
}
type NumericItem<T> = T extends Item ? Omit<T, 'from' | 'to'> & { from?: number; to?: number } : never
type NumericEffect<T> = T extends Effect ? Omit<T, 'at' | 'ms' | 'until'> & { at: { ms: number }; ms: number } : never
export type ResolvedItem = NumericItem<Item>
export type ResolvedEffect = NumericEffect<Effect>
export type ResolvedScreenEffect = NumericEffect<ScreenEffect>
export interface ResolvedScene extends Scene {
  items: ResolvedItem[]
  effects: ResolvedEffect[]
  sounds?: (Omit<SoundClip, 'at'> & { at: { ms: number } })[]
}
export interface Comment {
  id: string
  scenes: string[]
  item: string
  from: number
  to: number
  text: string
  state: '대기' | '실행 중' | '검토' | '승인' | '반려'
}
export interface Motion {
  strides?: number[]
  hold?: number
  src: string // PNG data URL
  width: number
  height: number
  durations: number[]
  loop: boolean
  foot: Point
}
export interface FilmRoom {
  id: string
  key: string
  game: string
  room: string
  sent: number
  edition: number
  view: 'side' | 'top-down' | 'quarter'
  size: Point
  first: Point
  notes: string[]
  layers: { file: string; at: Point; plane: number | 'back' | 'front'; speed: number; repeat?: 'x'; durations?: number[] }[]
}
export interface Asset {
  room?: FilmRoom
  layers?: { id: string; speed: number; repeat?: 'x'; front?: boolean }[]
  portrait?: { face: [number, number, number, number]; bottom: number; facing: 'left' | 'right' | 'front' }
  id: string
  kind: string
  revision: string
  name: string
  motions: Record<string, Motion>
}
export type Assets = Record<string, Asset>
export interface Project {
  video: Video
  scenes: Scene[]
  assets: Assets
  comments: Comment[]
  sounds?: SoundLibrary
  samples?: SoundSamples
}
export interface Box { id: string; x: number; y: number; w: number; h: number }
export interface Issue {
  scene: string
  ms: number
  message: string
  kind: '화면 밖' | '겹침' | '빈 화면' | '없는 에셋' | '시작 컷' | '시각' | '소리' | '묻힘'
  items: string[]
  boxes: Box[]
}

export interface BundleInfo {
  id: string
  kind: string
  revision: string
  missingLoop: string[]
  name: string
  preview: string
  animations: string[]
}
