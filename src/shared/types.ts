export type Point = [number, number]
export type Transition = '컷' | '페이드' | '디더 디졸브'
export interface Video {
  title: string
  width: 320
  height: 180
  fps: 60
  // file is a basename relative to scenes/. transition is at the end of this scene.
  scenes: { id: string; file: string; transition: Transition }[]
}

type Base = { id: string; from?: number; to?: number }
export type AssetItem = Base & {
  asset: string
  animation: string
  speed: number
  flip: boolean
  scale: number
  foot: Point
  // Play the selected motion in this interval, otherwise show the base pose.
  play?: [number, number]
}
export type TextItem = Base & { text: string; center: Point; size: number; color?: string }
export type LineItem = Base & { line: Point[]; color: string }
export type Item = AssetItem | TextItem | LineItem
export type Effect = {
  id: string
  item: string
  at: { ms: number }
  ms: number
} & (
  | { effect: '리빌' | '디더 디졸브' | '라인 드로잉' }
  | { effect: '이동'; by: Point }
  | { effect: '딤'; amount: number }
)
export interface Scene {
  id: string
  title: string
  ms: number
  items: Item[]
  effects: Effect[]
  allowOverlap?: [string, string][]
  background?: string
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
  src: string // PNG data URL
  width: number
  height: number
  durations: number[]
  loop: boolean
  foot: Point
}
export interface Asset {
  name: string
  motions: Record<string, Motion>
}
export type Assets = Record<string, Asset>
export interface Project {
  video: Video
  scenes: Scene[]
  assets: Assets
  comments: Comment[]
}
export interface Box { id: string; x: number; y: number; w: number; h: number }
export interface Issue {
  scene: string
  ms: number
  message: string
  kind: '화면 밖' | '겹침' | '빈 화면' | '없는 에셋'
  items: string[]
  boxes: Box[]
}

export interface BundleInfo {
  id: string
  name: string
  preview: string
  animations: string[]
}
