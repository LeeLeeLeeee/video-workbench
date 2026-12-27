import { createHash, randomUUID } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { listBundles, loadAssets } from '../core/assets'
import { Session } from './session'

const name = '종지기 뒤'
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'film-replace-'))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'video')
  await cp('samples/종이-울리기-전에', root, { recursive: true })
  const session = await Session.open(root, { program: '', script: '' }, () => undefined)
  const old = session.assets[name]
  const id = randomUUID()
  const source = join(dir, 'exports', id)
  await cp(join(root, 'assets', old.id), source, { recursive: true })
  const spec: { motions: Record<string, { loop?: boolean; frameWidth: number }> } =
    JSON.parse(await readFile(join(source, 'asset.json'), 'utf8'))
  const meta: { assetId: string; files: Record<string, string> } = JSON.parse(await readFile(join(source, 'export.json'), 'utf8'))
  meta.assetId = id
  async function publish() {
    const data = JSON.stringify(spec)
    meta.files['asset.json'] = createHash('sha256').update(data).digest('hex')
    await writeFile(join(source, 'asset.json'), data)
    await writeFile(join(source, 'export.json'), JSON.stringify(meta))
    return (await listBundles(dir))[0]
  }
  const replace = (revision: string) => session.replaceAsset(name, source, revision)
  return { session, root, old, id, source, meta, spec, publish, replace }
}

test('새 번호로 교체하고 한 번에 파일과 화면을 복원한다', async () => {
  const { session, root, old, id, spec, publish, replace } = await fixture()
  const start = session.snapshot()
  spec.motions.돌기.loop = false
  await replace((await publish()).revision)
  expect(await session.changedScenes(start)).toEqual([1, 4])
  expect(session.assets[name].id).toBe(id)
  expect((await loadAssets(root))[name].motions.돌기.loop).toBe(false)
  expect(await session.undo()).toBe(true)
  expect(session.assets[name]).toEqual(old)
  expect((await loadAssets(root))[name]).toEqual(old)
  expect(session.view().scenes).toEqual(start.scenes)
  expect(await session.changedScenes(start)).toEqual([])
  expect(session.view().canUndo).toBe(false)
})

test('처음부터 쓰는 동작과 중간에 바꾸는 동작을 씬별로 알린다', async () => {
  const { spec, publish, replace, session } = await fixture()
  delete spec.motions.돌기
  await expect(replace((await publish()).revision)).rejects.toThrow(/정적.*돌기\n.*타격.*돌기/)
  expect(session.view().canUndo).toBe(false)
})

test('예전 묶음은 열되 교체할 때는 반복 누락을 알린다', async () => {
  const { spec, publish, replace, session, root, old, source } = await fixture()
  delete spec.motions.돌기.loop
  const next = await publish()
  expect(next.missingLoop).toEqual(['돌기'])
  await expect(replace(next.revision)).rejects.toThrow(/loop.*돌기/)
  await cp(source, join(root, 'assets', old.id), { recursive: true })
  expect((await loadAssets(root))[name].motions.돌기.loop).toBe(true)
  expect(session.view().canUndo).toBe(false)
})

test('한 컷 그림은 반복 값이 없어도 교체하고, 부위 정보에 발 줄이 없으면 동작의 발 줄을 쓴다', async () => {
  const { spec, publish, replace, session } = await fixture()
  delete spec.motions.기준그림.loop
  Object.assign(spec.motions.돌기, { loop: true, anchor: undefined, directionGroundY: 5, partRig: { version: 1 } })
  const next = await publish()
  expect(next.missingLoop).toEqual([])
  await replace(next.revision)
  const { 기준그림, 돌기 } = session.assets[name].motions
  expect([기준그림.loop, 돌기.loop, 돌기.foot[1]]).toEqual([false, true, 5])
})

test('확인 뒤 바뀐 묶음, 해시 불일치, PNG 크기 오류를 거절한다', async () => {
  const { root, old, source, spec, publish, replace } = await fixture()
  const { revision } = await publish()
  spec.motions.돌기.loop = false
  await publish()
  await expect(replace(revision)).rejects.toThrow('미리 본 묶음')
  await writeFile(join(source, 'asset.json'), '{}')
  await expect(replace(revision)).rejects.toThrow('해시')
  spec.motions.돌기.frameWidth++
  await publish()
  await expect(replace(revision)).rejects.toThrow('크기')
  expect((await loadAssets(root))[name]).toEqual(old)
})

test('같은 번호로 설치한 뒤 다시 읽기에 실패하면 원래 폴더를 되살린다', async () => {
  const { session, root, old, meta, spec, publish, replace } = await fixture()
  meta.assetId = old.id
  spec.motions.돌기.loop = false
  const dir = join(root, 'assets')
  const before = await readdir(dir)
  await mkdir(join(dir, 'broken'))
  await expect(replace((await publish()).revision)).rejects.toThrow('broken')
  await rm(join(dir, 'broken'), { recursive: true })
  expect(await readdir(dir)).toEqual(before)
  expect((await loadAssets(root))[name]).toEqual(old)
  expect(session.view().canUndo).toBe(false)
})

test('내보내는 동안 바꾼 소리를 쓰는 씬과 배경음이 바뀐 경우를 가린다', async () => {
  const { session } = await fixture()
  const start = session.snapshot()
  const { sounds, video } = session.view()
  await session.edit({ sounds: { ...sounds, 돌진: { ...sounds.돌진, skip: 100 } } })
  expect(await session.changedScenes(start)).toEqual([3])
  await session.undo()
  await session.edit({ video: { ...video, backgroundSound: { ...video.backgroundSound!, volume: -10 } } })
  expect(await session.changedScenes(start)).toEqual([1, 2, 3, 4])
  await session.undo()
  expect(await session.changedScenes(start)).toEqual([])
})
