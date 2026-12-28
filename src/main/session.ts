// 연 프로젝트 하나의 상태. 저장, 되돌리기, AI 실행, 승인을 맡는다. Electron을 쓰지 않는다.
import { isDeepStrictEqual } from 'node:util'
import { afterTimingEdit, outsideScene, resolveScene } from '../shared/time'
import { isLayer, layersOf } from '../shared/background'
import { randomUUID } from 'node:crypto'
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { importBundle, replaceBundle } from '../core/assets'
import { loadProject, readJson, saveJson } from '../core/files'
import { decodeWav, silenceMs } from '../core/sound'
import { commentsSchema, sceneSchema, soundsSchema, videoSchema } from '../shared/schema'
import type { Comment, Project, Scene, SoundLibrary, SoundSamples, Video } from '../shared/types'
import type { Edit, NewComment, PickedSound, View } from '../preload/api'
import { startAgent, type AgentRun, type AgentTool } from './agent'
import { serveFilm } from './filmServer'

type RunState = '실행 중' | '검토' | '승인' | '반려' | '멈춤' | '실패'
interface RunRecord {
  id: string
  scene: string
  /** scenes/ 아래 파일 이름. */
  file: string
  tool: AgentTool
  state: RunState
  startedAt: string
  comments: string[]
  reason?: string
}

/** 되돌리기 한 번. 고치기 전의 내용이고, null은 없던 파일이다. */
interface Undo { files: Record<string, unknown>; review?: string; restore?: () => Promise<Project['assets']> }

/** 실행 사본에 넣는 것. runs/와 뽑은 영상은 넣지 않는다. */
const COPIED = ['AGENTS.md', 'CLAUDE.md', 'video.json', 'script.json', 'comments.json', 'scenes', 'assets', 'sounds']
const SOUNDS = 'sounds/sounds.json'
const HISTORY_LIMIT = 100

const RUN_ID = /^[\w-]+$/

export class Session {
  private undos: Undo[] = []
  private live: { record: RunRecord; agent: AgentRun | null; activity: string; stopping: boolean } | null = null
  private reviews = new Map<string, { record: RunRecord; scene: Scene }>()
  private queue: Promise<unknown> = Promise.resolve()
  private lastFailure: string | null = null
  private picked: { file: string; bytes: Buffer; samples: Float32Array[] } | null = null

  private constructor(readonly root: string, private project: Project, private hashes: Record<string, string>,
    private readonly film: { program: string; script: string }, private readonly changed: () => void) {}

  static async open(root: string, film: { program: string; script: string }, changed: () => void): Promise<Session> {
    const { hashes, ...project } = await loadProject(root)
    // 검사한 값은 키 순서가 바뀐다. 파일에 적힌 순서를 그대로 이어 쓰려고 원래 값을 읽는다.
    project.scenes = await Promise.all(project.video.scenes.map(async ({ file }) => {
      const { data, hash } = await readJson(join(root, 'scenes', file))
      if (hash !== hashes[`scenes/${file}`]) throw new Error('여는 동안 파일이 바뀌었습니다. 다시 열어 주세요.')
      return data as Scene
    }))
    const session = new Session(root, project, hashes, film, changed)
    await session.restoreRuns()
    return session
  }

  view(): View {
    return {
      root: this.root,
      video: this.project.video,
      scenes: this.project.scenes,
      comments: this.project.comments,
      sounds: this.sounds,
      canUndo: this.undos.length > 0,
      run: this.live && { scene: this.live.record.scene, tool: this.live.record.tool, activity: this.live.activity, startedAt: this.live.record.startedAt, stopping: this.live.stopping },
      reviews: Object.fromEntries([...this.reviews].map(([id, { scene }]) => [id, scene])),
      failure: this.lastFailure
    }
  }

  get assets(): Project['assets'] { return this.project.assets }
  get samples(): SoundSamples { return this.project.samples ?? {} }
  private get sounds(): SoundLibrary { return this.project.sounds ?? {} }
  get running(): boolean { return this.live !== null }
  /** 렌더링에 넘기는 지금 프로젝트. */
  snapshot(): Project {
    // 읽기 전용인 원본 파형은 긴 영상을 내보낼 때 복제하지 않는다.
    const { samples, ...rest } = this.project
    return { ...structuredClone(rest), samples }
  }

  /** 내보낸 영상의 위치를 기준으로, 렌더링이 끝날 때까지 들어온 저장과 되돌리기까지 비교한다. */
  async changedScenes(start: Project): Promise<number[]> {
    await this.queue.catch(() => undefined)
    const now = this.project
    const assetChanged = (name: string) => start.assets[name]?.revision !== now.assets[name]?.revision
    const soundChanged = (name: string) => {
      const before = start.sounds?.[name]
      const after = now.sounds?.[name]
      return before?.file !== after?.file || before?.skip !== after?.skip
    }
    const bg = start.video.backgroundSound
    const musicChanged = !isDeepStrictEqual(bg, now.video.backgroundSound) || (bg && soundChanged(bg.sound))
    // 화자는 편집할 때만 쓰므로 내보낸 영상에 변경 경고를 띄우지 않는다.
    const rendered = (scene?: Scene) => scene && {
      ...scene, items: scene.items.map(item => {
        if (!('speaker' in item)) return item
        const { speaker, ...rest } = item
        return rest
      })
    }
    const changed: number[] = []
    for (let i = 0; i < Math.max(start.scenes.length, now.scenes.length); i++) {
      const scene = start.scenes[i]
      if (musicChanged || !scene || !isDeepStrictEqual(rendered(scene), rendered(now.scenes[i]))
        || start.video.scenes[i].transition !== now.video.scenes[i].transition
        || (scene.background && assetChanged(scene.background))
        || scene.items.some(item => 'asset' in item && assetChanged(item.asset))
        || scene.effects.some(effect => effect.effect === '입자' && effect.asset && assetChanged(effect.asset))
        || scene.sounds?.some(clip => soundChanged(clip.sound))) changed.push(i + 1)
    }
    return changed
  }

  // ---------- 고치기 ----------

  edit(edit: Edit): Promise<void> {
    return this.serial(async () => {
      const files: Record<string, unknown> = {}
      const video = edit.video ? videoSchema.parse(edit.video) : this.project.video
      for (const [id, value] of Object.entries(edit.scenes ?? {})) {
        this.assertFree(id)
        const row = video.scenes.find((s) => s.id === id) ?? this.project.video.scenes.find((s) => s.id === id)
        if (!row) throw new Error('없는 씬입니다.')
        if (value) sceneSchema.parse(value)
        files[`scenes/${row.file}`] = value
      }
      for (const { id } of this.project.video.scenes) if (!video.scenes.some((s) => s.id === id)) this.assertFree(id)
      if (edit.video) files['video.json'] = video
      if (edit.sounds) {
        files[SOUNDS] = soundsSchema.parse(edit.sounds)
        await this.keepSounds(edit.sounds)
      }
      await this.commit(files)
    })
  }

  /** WAV를 읽을 수 있는지 보고 겹치지 않는 이름을 정한다. 프로젝트에는 `edit`로 넣을 때 복사한다. */
  async pickSound(wanted: string, bytes: Buffer): Promise<PickedSound> {
    const samples = decodeWav(bytes)
    const files = await readdir(join(this.root, 'sounds')).catch(() => [])
    const used = new Set([...files, ...Object.keys(this.sounds).map((name) => `${name}.wav`)].map((name) => name.normalize().toLowerCase()))
    let name = wanted.normalize()
    for (let n = 2; used.has(`${name}.wav`.toLowerCase()); n++) name = `${wanted.normalize()} ${n}`
    this.picked = { file: `${name}.wav`, bytes, samples }
    return { name, file: this.picked.file, silence: silenceMs(samples) }
  }

  /** 새로 넣는 소리의 파일을 복사한다. 되돌려도 파일은 남긴다. */
  private async keepSounds(library: SoundLibrary): Promise<void> {
    for (const [name, { file }] of Object.entries(library)) {
      if (name in this.sounds) continue
      if (this.picked?.file !== file) throw new Error(`소리 파일이 없습니다: ${file}`)
      await mkdir(join(this.root, 'sounds'), { recursive: true })
      await writeFile(join(this.root, 'sounds', file), this.picked.bytes, { flag: 'wx' })
      this.project.samples = { ...this.samples, [name]: this.picked.samples }
      this.picked = null
    }
  }

  /** 에셋을 복구했을 때만 화면의 그림을 다시 읽는다. */
  undo(): Promise<boolean> {
    return this.serial(async () => {
      const last = this.undos.at(-1)
      if (!last) return false
      if (last.restore) {
        this.project.assets = await last.restore()
        this.undos.pop()
        return true
      }
      for (const { id, file } of this.project.video.scenes) if (`scenes/${file}` in last.files) this.assertFree(id)
      await this.write(last.files)
      this.undos.pop()
      if (last.review) {
        const record = await this.readRun(last.review)
        await this.setRun(record, '검토')
        await this.setComments(record.comments, '검토')
        this.reviews.set(record.scene, { record, scene: await this.readWork(record) })
      }
      return false
    })
  }

  addAsset(bundle: string, revision?: string): Promise<string> {
    return this.serial(async () => {
      const asset = await importBundle(this.root, bundle, revision)
      this.project.assets = { ...this.project.assets, [asset.name]: asset }
      return asset.name
    })
  }

  replaceAsset(name: string, bundle: string, revision: string): Promise<void> {
    return this.serial(async () => {
      const current = this.assets[name]
      if (!current) throw new Error('교체할 에셋이 없습니다.')
      const scenes = [...this.project.scenes, ...[...this.reviews.values()].map(r => r.scene)]
      const { assets, restore } = await replaceBundle(this.root, current, scenes, bundle, revision)
      this.project.assets = assets
      this.undos = [...this.undos, { files: {}, restore }].slice(-HISTORY_LIMIT)
    })
  }

  // ---------- 코멘트 ----------

  addComment(comment: NewComment): Promise<void> {
    return this.serial(async () => {
      this.assertFree(comment.scene)
      const { scene, ...rest } = comment
      await this.saveComments([...this.project.comments, { id: `c-${randomUUID().slice(0, 8)}`, scenes: [scene], ...rest, state: '대기' }])
    })
  }

  removeComment(id: string): Promise<void> {
    return this.serial(() => this.saveComments(this.project.comments.filter((c) => c.id !== id || c.state !== '대기')))
  }

  // ---------- AI 실행 ----------

  /** 씬 하나의 대기 코멘트를 모두 보낸다. */
  send(scene: string, tool: AgentTool): Promise<void> {
    return this.serial(async () => {
      if (this.live) throw new Error('AI가 다른 씬을 고치고 있습니다. 끝난 뒤 보내 주세요.')
      this.assertFree(scene)
      const comments = this.project.comments.filter((c) => c.state === '대기' && c.scenes.includes(scene))
      const row = this.project.video.scenes.find((s) => s.id === scene)
      if (!row || comments.length === 0) throw new Error('보낼 코멘트가 없습니다.')
      const prompt = promptFor(this.project, scene, row.file, comments)
      this.lastFailure = null
      const id = `${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}-${randomUUID().slice(0, 6)}`
      const record: RunRecord = { id, scene, file: row.file, tool, state: '실행 중', startedAt: new Date().toISOString(), comments: comments.map((c) => c.id) }
      const folder = this.runDir(id)
      const live = this.live = { record, agent: null as AgentRun | null, activity: '준비', stopping: false }
      let film: { close(): void } | null = null
      try {
        await mkdir(join(folder, 'work'), { recursive: true })
        await writeJson(join(folder, 'run.json'), record)
        for (const name of COPIED) if (existsSync(join(this.root, name))) await cp(join(this.root, name), join(folder, 'work', name), { recursive: true })
        film = serveFilm({ work: join(folder, 'work'), bin: join(folder, 'bin'), ...this.film })
        const before = await jsonHashes(join(folder, 'work'))
        await this.setComments(record.comments, '실행 중')
        live.agent = await startAgent({
          tool, work: join(folder, 'work'), bin: join(folder, 'bin'), log: join(folder, 'output.log'),
          prompt,
          onActivity: (text) => { if (live.activity !== text) { live.activity = text; this.changed() } }
        })
        void live.agent.ended.then((end) => this.serial(async () => {
          film?.close()
          try {
            if (end.state === 'done') await this.takeResult(record, before)
            else await this.giveBack(record, end.state === 'stopped' ? '멈춤' : '실패', end.state === 'failed' ? end.reason : undefined)
          } catch (error) {
            await this.giveBack(record, '실패', message(error))
          } finally {
            this.live = null
          }
        })).catch((error: unknown) => { this.lastFailure = message(error); this.changed() })
      } catch (error) {
        film?.close()
        this.live = null
        await this.giveBack(record, '실패', message(error))
      }
    })
  }

  async stop(): Promise<void> {
    // 준비 중이면 AI가 뜬 다음 멈춘다.
    await this.queue.catch(() => undefined)
    const live = this.live
    if (!live) return
    live.stopping = true
    this.changed()
    await live.agent?.stop()
    await this.serial(async () => undefined)
  }

  /** 결과를 읽을 수 있고 맡긴 씬만 바뀌었을 때 버전 비교로 넘긴다. */
  private async takeResult(record: RunRecord, before: Record<string, string>): Promise<void> {
    const after = await jsonHashes(join(this.runDir(record.id), 'work'))
    const target = `scenes/${record.file}`
    const others = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((file) => file !== target && before[file] !== after[file])
    if (others.length > 0) throw new Error(`AI가 맡기지 않은 파일도 바꿔 결과를 쓰지 않습니다: ${others.join(', ')}`)
    if (before[target] === after[target]) throw new Error('AI가 씬을 바꾸지 않고 끝냈습니다.')
    const scene = await this.readWork(record)
    await this.setRun(record, '검토')
    await this.setComments(record.comments, '검토')
    this.reviews.set(record.scene, { record, scene })
  }

  private async giveBack(record: RunRecord, state: '멈춤' | '실패', reason?: string): Promise<void> {
    this.lastFailure = reason ?? null
    await this.setRun(record, state, reason)
    await this.setComments(record.comments, '대기')
  }

  // ---------- 승인과 반려 ----------

  approve(scene: string): Promise<void> {
    return this.serial(async () => {
      const review = this.review(scene)
      await this.commit({ [`scenes/${review.record.file}`]: review.scene }, review.record.id)
      await this.setRun(review.record, '승인')
      await this.setComments(review.record.comments, '승인')
      this.reviews.delete(scene)
    })
  }

  /** `again`이 있으면 코멘트를 하나 더해 다시 보낼 수 있게 모두 대기로 돌린다. */
  reject(scene: string, again?: NewComment): Promise<void> {
    return this.serial(async () => {
      const { record } = this.review(scene)
      await this.setRun(record, '반려')
      const comments = this.project.comments.map((c) => (record.comments.includes(c.id) ? { ...c, state: again ? '대기' as const : '반려' as const } : c))
      if (again) {
        const { scene: id, ...rest } = again
        comments.push({ id: `c-${randomUUID().slice(0, 8)}`, scenes: [id], ...rest, state: '대기' })
      }
      await this.saveComments(comments)
      this.reviews.delete(scene)
    })
  }

  // ---------- 안쪽 ----------

  /** 저장은 한 번에 하나씩 한다. 끝나면 화면에 알린다. */
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.catch(() => undefined).then(work)
    this.queue = next
    const tell = (): void => this.changed()
    next.then(tell, tell)
    return next
  }

  private assertFree(scene: string): void {
    if (this.live?.record.scene === scene) throw new Error('AI가 고치는 씬입니다. 끝나거나 멈춘 뒤 고쳐 주세요.')
    if (this.reviews.has(scene)) throw new Error('버전 비교를 먼저 끝내 주세요.')
  }

  private review(scene: string): { record: RunRecord; scene: Scene } {
    const review = this.reviews.get(scene)
    if (!review) throw new Error('비교할 버전이 없습니다.')
    return review
  }

  private current(file: string): unknown {
    if (file === 'video.json') return this.project.video
    if (file === SOUNDS) return this.hashes[SOUNDS] ? this.sounds : null
    const row = this.project.video.scenes.find((s) => `scenes/${s.file}` === file)
    return this.project.scenes.find((s) => s.id === row?.id) ?? null
  }

  private async commit(files: Record<string, unknown>, review?: string): Promise<void> {
    const undo: Undo = { files: Object.fromEntries(Object.keys(files).map((file) => [file, this.current(file)])), review }
    await this.write(files)
    this.undos = [...this.undos, undo].slice(-HISTORY_LIMIT)
  }

  /** 소리 목록, 새 씬 파일, video.json, 지울 파일 순서로 써서 도중에 끊겨도 없는 파일이나 소리를 가리키지 않는다. */
  private async write(files: Record<string, unknown>): Promise<void> {
    const order = (file: string): number => (files[file] === null ? 2 : file === 'video.json' ? 1 : file === SOUNDS ? -1 : 0)
    for (const file of Object.keys(files).sort((a, b) => order(a) - order(b))) {
      const path = join(this.root, file)
      if (files[file] !== null) {
        this.hashes[file] = await saveJson(path, files[file], this.hashes[file] ?? null)
        continue
      }
      if ((await readJson(path)).hash !== this.hashes[file]) throw new Error(`앱 밖에서 바뀐 파일이라 지우지 않았습니다: ${file}`)
      await rm(path)
      delete this.hashes[file]
    }
    const video = (files['video.json'] ?? this.project.video) as Video
    const known = new Map(this.project.scenes.map((s) => [s.id, s]))
    for (const [file, value] of Object.entries(files)) if (value && file.startsWith('scenes/')) known.set((value as Scene).id, value as Scene)
    const sounds = SOUNDS in files ? files[SOUNDS] as SoundLibrary | null ?? {} : this.sounds
    this.project = { ...this.project, video, sounds, scenes: video.scenes.map((row) => known.get(row.id)!) }
  }

  private async saveComments(comments: Comment[]): Promise<void> {
    this.hashes['comments.json'] = await saveJson(join(this.root, 'comments.json'), commentsSchema.parse(comments), this.hashes['comments.json'] ?? null)
    this.project.comments = comments
  }

  private setComments(ids: string[], state: Comment['state']): Promise<void> {
    return this.saveComments(this.project.comments.map((c) => (ids.includes(c.id) ? { ...c, state } : c)))
  }

  private runDir(id: string): string {
    if (!RUN_ID.test(id)) throw new Error('실행 번호가 올바르지 않습니다.')
    return join(this.root, 'runs', id)
  }

  private async readRun(id: string): Promise<RunRecord> {
    return (await readJson(join(this.runDir(id), 'run.json'))).data as RunRecord
  }

  private async setRun(record: RunRecord, state: RunState, reason?: string): Promise<void> {
    record.state = state
    record.reason = reason
    await writeJson(join(this.runDir(record.id), 'run.json'), record)
  }

  private async readWork(record: RunRecord): Promise<Scene> {
    const { data } = await readJson(join(this.runDir(record.id), 'work', 'scenes', record.file))
    const parsed = sceneSchema.safeParse(data)
    if (!parsed.success) throw new Error(`AI가 만든 씬을 읽을 수 없습니다: ${parsed.error.issues[0]?.message ?? ''}`)
    if (parsed.data.id !== record.scene) throw new Error('AI가 씬 ID를 바꿔 결과를 쓰지 않습니다.')
    const original = this.project.scenes.find(s => s.id === record.scene)
    if (!original) return data as Scene
    checkBackgroundEdit(original, parsed.data)
    checkTrim(original, parsed.data)
    const scene = afterTimingEdit(original, data as Scene)
    if (!scene.fullMs) return scene
    // AI가 줄인 씬에 새로 붙인 재생도 앱의 동작 선택과 같은 끝을 쓴다.
    const playing = new Set(original.items.filter(i => 'play' in i && i.play).map(i => i.id))
    for (const item of scene.items) {
      if (!('play' in item) || item.play?.[1] !== scene.ms || playing.has(item.id)) continue
      item.play = [item.play[0], scene.fullMs]
    }
    return scene
  }

  /** 지난번에 비교하지 않은 결과는 이어서 보고, 앱이 꺼져 끊긴 실행의 코멘트는 대기로 돌린다. */
  private async restoreRuns(): Promise<void> {
    const ids = await readdir(join(this.root, 'runs')).catch(() => [])
    for (const id of ids.filter((name) => RUN_ID.test(name)).sort()) {
      const record = await this.readRun(id).catch(() => null)
      if (record?.state !== '검토') {
        if (record?.state === '실행 중') await this.setRun(record, '멈춤')
        continue
      }
      const scene = await this.readWork(record).catch(() => null)
      if (scene && this.project.scenes.some((s) => s.id === record.scene)) this.reviews.set(record.scene, { record, scene })
    }
    const waiting = new Set([...this.reviews.values()].flatMap(({ record }) => record.comments))
    const lost = this.project.comments.filter((c) => c.state === '실행 중' || (c.state === '검토' && !waiting.has(c.id))).map((c) => c.id)
    if (lost.length > 0) await this.setComments(lost, '대기')
  }
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const writeJson = (path: string, data: unknown): Promise<void> => writeFile(path, JSON.stringify(data, null, 2) + '\n')

async function jsonHashes(root: string): Promise<Record<string, string>> {
  const scenes = (await readdir(join(root, 'scenes'))).map((name) => `scenes/${name}`)
  const files = [...scenes, 'video.json', 'script.json', 'comments.json', SOUNDS].filter((file) => existsSync(join(root, file)))
  return Object.fromEntries(await Promise.all(files.map(async (file) => [file, (await readFile(join(root, file))).toString('base64')])))
}

/** 마커를 따라간 시각은 달라질 수 있다. 가려진 작업의 원본과 끝에 걸친 작업의 뒷부분을 보호한다. */
function checkTrim(before: Scene, after: Scene): void {
  const end = Math.min(before.ms, after.ms)
  const was = resolveScene(before), now = resolveScene(after)
  function keep<T extends { id: string }, R>(kind: string, rows: T[], next: T[], oldTimes: R[], newTimes: R[],
    bounds: (r: R) => [number, number], tail?: (row: T) => unknown) {
    const byId = new Map(next.map((r, i) => [r.id, i]))
    rows.forEach((row, i) => {
      const range = bounds(oldTimes[i])
      const hidden = range[0] >= end
      if (!hidden && range[1] <= end) return
      const j = byId.get(row.id)
      const what = '가려진 작업(' + kind + ' ' + row.id + ')'
      if (j === undefined) throw new Error('AI가 ' + what + '을 삭제했습니다.')
      if (hidden && !isDeepStrictEqual(row, next[j])) throw new Error('AI가 ' + what + '의 내용을 바꿨습니다.')
      if (!hidden && tail && bounds(newTimes[j])[1] <= end && !isDeepStrictEqual(tail(row), tail(next[j])))
        throw new Error('AI가 ' + what + '의 뒷부분을 잘랐습니다.')
    })
  }
  keep('항목', before.items, after.items, was.items, now.items,
    i => [i.from ?? 0, Math.max(i.to ?? 0, 'play' in i ? i.play?.[1] ?? 0 : 0)],
    i => [i.to, 'play' in i && i.play?.[1]])
  keep('이펙트', before.effects, after.effects, was.effects, now.effects,
    e => [e.at.ms, Math.min(e.at.ms + e.ms, 'cut' in e ? e.cut ?? Infinity : Infinity)],
    e => [e.ms, e.until, 'cut' in e && e.cut])
  keep('마커', before.markers ?? [], after.markers ?? [], was.markers ?? [], now.markers ?? [],
    m => [m.ms - 1, m.ms])
  keep('소리', before.sounds ?? [], after.sounds ?? [], was.sounds ?? [], now.sounds ?? [],
    s => [s.at.ms, s.at.ms])
}

export function checkBackgroundEdit(before: Scene, after: Scene): void {
  const old = before.items.filter(isLayer), next = after.items.filter(isLayer)
  if (old.length !== next.length) throw new Error('AI가 배경 겹을 빼거나 더해 결과를 쓰지 않습니다.')
  const moves = new Map<string, unknown[]>()
  for (const [i, layer] of old.entries()) {
    const { foot, from, to, ...fixed } = layer
    const { foot: pos, from: start, to: end, ...changed } = next[i]
    if (!isDeepStrictEqual(fixed, changed)) throw new Error(`AI가 ${layer.asset}의 배경 겹이나 묶음 값을 바꿔 결과를 쓰지 않습니다.`)
    const move = [pos[0] - foot[0], pos[1] - foot[1], start, end]
    if (moves.has(layer.background) && !isDeepStrictEqual(moves.get(layer.background), move))
      throw new Error(`AI가 ${layer.asset}의 겹을 따로 옮겨 결과를 쓰지 않습니다.`)
    moves.set(layer.background, move)
  }
}

export function promptFor(project: Project, sceneId: string, file: string, comments: Comment[]): string {
  const scene = project.scenes.find((s) => s.id === sceneId)!
  if (comments.some(c => outsideScene(c, scene))) throw new Error('씬 밖의 코멘트가 있습니다. 씬을 늘리거나 해당 코멘트를 지워 주세요.')
  const number = String(project.video.scenes.findIndex((s) => s.id === sceneId) + 1).padStart(2, '0')
  const markers = scene.markers?.map((m) => `「${m.name}」(id ${m.id}, ${m.ms}밀리초)`).join(', ')
  const rows = comments.map((c) => {
    const layers = layersOf(scene, c.item)
    const target = layers.length ? `배경 ${layers[0].asset} 묶음 ${layers[0].background} 전체` : c.item ? `항목 ${c.item}` : '씬 전체'
    return `- ${target}, ${c.from}~${c.to}밀리초: 「${c.text}」`
  })
  return [
    `픽셀아트 영상의 씬 하나를 코멘트대로 고칩니다. 지금 폴더는 프로젝트의 사본입니다. AGENTS.md가 있으면 먼저 읽습니다.`,
    `고칠 파일은 scenes/${file} 하나입니다(씬 「${scene.title}」). 다른 파일은 고치지 않습니다.`,
    `코멘트의 시각은 이 씬이 시작한 때부터 밀리초입니다. 구간은 어디를 말하는지 알려 주는 표시입니다.`,
    ...rows,
    ...Array.from(new Set(scene.items.filter(isLayer).map(i => i.background)), key => {
      const list = layersOf(scene, key).map(i => i.id + '(' + i.animation + ')').join(', ')
      return `배경 묶음 ${key}의 겹은 ${list}입니다. 함께 움직이므로 모든 겹의 foot을 같은 거리만큼 옮기고 from, to도 맞춥니다. 겹을 빼거나 순서, background, depth, tile 등 묶음 값을 바꾸지 않습니다.`
    }),
    `씬 길이는 씬의 ms만 바꿉니다. 끝을 넘는 항목과 마커, 동작, 이펙트, 소리도 지우거나 줄이지 않습니다.`,
    `코멘트가 말한 것만 바꾸고 나머지 값, 항목 순서, ID는 그대로 둡니다. 동작의 빠르기는 speed만 바꿉니다.`,
    ...(scene.effects.some(e => e.effect === '이동') ? ['인물이 보는 쪽은 이동의 reverse로 정합니다. 생략하면 앞 방향을 이어받고 처음에는 인물의 flip을 따릅니다. true면 그 이동 시작부터 인물의 flip과 반대, false면 flip과 같은 방향입니다. 전체를 뒤집을 때는 flip만 바꿉니다.'] : []),
    ...(scene.items.some(i => 'speaker' in i) ? ['자막의 speaker는 말한 인물의 항목 ID이고 null은 해설입니다. 인물을 지우면 그 인물을 가리키던 speaker를 null로 바꿉니다. 자막을 더하면 speaker도 적습니다.'] : []),
    ...(markers ? [`이 씬의 마커: ${markers}. at이나 until에 marker가 있으면 그 마커에, after가 있으면 그 히트스톱이나 슬로 모션의 끝에 연결된 시각입니다.`,
      `「타격을 늦게」처럼 마커가 가리키는 순간을 옮기라는 말이면 markers에서 그 마커의 ms만 바꿉니다. 연결된 이펙트와 소리는 저절로 따라오니 따로 고치지 않습니다.`] : []),
    `이펙트나 소리 하나만 늦추거나 당길 때는 연결을 그대로 두고 at의 plus만(at.ms로 적혀 있으면 at.ms만) 바꿉니다.`,
    ...(scene.sounds?.length ? [`소리는 sounds에 있습니다. 크기는 volume(dB)만 바꾸고, 정도를 말하지 않은 「더 크게」와 「더 작게」는 3~6dB입니다. 여운만 줄일 때는 해당 소리의 fadeOut에 끝에서 서서히 작아지는 시간(밀리초)을 정수로 적습니다. 원래대로 돌릴 때는 fadeOut을 뺍니다. 소리를 고치면 \`film sound ${number}\`로 시작 시각과 최대 크기를 재서 0 dBFS를 넘지 않는지 봅니다.`] : []),
    `고친 뒤 \`film check\`로 검수하고, \`film still ${number} --at 1.2\`(초)로 뽑은 still.png를 열어 확인합니다. film은 다른 명령과 잇지 말고 그대로 실행합니다.`,
    `끝나면 무엇을 얼마나 바꿨는지 한 줄로 답합니다.`
  ].join('\n')
}
