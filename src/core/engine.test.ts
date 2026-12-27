import { execFile, spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { expect, test, onTestFinished } from 'vitest'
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
