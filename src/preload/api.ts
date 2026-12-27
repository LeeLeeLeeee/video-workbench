// 화면과 주 프로세스가 주고받는 값. 자료형만 있다.
import type { Asset, FilmRoom, Assets, BundleInfo, Comment, Scene, SoundLibrary, SoundSamples, Video } from '../shared/types'

export type AgentTool = 'claude' | 'codex'

export interface View {
  root: string
  video: Video
  scenes: Scene[]
  comments: Comment[]
  sounds: SoundLibrary
  canUndo: boolean
  run: { scene: string; tool: AgentTool; activity: string; startedAt: string; stopping: boolean } | null
  /** 씬마다 승인을 기다리는 새 버전. */
  reviews: Record<string, Scene>
  /** 마지막 AI 실행이 실패한 이유. */
  failure: string | null
}

/** 바꾼 뒤의 값 전체. null은 씬을 지운다. */
export interface Edit { video?: Video; scenes?: Record<string, Scene | null>; sounds?: SoundLibrary }
/** 고른 WAV. 이 이름과 파일로 `edit`의 sounds에 넣으면 그때 프로젝트에 복사한다. silence는 앞 무음의 길이(ms)다. */
export interface PickedSound { name: string; file: string; silence: number }
export interface NewComment { scene: string; item: string; from: number; to: number; text: string }

export interface Folder { parent: string; names: string[]; unavailable?: boolean }
export interface Movie { title: string; count: number; ms: number; image: string }
export interface Recent extends Movie { root: string; time: number; missing?: boolean }
export interface StartInfo { folder: Folder; recent: Recent[]; home: string }

export interface FilmApi {
  current(): Promise<View | null>
  open(root?: string, previous?: string): Promise<View | null>
  start(): Promise<StartInfo>
  examples(): Promise<(Movie & { id: string })[]>
  folder(): Promise<Folder | null>
  create(parent: string, name: string, example: string): Promise<View>
  cover(root: string, image: string): Promise<void>
  forget(root: string): Promise<void>
  assets(): Promise<Assets>
  samples(): Promise<SoundSamples>
  pickSound(): Promise<PickedSound | null>
  edit(edit: Edit): Promise<void>
  undo(): Promise<boolean>
  rooms(): Promise<{ rooms: FilmRoom[]; errors: string[] }>
  previewRoom(id: string): Promise<Asset>
  addRoom(id: string, revision: string): Promise<string>
  bundles(): Promise<BundleInfo[]>
  addAsset(bundle: string): Promise<string>
  replaceAsset(name: string, id: string, revision: string): Promise<void>
  addComment(comment: NewComment): Promise<void>
  removeComment(id: string): Promise<void>
  send(scene: string, tool: AgentTool): Promise<void>
  stop(): Promise<void>
  approve(scene: string): Promise<void>
  reject(scene: string, again?: NewComment): Promise<void>
  saveStill(scene: string, ms: number): Promise<string>
  /** 저장한 파일의 경로와 그동안 바뀐 씬 번호. 취소하면 null. */
  exportVideo(): Promise<{ file: string; changed: number[] } | null>
  cancelExport(): Promise<void>
  onView(listener: (view: View) => void): () => void
  onExport(listener: (fraction: number) => void): () => void
}
