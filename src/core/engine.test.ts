import { execFile, spawnSync } from 'node:child_process'
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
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
