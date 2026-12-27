import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { placeBackground } from '../renderer/model'
import { playbackScene } from '../shared/time'
import type { Asset, FilmRoom, Scene } from '../shared/types'
import { importBundle, loadAssets } from './assets'
import { frameAt, roomOrder } from './draw'
import { listRooms, readFilmRoom, roomDirectory } from './filmRoom'
import { viewAt } from './motion'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const hash = createHash('sha256').update(png).digest('hex')
const file = hash + '.png'
const room: FilmRoom = {
  id: randomUUID(), key: hash, sent: 1, edition: 1, game: '마을', room: '담', view: 'quarter',
  size: [1, 1], first: [-159, -89], notes: [], layers: [{ file, at: [0, 0], speed: 1, plane: 'back' }]
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'film-room-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const send = async (sent: number, version = 1) => {
    const id = randomUUID(), dir = join(root, id)
    await mkdir(dir)
    await writeFile(join(dir, 'room.json'), JSON.stringify({ ...room, id, sent, version, files: { [file]: hash, 'preview.png': hash } }))
    await writeFile(join(dir, file), png)
    await writeFile(join(dir, 'preview.png'), png)
    return dir
  }
  return { root, send }
}

test('다시 보내면 최신 묶음을 보여 주고 기존 프로젝트는 설치한 사본을 연다', async () => {
  const { root, send } = await setup()
  const first = await send(1), project = join(root, 'project')
  const { asset } = await readFilmRoom(first)
  await importBundle(project, first, asset.revision)
  const second = await send(2)
  const { rooms } = await listRooms(root)
  expect(rooms.map(r => r.sent)).toEqual([2])
  expect(await roomDirectory(root, rooms[0].id)).toBe(second)
  await expect(importBundle(project, second, asset.revision)).rejects.toThrow('방이 바뀌었습니다')
  await rm(first, { recursive: true })
  expect((await loadAssets(project))[asset.name]).toEqual(asset)
})

test('모르는 판과 바뀐 그림을 거절한다', async () => {
  const { root, send } = await setup()
  const dir = await send(1)
  await send(2, 7)
  expect((await listRooms(root)).errors[0]).toContain('7판')
  await writeFile(join(dir, file), 'changed')
  await expect(readFilmRoom(dir)).rejects.toThrow('그림이 바뀌었습니다')
})

test('인물이 담을 지날 때 순서가 바뀌고 카메라 이동은 겹별 배율을 따른다', () => {
  const asset: Asset = { id: room.id, name: '방', kind: 'background', revision: '1', motions: {},
    room: { ...room, size: [800, 360], first: [100, 20], layers: [
      { file: '하늘', plane: 'back', speed: .3, repeat: 'x', at: [0, 0] },
      { file: '담', plane: 110, speed: 1, at: [0, 0] },
      { file: '나무', plane: 'front', speed: 1.3, at: [0, 0] }
    ] } }
  const source: Scene = { id: 's', title: '이동', ms: 2000,
    items: [{ id: 'tol', asset: '톨', animation: '걷기', foot: [60, 60], scale: 1, speed: 1, flip: false }],
    effects: [{ id: 'a', effect: '이동', item: 'tol', by: [0, 60], at: { ms: 0 }, ms: 1000 }] }
  const scene = playbackScene(placeBackground(source, asset, 'bg'))
  const order = (ms: number, x: number) => roomOrder(scene.items, scene, { 방: asset }, { ...viewAt(scene, ms), x }, ms)
    .flatMap(i => 'asset' in i ? [[i.animation, i.foot[0]]] : [])
  expect(order(0, 160).slice(1)).toEqual([['하늘', -30], ['걷기', 60], ['담', -100], ['나무', -130]])
  expect(order(1000, 260).slice(1)).toEqual([['하늘', 40], ['담', -100], ['걷기', 60], ['나무', -160]])
})

test('제자리에서 확대해도 겹마다 화면 가운데에 오는 자리는 그대로다', () => {
  const asset: Asset = { id: room.id, name: '방', kind: 'background', revision: '1', motions: {},
    room: { ...room, size: [800, 360], first: [100, 20], layers: [{ file: '하늘', plane: 'back', speed: .1, repeat: 'x', at: [0, 0] }] } }
  const source: Scene = { id: 's', title: '확대', ms: 2000, items: [],
    effects: [{ id: 'c', effect: '카메라', item: '', zoom: 2, at: { ms: 0 }, ms: 1000 }] }
  const scene = playbackScene(placeBackground(source, asset, 'bg'))
  const sky = (ms: number) => roomOrder(scene.items, scene, { 방: asset }, viewAt(scene, ms), ms)[1]
  expect(sky(1000)).toEqual(sky(0))
})

test('덜 쓴 묶음은 이유와 다시 보낼 방법을 알린다', async () => {
  const { root, send } = await setup()
  const broken = await send(1), missing = await send(2)
  await writeFile(join(broken, 'room.json'), '{"version":')
  expect((await listRooms(root)).errors).toEqual(['방 묶음의 room.json이 깨졌습니다. 게임 앱에서 방을 다시 보내 주세요.'])
  await rm(join(missing, 'preview.png'))
  await expect(readFilmRoom(missing)).rejects.toThrow('preview.png 파일을 확인하세요')
})

test('물은 각 컷의 시간대로 반복한다', () => {
  expect([0, 69, 70, 209, 210].map(ms => frameAt({
    src: '', foot: [0, 0], width: 1, height: 1, durations: [70, 140], loop: true
  }, ms))).toEqual([0, 0, 1, 1, 0])
})

test('방을 바꿔도 씬 안에서 쓰던 번호와 시간과 이동을 유지한다', () => {
  const asset: Asset = { id: room.id, name: '새 방', kind: 'background', revision: '1', motions: {}, room }
  const source: Scene = { id: 's', title: '교체', ms: 2000,
    items: [{ id: 'bg', background: 'bg', asset: '앞 방', animation: '기준그림', foot: [0, 0], scale: 1, speed: 1, flip: false, from: 100, to: 1400 }],
    effects: [{ id: 'a', effect: '이동', item: 'bg', by: [30, 0], at: { ms: 100 }, ms: 1000 }] }
  expect(placeBackground(source, asset, 'bg', {}, 'bg')).toEqual({
    ...source, items: [{ ...source.items[0], asset: '새 방', foot: [159, 89] }]
  })
})
