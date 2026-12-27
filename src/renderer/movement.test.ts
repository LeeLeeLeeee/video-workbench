import { expect, test } from 'vitest'
import { corner, shift, viewAt } from '../core/motion'
import { sceneSchema } from '../shared/schema'
import type { AssetItem, Assets, Scene } from '../shared/types'
import { moveItem } from './model'
import { cameraGap, movesFor, newMove, retimeMove, setPath, strideDistance, toggleFollow } from './movement'

const actor: AssetItem = { id: 'tol', asset: '톨', animation: '걷기', foot: [60, 150], scale: 1, speed: 1, flip: false }
const scene: Scene = { id: 's', title: '이동', ms: 2000, items: [actor], effects: [] }
const motion = { src: '', width: 320, height: 180, foot: [160, 180] as [number, number], loop: true, durations: [100, 100] }
const assets: Assets = {
  톨: { id: 'tol', kind: 'character', revision: '1', name: '톨', motions: { 걷기: { ...motion, strides: [3, 5] } } },
  노을: { id: 'sky', kind: 'background', revision: '1', name: '노을', motions: { 앞: motion } }
}

test('동작을 재생하는 구간으로 시작하고 보폭, 배율과 빠르기로 권장 거리를 구한다', () => {
  const item: AssetItem = { ...actor, scale: 2, speed: 1.5, play: [300, 1300] }
  const move = newMove(scene, item)
  expect(move).toMatchObject({ at: { ms: 300 }, ms: 1000 })
  expect(strideDistance(scene, item, move, assets)).toBe(120)
  expect(strideDistance(scene, item, move, {})).toBeUndefined()
  expect(strideDistance(scene, item, { ...move, ease: '가속' }, assets)).toBeUndefined()
})

test('기존 이동을 시간순으로 고르고 도착점, 가속과 양끝을 고쳐도 마커와 after 연결을 유지한다', () => {
  const original: Scene = { ...scene, markers: [{ id: 'm', name: '도착', ms: 1500 }], effects: [
    { id: 'b', effect: '이동', item: 'tol', by: [10, 0], at: { marker: 'm' }, ms: 200 },
    { id: 'a', effect: '이동', item: 'tol', by: [20, 0], at: { after: 'h' }, until: { marker: 'm' } },
    { id: 'h', effect: '히트스톱', item: '', at: { ms: 0 }, ms: 100 }
  ] }
  const first = (s: Scene) => movesFor(s, 'tol')[0]!
  const next = setPath(original, { ...first(original), by: [80, 0], ease: '가속' })
  const from = retimeMove(next, first(next), 'from', 300)
  const to = retimeMove(from, first(from), 'to', 1300)
  expect(sceneSchema.parse(to).effects[1]).toMatchObject({ at: { after: 'h', plus: 200 }, until: { marker: 'm', plus: -200 }, by: [80, 0], ease: '가속' })
  expect(to.effects[0]).toBe(original.effects[0])
  expect(shift(to, 'tol', 800)).toEqual([10, 0])
  expect(first(retimeMove(to, first(to), 'from', 1400)).ms).toBe(17)
})

test('따라가기는 처음 구도를 유지한다. 인물 위치를 고치거나 대상을 바꿔도 카메라가 중복되지 않는다', () => {
  const other: AssetItem = { ...actor, id: 'second', foot: [200, 155] }
  const s = setPath({ ...scene, items: [actor, other] }, { ...newMove(scene, actor), by: [100, 0] })
  const follow = toggleFollow(s, actor)
  expect(toggleFollow(follow, actor)).toEqual(s)
  expect(viewAt(follow, 0)).toEqual(viewAt(s, 0))
  expect(corner(viewAt(follow, 1000), 0.3)).toEqual([15, 0])
  expect(corner(viewAt(moveItem(follow, 'tol', 20, -5), 1000), 1.3)).toEqual([65, 0])
  const changed = toggleFollow(follow, other)
  expect(changed.effects.filter(e => e.effect === '카메라')).toHaveLength(1)
  expect(viewAt(changed, 1000)).toEqual(viewAt(s, 0))
})

test('기존 카메라에서 따라가기만 끄면 확대와 구도가 남는다', () => {
  const s: Scene = { ...scene, effects: [{ id: 'cam', effect: '카메라', item: '', follow: 'tol', center: [40, -60], zoom: 2, at: { ms: 0 }, ms: 400 }] }
  const fixed = toggleFollow(s, actor)
  expect(viewAt(fixed, 500)).toEqual(viewAt(s, 500))
  expect(fixed.effects[0]).not.toHaveProperty('follow')
})

test('가로 반복 겹은 세로가 모자란 만큼만, 고정 겹은 가로도 알린다', () => {
  const layer: AssetItem = { ...actor, id: 'bg', asset: '노을', animation: '앞', background: 'bg', depth: 1.3, foot: [160, 180] }
  const gap = (tile: boolean, dy: number) => cameraGap(toggleFollow(setPath({ ...scene, items: [actor, { ...layer, tile }] },
    { ...newMove(scene, actor), ms: 1000, by: [60, dy] }), actor), assets)
  expect(gap(true, 0)).toBeFalsy()
  expect(gap(true, 10)).toContain('아래에 13px 부족')
  expect(gap(false, 0)).toContain('오른쪽에 78px 부족')
})
