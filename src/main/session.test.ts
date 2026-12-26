import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Session } from './session'

const sample = join(__dirname, '../../samples/톨의-세-갈래-길')
let folder: string
let root: string

/** 진짜 AI 대신 PATH 맨 앞에 두는 `claude`. 사본의 씬을 고친 뒤 이어서 `rest`를 한다. */
function fakeAgent(rest: string): void {
  writeFileSync(join(folder, 'claude'), `#!${process.execPath}
const fs = require('fs'), file = 'scenes/02-paths.json', scene = JSON.parse(fs.readFileSync(file))
scene.effects.find((e) => e.item === 'knight' && e.effect === '리빌').at.ms += 300
fs.writeFileSync(file, JSON.stringify(scene, null, 2))
${rest}
`)
  chmodSync(join(folder, 'claude'), 0o755)
}
const DONE = `console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '' }))`

const files = (): Record<string, string> => Object.fromEntries(['video.json', ...readdirSync(join(root, 'scenes')).map((name) => `scenes/${name}`)]
  .map((file) => [file, readFileSync(join(root, file), 'utf8')]))

async function sent(): Promise<Session> {
  const session = await Session.open(root, { program: '/usr/bin/true', script: '' }, () => undefined)
  await session.addComment({ scene: 'paths', item: 'knight', from: 840, to: 1610, text: '0.3초 늦게' })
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

test('AI가 맡기지 않은 씬도 바꾸면 결과를 쓰지 않는다', async () => {
  fakeAgent(`fs.appendFileSync('scenes/01-walk.json', ' ')\n${DONE}`)
  const before = files()
  const session = await sent()
  await vi.waitFor(() => expect(session.view().run).toBeNull(), { timeout: 8000 })
  expect(session.view()).toMatchObject({ reviews: {}, failure: expect.stringContaining('01-walk.json'), comments: [{ state: '대기' }] })
  expect(files()).toEqual(before)
}, 15000)
