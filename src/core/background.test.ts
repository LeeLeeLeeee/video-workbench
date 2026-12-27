import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { drawOrder, layersOf } from '../shared/background'
import { sceneSchema } from '../shared/schema'
import type { Asset, AssetItem, Scene } from '../shared/types'
import { checkBackgroundEdit, promptFor } from '../main/session'
import { splitFace } from '../renderer/portrait'
import { isAsset, itemName, mergeScenes, moveItem, placeBackground, reorderItem, resizeBackground, withBackground } from '../renderer/model'
import { bundleDirectory, importBundle, listBundles, replaceBundle } from './assets'
import { corner, viewAt } from './motion'

test('게임으로 보낸 최신 판의 겹마다 카메라 깊이를 쓰고, 필요한 겹이 빠지면 교체를 막는다', async () => {
  const root = await mkdtemp(join(tmpdir(), 'film-layers-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const assetId = randomUUID()
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
  const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
  async function send(dir: string, exportVersion: number, name: string) {
    await mkdir(dir, { recursive: true })
    const layers = ['sky', name].map((id, index) => ({
      id, name: id, speed: index ? 1.2 : 0.1, file: 'layer-' + id + '.png', sha256: hash(png), ...(index && { front: true })
    }))
    for (const layer of layers) await writeFile(join(dir, layer.file), png)
    const spec = JSON.stringify({ layers })
    await writeFile(join(dir, 'background.png'), png)
    await writeFile(join(dir, 'asset.json'), spec)
    await writeFile(join(dir, 'export.json'), JSON.stringify({
      version: 2, assetId, exportVersion, name: '동산', kind: 'background', files: { 'asset.json': hash(spec), 'background.png': hash(png) }
    }))
  }
  const old = join(root, 'exports', assetId), latest = join(root, 'exports-by-game', 'demo', assetId)
  await send(old, 1, 'tree')
  await send(latest, 2, 'grass')
  expect(await bundleDirectory(root, assetId)).toBe(latest)
  const current = await importBundle(root, latest)
  const scene = placeBackground({ id: 'one', title: '걷기', ms: 1000, items: [], effects: [
    { id: 'pan', effect: '카메라', item: '', at: { ms: 0 }, ms: 1000, center: [260, 90] }
  ] }, current, 'bg')
  const view = viewAt(scene, 1000)
  expect(scene.items.filter(isAsset).map(i => corner(view, i.depth)[0])).toEqual([10, 120])
  await writeFile(join(latest, 'layer-grass.png'), 'changed')
  const [candidate] = await listBundles(root)
  expect(candidate.animations).toContain('tree')
  await expect(replaceBundle(root, current, [scene], old, candidate.revision)).rejects.toThrow('grass')
})

const motion = { src: '', width: 640, height: 270, foot: [320, 270] as [number, number], durations: [100], loop: true }
const field: Asset = { id: 'field', name: '들판', revision: '1', kind: 'background',
  motions: { sky: motion, hill: motion, grass: motion },
  layers: [{ id: 'sky', speed: 0.1 }, { id: 'hill', speed: 0.4 }, { id: 'grass', speed: 1, front: true }] }
const assets = { 들판: field }
const empty: Scene = { id: 'one', title: '걷기', ms: 1000, items: [], effects: [] }
const face: AssetItem = { id: 'face', asset: '톨', foot: [160, 150], scale: 1, flip: false, speed: 1, animation: '웃음' }
const bg = placeBackground(empty, field, 'bg')

test('뒤 겹, 인물과 선, 앞 겹, 글자 순서 안에서만 바꾼다', () => {
  const old: Scene = { ...empty, items: [{ id: 't', text: '안녕', center: [160, 150], size: 12 }, face] }
  expect(drawOrder(old.items, assets)).toBe(old.items)
  const scene = placeBackground(old, field, 'bg')
  const items = drawOrder([...scene.items, { id: 'line', line: [], color: '#000000' }], assets)
  expect(items.map(i => i.id)).toEqual(['bg', 'bg-1', 'face', 'line', 'bg-2', 't'])
  const current = { ...scene, items }
  expect(reorderItem(current, 'face', -1)).toBe(current)
  expect(reorderItem(current, 'line', 1)).toBe(current)
  expect(reorderItem(current, 'face', 1).items[2].id).toBe('line')
})

test('한 겹을 골라도 배경 전체에 요청하고 겹 일부만 바꾼 답을 막는다', () => {
  expect(itemName(bg, 'bg-2')).toBe('들판 · 겹 3장')
  const prompt = promptFor({ scenes: [bg], comments: [], assets, video: { title: '들판', width: 320, height: 180, fps: 60,
    scenes: [{ id: bg.id, file: 'one.json', transition: '컷' }] } }, bg.id, 'one.json',
    [{ id: 'c', item: 'bg-2', from: 0, to: 1000, scenes: [bg.id], state: '대기', text: '옮겨 줘' }])
  expect(prompt).toContain('들판 묶음 bg 전체')
  expect(prompt).toContain('bg(sky), bg-1(hill), bg-2(grass)')
  const moved = moveItem(bg, 'bg-2', 2, 1)
  checkBackgroundEdit(bg, moved)
  expect(() => checkBackgroundEdit(bg, { ...bg, items: bg.items.slice(1) })).toThrow('배경 겹')
  for (const change of [{ background: 'other' }, { depth: 2 }, { foot: [4, 3] as [number, number] }]) {
    const items = bg.items.filter(isAsset)
    items[1] = { ...items[1], ...change }
    expect(() => checkBackgroundEdit(bg, { ...bg, items })).toThrow('들판')
  }
})

test('두 방법으로 씬을 만들 때 현재 카메라에서 보이는 겹의 위치와 배율을 잇는다', () => {
  const scene: Scene = { ...bg, items: [...bg.items, face], effects: [
    { id: 'pan', effect: '카메라', item: '', at: { ms: 0 }, ms: 1000, center: [341, 65], zoom: 2 }
  ] }
  const position = (s: Scene, ms: number) => layersOf(s, 'bg').map(i => {
    const v = viewAt(s, ms), [x, y] = corner(v, i.depth)
    return [(i.foot[0] - x) * v.k, (i.foot[1] - y) * v.k, v.k]
  })
  const { next, rest } = splitFace(scene, face, 'two', 583, assets)
  expect(layersOf(rest, 'bg')).toHaveLength(3)
  for (const s of [next, withBackground(scene, 583, empty, assets)]) expect(position(s, 0)).toEqual(position(scene, 583))
})

test('첫 겹이 사라진 묶음도 합칠 때 앞 씬과 이름이 겹치지 않는다', () => {
  const merged = mergeScenes(bg, { ...bg, id: 'b', items: bg.items.slice(1) })
  const other = merged.items.at(-1)!
  expect(layersOf(merged, other.id).map(i => i.animation)).toEqual(['hill', 'grass'])
  expect(layersOf(merged, 'bg')).toHaveLength(3)
})

test('큰 배경은 한 화면을 채우고 옆으로 긴 배경은 끝까지 움직일 수 있다', () => {
  for (const [width, height, scale, x] of [[1672, 941, 320 / 1672, 160], [1920, 540, 1 / 3, 320], [640, 180, 1, 320]]) {
    const picture = { ...motion, width, height, foot: [width / 2, height] as [number, number] }
    const scene = placeBackground(empty, { ...field, layers: undefined, motions: { 기준그림: picture } }, 'bg')
    expect(sceneSchema.parse(scene).items[0]).toMatchObject({ scale, foot: [x, 180] })
  }
  expect(layersOf(bg, 'bg').map(i => i.scale)).toEqual([2 / 3, 2 / 3, 2 / 3])
  expect(sceneSchema.safeParse({ ...empty, items: [{ ...face, scale: 0.5 }] }).success).toBe(false)
})

test('앞 겹에서 크기를 바꿔도 한 묶음만 움직이고 인물 순서와 카메라 속도는 그대로다', () => {
  const scene = placeBackground({ ...empty, items: [face] }, field, 'bg')
  const original = resizeBackground(scene, 'bg-2', assets, false)
  expect(original.items.map(i => i.id)).toEqual(['bg', 'bg-1', 'face', 'bg-2'])
  expect(layersOf(original, 'bg').map(i => [i.scale, i.foot, i.depth])).toEqual(
    [0.1, 0.4, 1].map(depth => [1, [320, 180], depth]))
  const both = placeBackground(original, field, 'other', assets)
  const fitted = resizeBackground(both, 'bg-1', assets, true)
  expect(layersOf(fitted, 'bg')).toEqual(layersOf(scene, 'bg'))
  expect(layersOf(fitted, 'other')).toEqual(layersOf(both, 'other'))
  expect(fitted.items.find(i => i.id === face.id)).toBe(face)
})

test('화면 크기로 줄인 뒤에는 끌어도 배경 밖이 드러나지 않는다', () => {
  const moved = moveItem(bg, 'bg-1', -1000, 1000, assets)
  expect(layersOf(moved, 'bg').map(i => i.foot)).toEqual([[106, 180], [106, 180], [106, 180]])
})

test('새 배경은 먼저 놓은 배경 위에 보이고 인물은 두 묶음의 앞뒤 겹 사이에 남는다', () => {
  const original = placeBackground({ ...empty, items: [face] }, field, 'first')
  const both = placeBackground(original, field, 'next', assets)
  expect(both.items.map(i => i.id)).toEqual(['first', 'bg-1', 'next', 'bg-3', 'face', 'bg-2', 'bg-4'])
  expect(original.items.map(i => i.id)).toEqual(['first', 'bg-1', 'face', 'bg-2'])
})
