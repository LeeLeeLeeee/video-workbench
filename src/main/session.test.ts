import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { loadProject } from '../core/files'
import { promptFor, Session } from './session'
import { originalItem } from '../shared/time'

const sample = join(__dirname, '../../samples/톨의-세-갈래-길')
let folder: string
let root: string

/** 진짜 AI 대신 PATH 맨 앞에 두는 `claude`. 사본의 씬을 고친 뒤 이어서 `rest`를 한다. */
function fakeAgent(rest: string, delay = 300): void {
  writeFileSync(join(folder, 'claude'), `#!${process.execPath}
const fs = require('fs'), file = 'scenes/02-paths.json', scene = JSON.parse(fs.readFileSync(file))
scene.effects.find((e) => e.item === 'knight' && e.effect === '리빌').at.ms += ${delay}
fs.writeFileSync(file, JSON.stringify(scene, null, 2))
${rest}
`)
  chmodSync(join(folder, 'claude'), 0o755)
}
const DONE = `console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '' }))`

const files = (): Record<string, string> => Object.fromEntries(['video.json', ...readdirSync(join(root, 'scenes')).map((name) => `scenes/${name}`)]
  .map((file) => [file, readFileSync(join(root, file), 'utf8')]))

async function sent(to = 1610): Promise<Session> {
  const session = await Session.open(root, { program: '/usr/bin/true', script: '' }, () => undefined)
  await session.addComment({ scene: 'paths', item: 'knight', from: 840, to, text: '0.3초 늦게' })
  await session.send('paths', 'claude')
  return session
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'video-session-'))
  root = join(folder, 'project')
  mkdirSync(root)
  for (const name of ['video.json', 'comments.json', 'scenes', 'assets']) cpSync(join(sample, name), join(root, name), { recursive: true })
  vi.stubEnv('PATH', `${folder}:${process.env.PATH}`)
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(folder, { recursive: true, force: true })
})

test('AI를 멈추면 원본은 바이트까지 그대로이고 코멘트는 대기로 돌아간다', async () => {
  fakeAgent(`fs.writeFileSync('ready', ''); setInterval(() => {}, 1000)`)
  const before = files()
  const session = await sent()
  const [run] = readdirSync(join(root, 'runs'))
  await vi.waitFor(() => readFileSync(join(root, 'runs', run!, 'work/ready')), { timeout: 8000 })
  await session.stop()
  expect(files()).toEqual(before)
  expect(session.view()).toMatchObject({ run: null, reviews: {}, comments: [{ state: '대기' }] })
}, 15000)

test('승인은 코멘트를 단 씬에만 적용하고, 되돌리면 원본과 같다', async () => {
  fakeAgent(DONE)
  const before = files()
  const session = await sent()
  await vi.waitFor(() => expect(session.view().reviews.paths).toBeDefined(), { timeout: 8000 })
  expect(files()).toEqual(before)
  await session.approve('paths')
  const expected = JSON.parse(before['scenes/02-paths.json']!)
  expected.effects.find((e: { item: string; effect: string }) => e.item === 'knight' && e.effect === '리빌').at.ms += 300
  const after = files()
  expect(JSON.parse(after['scenes/02-paths.json']!)).toEqual(expected)
  expect({ ...after, 'scenes/02-paths.json': '' }).toEqual({ ...before, 'scenes/02-paths.json': '' })
  await session.undo()
  expect(files()).toEqual(before)
}, 15000)

test('AI가 씬을 줄이면 뒤쪽 작업은 다시 열어도 남고, 삭제한 결과는 거절한다', async () => {
  const trim = `scene.ms = 500
fs.writeFileSync(file, JSON.stringify(scene))
${DONE}`
  fakeAgent('scene.effects = []\n' + trim)
  const before = files()
  const lost = await sent()
  await vi.waitFor(() => expect(lost.view().run).toBeNull(), { timeout: 8000 })
  expect(lost.view().failure).toContain('가려진 작업')
  expect(files()).toEqual(before)
  fakeAgent(trim, 0)
  const session = await sent()
  await vi.waitFor(() => expect(session.view().reviews.paths).toBeDefined(), { timeout: 8000 })
  await session.approve('paths')
  const reopened = await Session.open(root, { program: '/usr/bin/true', script: '' }, () => undefined)
  const short = reopened.view().scenes[1]!
  // 잘린 뒤에 나타나는 그림과 선은 가려 두고, 원래 양끝을 함께 남긴다.
  expect(short.items.find(i => i.id === 'knight')).toMatchObject({ from: 840, beforeTrim: {} })
  expect(short.items.find(i => i.id === 'guide-knight')).toMatchObject({ from: 840, beforeTrim: { from: 0 } })
  expect({ ...short, items: short.items.map(originalItem) }).toEqual({ ...JSON.parse(before['scenes/02-paths.json']!), ms: 500, fullMs: 4000 })
  await session.undo()
  expect(files()).toEqual(before)
}, 20000)

test('AI가 맡기지 않은 씬도 바꾸면 결과를 쓰지 않는다', async () => {
  fakeAgent(`fs.appendFileSync('scenes/01-walk.json', ' ')\n${DONE}`)
  const before = files()
  const session = await sent()
  await vi.waitFor(() => expect(session.view().run).toBeNull(), { timeout: 8000 })
  expect(session.view()).toMatchObject({ reviews: {}, failure: expect.stringContaining('01-walk.json'), comments: [{ state: '대기' }] })
  expect(files()).toEqual(before)
}, 15000)

/** 앞 무음이 10ms인 짧은 WAV. */
function wav(): Buffer {
  const data = Buffer.alloc(48 * 20 * 2)
  for (let i = 480; i < 960; i++) data.writeInt16LE(8000, i * 2)
  const head = Buffer.alloc(44)
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(48000, 24); head.writeUInt32LE(96000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34)
  head.write('data', 36); head.writeUInt32LE(data.length, 40)
  return Buffer.concat([head, data])
}

test('소리를 넣으면 파일과 목록과 씬이 함께 저장되고, 한 번 되돌리면 목록과 씬이 원본과 같다', async () => {
  const before = files()
  const session = await Session.open(root, { program: '', script: '' }, () => undefined)
  const picked = await session.pickSound('타격음', wav())
  expect(picked).toEqual({ name: '타격음', file: '타격음.wav', silence: 10 })
  expect(files()).toEqual(before)
  const scene = session.view().scenes[0]!
  const info = { file: picked.file, skip: 10, source: '', license: '', checked: '' }
  await session.edit({ sounds: { 타격음: info }, scenes: { [scene.id]: { ...scene, sounds: [{ id: 's1', sound: '타격음', at: { ms: 100 }, volume: 0 }] } } })
  const reopened = await Session.open(root, { program: '', script: '' }, () => undefined)
  expect(reopened.view().sounds).toEqual({ 타격음: info })
  expect(reopened.samples.타격음).toHaveLength(1)
  expect(reopened.samples.타격음[0]).toHaveLength(960)
  // 같은 이름을 또 고르면 앞의 파일을 덮지 않는다.
  expect((await session.pickSound('타격음', wav())).name).toBe('타격음 2')
  await session.undo()
  expect(files()).toEqual(before)
  expect(session.view().sounds).toEqual({})
  await expect(session.edit({ sounds: { 없음: { ...info, file: '없음.wav' } } })).rejects.toThrow('소리 파일이 없습니다')
})

test('AI는 소리까지 든 사본을 받고, 소리 목록을 바꾸면 결과를 쓰지 않는다', async () => {
  mkdirSync(join(root, 'sounds'))
  writeFileSync(join(root, 'sounds/바람.wav'), wav())
  writeFileSync(join(root, 'sounds/sounds.json'), JSON.stringify({ 바람: { file: '바람.wav', skip: 0, source: '', license: '', checked: '' } }))
  fakeAgent(`fs.readFileSync('sounds/바람.wav'); fs.writeFileSync('sounds/sounds.json', '{}')\n${DONE}`)
  const session = await sent()
  await vi.waitFor(() => expect(session.view().run).toBeNull(), { timeout: 8000 })
  expect(session.view()).toMatchObject({ reviews: {}, failure: expect.stringContaining('sounds/sounds.json') })
}, 15000)

test.each([1500, 2000])('AI가 이미 가려진 이펙트를 지우면 %i ms에서도 거절한다', async ms => {
  const path = join(root, 'scenes/02-paths.json')
  const scene = JSON.parse(readFileSync(path, 'utf8'))
  scene.ms = 1500
  writeFileSync(path, JSON.stringify(scene))
  const before = files()
  fakeAgent(`scene.ms = ${ms}
scene.effects = scene.effects.filter(e => e.at.ms < 1500)
fs.writeFileSync(file, JSON.stringify(scene))
${DONE}`, 0)
  const session = await sent(scene.ms)
  await vi.waitFor(() => expect(session.view().run).toBeNull(), { timeout: 8000 })
  expect(session.view().failure).toMatch(/가려진 작업.*삭제/)
  expect(files()).toEqual(before)
}, 15000)

test('AI가 씬 길이와 끝에 걸친 기사의 위치를 함께 바꿀 수 있다', async () => {
  const path = join(root, 'scenes/02-paths.json')
  const scene = JSON.parse(readFileSync(path, 'utf8'))
  const knight = scene.items.find((i: { id: string }) => i.id === 'knight')
  knight.play = [0, 4000]
  writeFileSync(path, JSON.stringify(scene))
  fakeAgent(`scene.ms = 3000
scene.items.find(i => i.id === 'knight').foot[0] += 5
scene.items.push({ ...scene.items.find(i => i.id === 'knight'), id: 'new', play: [500, 3000] })
fs.writeFileSync(file, JSON.stringify(scene))
${DONE}`, 0)
  const session = await sent()
  await vi.waitFor(() => expect(session.view().run).toBeNull(), { timeout: 8000 })
  expect(session.view().failure).toBeNull()
  expect(session.view().reviews.paths.items.at(-1)).toMatchObject({ id: 'new', play: [500, 4000] })
  expect(session.view().reviews.paths.items).toContainEqual({ ...knight, foot: [knight.foot[0] + 5, knight.foot[1]] })
}, 15000)

test.each(['marker', 'start', 'cut', 'hidden'] as const)('AI가 끝에 걸친 효과를 옮기거나 가려진 부분을 고친다 (%s)', async edit => {
  const path = join(root, 'scenes/02-paths.json')
  const scene = JSON.parse(readFileSync(path, 'utf8'))
  scene.markers = [{ id: 'ring', name: '종 울림', ms: 3000 }]
  scene.effects.push(
    { id: 'swing', item: 'knight', effect: '회전', at: { marker: 'ring' }, ms: 20000, turn: 4.6, swing: 8 },
    { id: 'late', item: 'knight', effect: '회전', at: { marker: 'ring', plus: 2000 }, ms: 500, turn: 1 })
  writeFileSync(path, JSON.stringify(scene))
  const change = { marker: 'scene.markers[0].ms += 50', start: 'scene.effects.at(-2).at.plus = 100',
    cut: 'scene.effects.at(-2).ms = 1000', hidden: 'scene.effects.at(-1).turn = 2' }[edit]
  fakeAgent(change + '\nfs.writeFileSync(file, JSON.stringify(scene))\n' + DONE, 0)
  const session = await sent()
  await vi.waitFor(() => expect(session.view().run).toBeNull(), { timeout: 8000 })
  if (edit === 'cut') return expect(session.view().failure).toMatch(/swing.*잘랐/)
  if (edit === 'hidden') return expect(session.view().failure).toMatch(/late.*내용/)
  expect(session.view().failure).toBeNull()
  expect(session.view().reviews.paths).toBeDefined()
}, 15000)

test('내보내는 동안 고친 씬만 찾고 되돌리기와 순서 변경, 마지막 씬 삭제를 반영한다', async () => {
  const session = await Session.open(root, { program: '', script: '' }, () => undefined)
  const start = session.snapshot()
  const { video, scenes } = start
  const last = scenes[2]
  await session.edit({ scenes: { [last.id]: { ...last, items: last.items.map(item =>
    'text' in item && item.text === '세 번째 길' ? { ...item, text: '기사의 길' } : item) } } })
  expect(await session.changedScenes(start)).toEqual([3])
  await session.undo()
  expect(await session.changedScenes(start)).toEqual([])
  await session.edit({ video: { ...video, scenes: [...video.scenes].reverse() } })
  expect(await session.changedScenes(start)).toEqual([1, 3])
  await session.undo()
  await session.edit({ video: { ...video, scenes: video.scenes.slice(0, 2) }, scenes: { [last.id]: null } })
  expect(await session.changedScenes(start)).toEqual([3])
  await session.undo()
  expect(await session.changedScenes(start)).toEqual([])
})

test('옛 씬을 열거나 화자만 바꾸면 내보낸 영상은 그대로이고 한 번에 되돌린다', async () => {
  const before = files()
  const open = () => Session.open(root, { program: '', script: '' }, () => undefined)
  const session = await open()
  const start = session.snapshot()
  expect(files()).toEqual(before)
  const scene = start.scenes[1]
  const items = scene.items.map(i => 'text' in i && i.text === '기사' ? { ...i, speaker: 'knight' } : i)
  await session.edit({ scenes: { [scene.id]: { ...scene, items } } })
  expect((await open()).view().scenes[1].items).toContainEqual(expect.objectContaining({ speaker: 'knight' }))
  expect(await session.changedScenes(start)).toEqual([])
  await session.undo()
  expect(files()).toEqual(before)
})

test('화자가 끊긴 파일은 어느 대사인지 알리고, AI에는 인물을 지울 때 할 일을 전한다', async () => {
  const file = join(root, 'scenes/02-paths.json')
  const scene = JSON.parse(readFileSync(file, 'utf8'))
  const line = scene.items.find((i: { text?: string }) => i.text === '기사')
  const comment = { id: 'c', scenes: ['paths'], item: 'knight', from: 0, to: 100, text: '빼 줘', state: '대기' as const }
  expect(promptFor(await loadProject(root), 'paths', '02-paths.json', [comment])).not.toContain('speaker')
  line.speaker = 'knight'
  writeFileSync(file, JSON.stringify(scene))
  expect(promptFor(await loadProject(root), 'paths', '02-paths.json', [comment])).toContain('speaker를 null로')
  line.speaker = 'gone'
  writeFileSync(file, JSON.stringify(scene))
  await expect(loadProject(root)).rejects.toThrow(line.id + ' 대사의 화자를 확인하세요.')
})

test('AI가 이동을 늦춰도 해당 구간에 정한 방향이 남고 승인 한 번을 되돌릴 수 있다', async () => {
  const file = join(root, 'scenes/02-paths.json')
  const scene = JSON.parse(readFileSync(file, 'utf8'))
  scene.effects.push({ id: 'back', effect: '이동', item: 'knight', at: { ms: 1500 }, ms: 500, by: [-20, 0], reverse: true })
  writeFileSync(file, JSON.stringify(scene, null, 2) + '\n')
  const before = files()
  expect(promptFor(await loadProject(root), 'paths', '02-paths.json', [])).toContain('reverse')
  fakeAgent(`scene.effects.at(-1).at.ms += 300
fs.writeFileSync(file, JSON.stringify(scene))
${DONE}`, 0)
  const session = await sent()
  await vi.waitFor(() => expect(session.view().reviews.paths).toBeDefined(), { timeout: 8000 })
  await session.approve('paths')
  expect(session.view().scenes[1]!.effects.at(-1)).toMatchObject({ at: { ms: 1800 }, reverse: true })
  await session.undo()
  expect(files()).toEqual(before)
}, 15000)
