import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import type { Recent, View } from '../preload/api'
import type { Scene, Video } from '../shared/types'

export const examples = ['톨의-세-갈래-길', '종이-울리기-전에']

export function destination(parent: string) {
  try {
    const names = existsSync(parent) ? readdirSync(parent).map(name => name.normalize()) : []
    return { parent, names }
  } catch {
    return { parent, names: [], unavailable: true }
  }
}

export function createProject(samples: string, parent: string, name: string, example: string) {
  const title = name.trim()
  if (!isAbsolute(parent) || !title || /[/\\\0]/.test(title) || title === '.' || title === '..') throw new Error('영상 이름과 폴더를 확인해 주세요.')
  if (example && !examples.includes(example)) throw new Error('예제를 찾을 수 없습니다.')
  const root = join(parent, title.replace(/\s+/g, '-'))
  try {
    mkdirSync(root)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('같은 이름의 폴더나 파일이 있습니다. 다른 이름을 적어 주세요.')
    throw new Error('저장할 폴더의 쓰기 권한과 남은 공간을 확인해 주세요.')
  }
  // 직접 만든 폴더에서만 사본을 정리한다. 같은 이름이 먼저 생겼다면 위에서 멈춘다.
  try {
    const save = (file: string, data: Video | Scene | []) => writeFileSync(join(root, file), JSON.stringify(data, null, 2) + '\n')
    if (example) {
      const source = join(samples, example)
      for (const file of readdirSync(source)) {
        cpSync(join(source, file), join(root, file), { recursive: true, force: false, errorOnExist: true })
      }
      const video = JSON.parse(readFileSync(join(root, 'video.json'), 'utf8')) as Video
      save('video.json', { ...video, title })
      return root
    }
    for (const dir of ['assets', 'scenes', 'sounds']) mkdirSync(join(root, dir))
    for (const file of ['AGENTS.md', 'CLAUDE.md']) copyFileSync(join(samples, '종이-울리기-전에', file), join(root, file))
    save('comments.json', [])
    save('scenes/first.json', { id: 'first', title: '첫 씬', ms: 4000, items: [], effects: [] })
    save('video.json', { title, width: 320, height: 180, fps: 60, scenes: [{ id: 'first', file: 'first.json', transition: '컷' }] })
    return root
  } catch (error) {
    rmSync(root, { recursive: true, force: true })
    throw new Error('영상을 만들지 못했습니다. ' + (error instanceof Error ? error.message : String(error)))
  }
}

export function summary(scenes: Scene[]) {
  return { count: scenes.length, ms: scenes.reduce((sum, s) => sum + s.ms, 0) }
}

export class History {
  private rows: Recent[] = []
  private readonly file: string
  constructor(settings: string) {
    this.file = join(settings, 'recent-projects.json')
    if (!existsSync(this.file)) return
    try {
      const data = JSON.parse(readFileSync(this.file, 'utf8'))
      if (Array.isArray(data)) this.rows = data.filter(row => typeof row?.root === 'string' && typeof row.title === 'string')
    } catch {
      // 목록이 손상되어도 마지막 영상과 시작 화면은 열 수 있어야 한다.
    }
  }

  list() {
    return this.rows.map(row => ({ ...row, missing: !existsSync(join(row.root, 'video.json')) }))
  }

  private save(rows: Recent[]) {
    writeFileSync(this.file + '.tmp', JSON.stringify(rows))
    renameSync(this.file + '.tmp', this.file)
    this.rows = rows
  }

  opened({ root, video, scenes }: View, previous?: string) {
    const image = this.rows.find(row => row.root === root)?.image ?? ''
    const row = { root, title: video.title, ...summary(scenes), time: Date.now(), image }
    this.save([row, ...this.rows.filter(r => r.root !== root && r.root !== previous)])
  }

  cover({ root, video, scenes }: View, image: string) {
    const row = this.rows.find(r => r.root === root)
    if (!row) return
    const data = summary(scenes)
    if (row.image === image && row.title === video.title && row.count === data.count && row.ms === data.ms) return
    this.save(this.rows.map(r => r === row ? { ...r, ...data, title: video.title, image } : r))
  }

  forget(root: string) {
    this.save(this.rows.filter(r => r.root !== root))
  }
}
