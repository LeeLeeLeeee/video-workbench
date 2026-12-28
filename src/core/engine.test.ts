import { execFile, spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { expect, test, onTestFinished } from 'vitest'
import { sceneSchema } from '../shared/schema'
import type { Issue } from '../shared/types'
import { readJson, saveJson } from './files'

async function tempProject() {
  const dir = await mkdtemp(join(tmpdir(), 'film-test-'))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  return dir
}

// 둘째 씬은 입자, 흔들림, 쉐이더를 모두 쓴다.
test.each([['톨의-세-갈래-길', '02', '1.85'], ['종이-울리기-전에', '04', '0.45']])('별도 프로세스에서 뽑은 같은 시각의 스틸은 바이트까지 같다: %s', async (sample, scene, at) => {
  const cwd = await tempProject()
  await cp('samples/' + sample, cwd, { recursive: true })
  async function still() {
    const args = [resolve('out/main/film.js'), 'still', scene, '--at', at]
    await promisify(execFile)(resolve('node_modules/.bin/electron'), args, { cwd, timeout: 8000 })
    const file = join(cwd, 'still.png')
    const png = await readFile(file)
    await rm(file)
    return png
  }
  const first = await still()
  expect(first.equals(await still())).toBe(true)
}, 20000)

test('없어진 시작 컷은 재생 구간 처음에 한 번만 알리고 씬은 그대로 둔다', async () => {
  const cwd = await tempProject()
  await cp('samples/톨의-세-갈래-길', cwd, { recursive: true })
  const path = join(cwd, 'scenes/01-walk.json')
  const { data, hash } = await readJson(path)
  const scene = sceneSchema.parse(data)
  const tol = scene.items.find(i => i.id === 'tol')
  if (!tol || !('asset' in tol)) throw new Error('톨이 없습니다.')
  tol.startCut = 999
  await saveJson(path, scene, hash)
  const result = spawnSync(resolve('node_modules/.bin/electron'), [resolve('out/main/film.js'), 'check'], { cwd, encoding: 'utf8', timeout: 8000 })
  expect(result.status, result.stderr).toBe(1)
  const issues: Issue[] = JSON.parse(result.stdout)
  expect(issues.filter(i => i.kind === '시작 컷')).toMatchObject([
    { items: ['tol'], ms: 1500, message: expect.stringContaining('1컷부터 재생') }
  ])
  expect((await readJson(path)).data).toEqual(scene)
}, 10000)

test('선은 전체 경로의 75%를 넘어 묻힌 경우만 끝 프레임까지 살펴 한 번 알린다', async () => {
  const cwd = await tempProject()
  await mkdir(join(cwd, 'scenes'))
  await saveJson(join(cwd, 'comments.json'), [], null)
  const scenes = [{ id: 'route', file: 'route.json', transition: '컷' }]
  await saveJson(join(cwd, 'video.json'), { title: '항로', width: 320, height: 180, fps: 60, scenes }, null)
  const line = (id: string, y: number, x: number, color = '#232b44') => ({ id, line: [[10, y], [x, y]], color })
  const items = [
    line('white25', 20, 34, '#ffffff'), line('edge', 20, 109),
    line('white24', 40, 33, '#ffffff'), line('hidden', 40, 109),
    line('outside', 60, 509), line('partial', 80, 109), line('late', 100, 109)
  ]
  const effects = [
    { id: 'a', item: 'partial', effect: '라인 드로잉', at: { ms: 850 }, ms: 500 },
    { id: 'b', item: 'late', effect: '라인 드로잉', at: { ms: 850 }, ms: 150 }
  ]
  const scene = { id: 'route', title: '별', ms: 1000, background: '#2a3350', items, effects }
  const path = join(cwd, 'scenes/route.json')
  await saveJson(path, scene, null)
  const result = spawnSync(resolve('node_modules/.bin/electron'), [resolve('out/main/film.js'), 'check'], { cwd, encoding: 'utf8', timeout: 8000 })
  expect(result.status, result.stderr).toBe(1)
  const issues: Issue[] = JSON.parse(result.stdout)
  expect(issues.filter(i => i.kind === '묻힘')).toMatchObject([
    { items: ['hidden'], ms: 0 }, { items: ['late'], ms: 983 }
  ])
  expect((await readJson(path)).data).toEqual(scene)
}, 10000)

test('사라지는 동안에도 원래 묻힌 자막과 딤 뒤에 흐리게 남는 자막만 알린다', async () => {
  const cwd = await tempProject()
  await mkdir(join(cwd, 'scenes'))
  await saveJson(join(cwd, 'comments.json'), [], null)
  const scenes = [{ id: 'night', file: 'night.json', transition: '컷' }]
  await saveJson(join(cwd, 'video.json'), { title: '밤', width: 320, height: 180, fps: 60, scenes }, null)
  const items = [
    { id: 'fade', color: '#ffffff' },
    { id: 'hidden', color: '#232b44', from: 2250 },
    { id: 'stay', color: '#ffffff' }
  ].map((item, i) => ({ ...item, text: '별', size: 12, center: [160, 40 + i * 50] }))
  const effects = items.map(({ id }) => ({
    id: 'dim-' + id, item: id, effect: '딤', at: { ms: id === 'stay' ? 0 : 2200 }, ms: 800, amount: id === 'stay' ? .85 : 1
  }))
  await saveJson(join(cwd, 'scenes/night.json'), { id: 'night', title: '밤', ms: 3000, background: '#232b44', items, effects }, null)
  const result = spawnSync(resolve('node_modules/.bin/electron'), [resolve('out/main/film.js'), 'check'], { cwd, encoding: 'utf8', timeout: 8000 })
  expect(result.status, result.stderr).toBe(1)
  expect(result.stdout, result.stderr).toBeTruthy()
  expect(JSON.parse(result.stdout)).toMatchObject([
    { kind: '묻힘', items: ['hidden'], ms: 2250 },
    { kind: '묻힘', items: ['stay'], ms: 1000 }
  ])
}, 10000)

test('읽은 뒤 외부에서 바꾼 파일을 보존하고 임시 파일과 잠금을 지운다', async () => {
  const dir = await tempProject()
  for (const name of ['video.json', '02-paths.json']) {
    const file = join(dir, name)
    await saveJson(file, { title: '처음' }, null)
    const { hash } = await readJson(file)
    const external = '{"title":"외부 수정"}'
    await writeFile(file, external)
    await expect(saveJson(file, { title: '내 수정' }, hash)).rejects.toThrow('다른 곳')
    expect(await readFile(file, 'utf8')).toBe(external)
  }
  expect((await readdir(dir)).sort()).toEqual(['02-paths.json', 'video.json'])
})

test('저장 중 종료된 프로세스의 잠금을 회수해 다시 저장한다', async () => {
  const dir = await tempProject()
  const file = join(dir, 'video.json')
  const hash = await saveJson(file, { title: '처음' }, null)
  const child = spawnSync(process.execPath, ['-e', 'process.exit(0)'])
  expect(child.status).toBe(0)
  await writeFile(file + '.lock', String(child.pid))
  await saveJson(file, { title: '다시 저장' }, hash)
  expect((await readJson(file)).data).toEqual({ title: '다시 저장' })
  expect(await readdir(dir)).toEqual(['video.json'])
})

test('카메라가 있어도 잘린 자막과 잘린 채 멈춘 자막만 처음 잘린 시각에 알린다', async () => {
  const cwd = await tempProject()
  await mkdir(join(cwd, 'scenes'))
  await saveJson(join(cwd, 'comments.json'), [], null)
  const scenes = [{ id: 'zoom', file: 'zoom.json', transition: '컷' }]
  await saveJson(join(cwd, 'video.json'), { title: '확대', width: 320, height: 180, fps: 60, scenes }, null)
  const items = [
    { id: 'fixed', x: 318, from: 250 }, { id: 'inside', x: 160 }, { id: 'slide', x: -80 },
    { id: 'stop', x: 160 }, { id: 'hidden', x: 400 }
  ].map(({ id, x, from }, i) => ({ id, from, text: '봄 소식', size: 12, center: [x, 25 + i * 32], color: '#ffffff' }))
  const effects = [
    { id: 'camera', item: '', effect: '카메라', at: { ms: 0 }, ms: 1000, zoom: 2 },
    { id: 'in', item: 'slide', effect: '이동', at: { ms: 0 }, ms: 500, by: [240, 0] },
    { id: 'out', item: 'slide', effect: '이동', at: { ms: 1500 }, ms: 500, by: [240, 0] },
    { id: 'move', item: 'stop', effect: '이동', at: { ms: 500 }, ms: 1000, by: [158, 0] }
  ]
  await saveJson(join(cwd, 'scenes/zoom.json'), { id: 'zoom', title: '확대', ms: 2500, background: '#000000', items, effects }, null)
  const result = spawnSync(resolve('node_modules/.bin/electron'), [resolve('out/main/film.js'), 'check'], { cwd, encoding: 'utf8', timeout: 8000 })
  expect(result.status, result.stderr).toBe(1)
  const issues = (JSON.parse(result.stdout) as Issue[]).filter(i => i.kind === '화면 밖')
  expect(issues).toHaveLength(3)
  expect(issues).toContainEqual(expect.objectContaining({ items: ['fixed'], ms: 250 }))
  expect(issues).toContainEqual(expect.objectContaining({ items: ['hidden'], ms: 0 }))
  const stop = issues.find(i => i.items[0] === 'stop')
  expect(stop?.ms).toBeGreaterThan(500)
  expect(stop?.ms).toBeLessThan(1500)
}, 10000)
