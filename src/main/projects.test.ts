import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, onTestFinished, test, vi } from 'vitest'
import { loadProject } from '../core/files'
import { createProject, destination, examples, History, saveStill } from './projects'
import { Session } from './session'

vi.mock('node:fs', { spy: true })

const samples = resolve('samples')
function setup() {
  const parent = mkdtempSync(join(tmpdir(), 'video-start-'))
  onTestFinished(() => rmSync(parent, { recursive: true, force: true }))
  return parent
}

test('같은 씬의 같은 시각을 다시 저장해도 앞의 그림은 남는다', () => {
  const root = setup()
  const first = saveStill(root, 2, 3050, Buffer.from('첫 그림'))
  expect(first).toBe(join(root, '씬-02-3.050초.png'))
  expect(saveStill(root, 2, 3050, Buffer.from('둘째 그림'))).toBe(join(root, '씬-02-3.050초-2.png'))
  expect(readFileSync(first, 'utf8')).toBe('첫 그림')
})

test('빈 영상은 4초짜리 한 씬과 두 작업 지침을 갖는다', async () => {
  const parent = setup()
  const root = createProject(samples, parent, ' 첫 예고편 ', '')
  expect(destination(parent).names).toEqual(['첫-예고편'])
  const project = await loadProject(root)
  expect(project.video.title).toBe('첫 예고편')
  expect(project.scenes).toMatchObject([{ ms: 4000, items: [], effects: [] }])
  for (const file of ['AGENTS.md', 'CLAUDE.md']) expect(readFileSync(join(root, file), 'utf8')).toContain('from')
})

test('이름을 고른 뒤에 생긴 폴더와 그 안의 파일까지 보존한다', () => {
  const parent = setup()
  expect(destination(parent).names).toEqual([])
  const root = join(parent, '내-영상')
  mkdirSync(root)
  writeFileSync(join(root, 'video.json'), '먼저 저장')
  expect(() => createProject(samples, parent, '내 영상', examples[0])).toThrow('다른 이름')
  expect(readFileSync(join(root, 'video.json'), 'utf8')).toBe('먼저 저장')
  for (const name of ['..', '../다른 곳', '  ', '/']) expect(() => createProject(samples, parent, name, '')).toThrow()
  expect(() => createProject(samples, parent, '사본', '..')).toThrow()
})

test('저장 도중 공간이 부족하거나 예제가 없으면 새 폴더만 치운다', () => {
  const parent = setup()
  writeFileSync(join(parent, '기존'), '')
  const fail = vi.mocked(writeFileSync).mockImplementationOnce(() => { throw new Error('ENOSPC') })
  try {
    expect(() => createProject(samples, parent, '첫 영상', '')).toThrow('ENOSPC')
  } finally { fail.mockRestore() }
  expect(() => createProject(parent, parent, '사본', examples[1])).toThrow()
  expect(() => createProject(samples, join(parent, '기존'), '영상', '')).toThrow('쓰기 권한')
  expect(readdirSync(parent)).toEqual(['기존'])
})

test.each(examples)('예제 %s은 선택한 곳의 사본으로 열린다', async example => {
  const parent = setup()
  const source = join(samples, example, 'video.json')
  const before = readFileSync(source, 'utf8')
  const root = createProject(samples, parent, '사본', example)
  const project = await loadProject(root)
  expect(project.video.title).toBe('사본')
  expect(readFileSync(source, 'utf8')).toBe(before)
})

test('최근 영상은 설정에만 남고 옮긴 뒤 다시 찾거나 목록에서 뺄 수 있다', async () => {
  const settings = setup()
  const parent = setup()
  const root = createProject(samples, parent, '처음', '')
  const view = async (dir: string) => (await Session.open(dir, { program: '', script: '' }, () => {})).view()
  const history = new History(settings)
  const first = await view(root)
  history.opened(first)
  history.cover(first, '그림')
  const next = join(parent, '이동')
  renameSync(root, next)
  const restored = new History(settings)
  expect(restored.list()).toMatchObject([{ missing: true, image: '그림' }])
  restored.opened(await view(next), root)
  expect(restored.list()).toMatchObject([{ root: next, missing: false }])
  restored.forget(next)
  restored.cover(await view(next), '그림')
  expect(new History(settings).list()).toEqual([])
  expect(existsSync(join(next, 'video.json'))).toBe(true)
})

test('숨겨지거나 너무 긴 이름은 폴더를 만들기 전에 알린다', () => {
  const parent = setup()
  expect(() => createProject(samples, parent, ' .숨김', '')).toThrow('점')
  expect(() => createProject(samples, parent, '가'.repeat(86), '')).toThrow('너무 깁니다')
  expect(readdirSync(parent)).toEqual([])
})

test('다시 찾기로 다른 영상을 열어도 원래 항목이 남는다', async () => {
  const settings = setup()
  const parent = setup()
  const root = createProject(samples, parent, '처음', '')
  const other = createProject(samples, parent, '다른 영상', '')
  const view = async (dir: string) => (await Session.open(dir, { program: '', script: '' }, () => {})).view()
  const history = new History(settings)
  history.opened(await view(root))
  renameSync(root, join(parent, '이동'))
  history.opened(await view(other), root)
  history.opened(await view(other), root)
  expect(new History(settings).list()).toMatchObject([{ root: other }, { root, missing: true }])
})

test('영상 정보가 없거나 깨지면 해당 파일과 원인을 알린다', async () => {
  const parent = setup()
  await expect(loadProject(parent)).rejects.toThrow('영상 정보 파일')
  const root = createProject(samples, parent, '처음', '')
  writeFileSync(join(root, 'video.json'), '{')
  await expect(loadProject(root)).rejects.toThrow('video.json의 JSON 문법')
  writeFileSync(join(root, 'video.json'), '{}')
  await expect(loadProject(root)).rejects.toThrow('video.json의 title')
})
