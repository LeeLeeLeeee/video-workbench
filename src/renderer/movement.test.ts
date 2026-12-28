import { expect, test } from 'vitest'
import { pose, type DrawAssets } from '../core/draw'
import { checkTiming, corner, elapsed, flipAt, shift, viewAt } from '../core/motion'
import { sceneSchema } from '../shared/schema'
import { playbackScene } from '../shared/time'
import type { AssetItem, Assets, Scene } from '../shared/types'
import { splitCaption } from './captionTime'
import { changes, mergeScenes, moveItem, setLength } from './model'
import { splitFace } from './portrait'
import { arrival, cameraGapSteps, chainMove, dragEnd, movesFor, newMove, retimeMove, setFacing, setPath, strideDistance, toggleFollow } from './movement'

const actor: AssetItem = { id: 'tol', asset: '톨', animation: '걷기', foot: [60, 150], scale: 1, speed: 1, flip: false }
const scene: Scene = { id: 's', title: '이동', ms: 2000, items: [actor], effects: [] }
const motion = { src: '', width: 320, height: 180, foot: [160, 180] as [number, number], loop: true, durations: [100, 100] }
const assets: Assets = {
  톨: { id: 'tol', kind: 'character', revision: '1', name: '톨', motions: { 걷기: { ...motion, strides: [3, 5] } } },
  노을: { id: 'sky', kind: 'background', revision: '1', name: '노을', motions: { 앞: motion } }
}

const finish = (scene: Scene, assets: Assets): string => {
  const steps = cameraGapSteps(scene, assets)
  for (;;) { const next = steps.next(); if (next.done) return next.value }
}

test('동작을 재생하는 구간으로 시작하고 보폭, 배율과 빠르기로 권장 거리를 구한다', () => {
  const item: AssetItem = { ...actor, scale: 2, speed: 1.5, play: [300, 1300] }
  const move = newMove(scene, item)!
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

test('이동의 끝을 당기면 도착 마커와 거기에 붙은 효과가 함께 움직인다', () => {
  const linked = (end: object): Scene => ({ ...scene, markers: [{ id: 'm', name: '도착', ms: 1500, endOf: 'a' }], effects: [
    { id: 'a', effect: '이동', item: 'tol', by: [20, 0], at: { ms: 500 }, ...end } as Scene['effects'][number],
    { id: 'h', effect: '히트스톱', item: '', at: { marker: 'm' }, ms: 100 }
  ] })
  for (const end of [{ ms: 1000 }, { until: { marker: 'm' } }]) {
    const s = linked(end), next = retimeMove(s, movesFor(s, 'tol')[0]!, 'to', 1200)
    const move = movesFor(next, 'tol')[0]!
    expect([move.at.ms, move.ms, next.markers![0]!.ms]).toEqual([500, 700, 1200])
    expect(next.effects[1]).toBe(s.effects[1])
    expect(retimeMove(s, movesFor(s, 'tol')[0]!, 'from', 800).markers).toEqual(s.markers)
  }
})

test('따라가기는 처음 구도를 유지한다. 인물 위치를 고치거나 대상을 바꿔도 카메라가 중복되지 않는다', () => {
  const other: AssetItem = { ...actor, id: 'second', foot: [200, 155] }
  const s = setPath({ ...scene, items: [actor, other] }, { ...newMove(scene, actor)!, by: [100, 0] })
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
  const gap = (tile: boolean, dy: number) => finish(toggleFollow(setPath({ ...scene, items: [actor, { ...layer, tile }] },
    { ...newMove(scene, actor)!, ms: 1000, by: [60, dy] }), actor), assets)
  expect(gap(true, 0)).toBeFalsy()
  expect(gap(true, 10)).toContain('아래에 13px 부족')
  expect(gap(false, 0)).toContain('오른쪽에 78px 부족')
})

test('도착 모습은 겹친 다른 이동과 히트스톱까지 더한 실제 자리다', () => {
  const s: Scene = { ...scene, ms: 4000, effects: [
    { id: 'a', effect: '이동', item: 'tol', by: [80, 0], at: { ms: 0 }, ms: 1000 },
    { id: 'b', effect: '이동', item: 'tol', by: [0, -30], at: { ms: 500 }, ms: 1000 },
    { id: 'h', effect: '히트스톱', item: '', at: { ms: 700 }, ms: 300 }
  ] }
  for (const move of movesFor(s, 'tol')) {
    const { ms, by } = arrival(s, move), from = shift(s, 'tol', move.at.ms)
    expect(ms).toBeGreaterThanOrEqual(move.at.ms + 1300)
    expect(shift(s, 'tol', ms)).toEqual([from[0] + by[0], from[1] + by[1]])
  }
})

test('다른 카메라 위에서 따라가기를 켰다 끄면 원래 카메라가 그대로 남는다', () => {
  const s: Scene = { ...scene, effects: [
    { id: 'c', effect: '카메라', item: '', center: [200, 90], at: { ms: 0 }, ms: 0 },
    { id: 'd', effect: '카메라', item: '', center: [260, 90], at: { ms: 0 }, ms: 1000 }
  ] }
  expect(toggleFollow(toggleFollow(s, actor), actor)).toEqual(s)
})

test('나중에 시작한 따라가기를 끄면 카메라가 닿은 때의 구도를 남긴다', () => {
  const s: Scene = { ...scene, effects: [
    { id: 'a', effect: '이동', item: 'tol', by: [80, 0], at: { ms: 0 }, ms: 500 },
    { id: 'c', effect: '카메라', item: '', follow: 'tol', center: [0, -40], at: { ms: 1000 }, ms: 200 }
  ] }
  expect(viewAt(toggleFollow(s, actor), 1500)).toEqual(viewAt(s, 1500))
})

test('마커 없는 이동도 재생 시간으로 도착을 구하고 목표와 씬 끝의 자리를 구분한다', () => {
  const s: Scene = { ...scene, ms: 3000, effects: [
    { id: 'go', effect: '이동', item: actor.id, at: { ms: 0 }, ms: 3000, by: [240, 0] },
    { id: 'slow', effect: '슬로 모션', item: '', at: { ms: 1000 }, ms: 1000, rate: .25 }
  ] }
  const move = movesFor(s, actor.id)[0]!
  const message = '도착 3.75초 · 씬보다 0.75초 늦음'
  expect(arrival(s, move)).toEqual({ ms: 3750, by: [240, 0], ghost: [180, 0], message })
  expect(checkTiming(s).map(i => i.message)).toEqual(['go · ' + message])
  const marked = { ...s, markers: [{ id: 'end', name: '결승', ms: 3000, endOf: 'go' }] }
  expect(checkTiming(marked).map(i => i.message)).toEqual(['go · ' + message])
  const fixed = retimeMove(s, move, 'to', 2200)
  expect(arrival(fixed, movesFor(fixed, actor.id)[0]!)).toEqual({ ms: 2950, by: [240, 0], ghost: [240, 0] })
  expect(checkTiming(fixed)).toEqual([])
  expect(move.ms).toBe(3000)
})

test('겹친 이동과 멈춤은 씬 끝까지 재생한 변위를 쓰고 다음 씬 밖의 멈춤은 무시한다', () => {
  const s: Scene = { ...scene, effects: [
    { id: 'rise', effect: '이동', item: actor.id, at: { ms: 0 }, ms: 1800, by: [0, -90] },
    { id: 'go', effect: '이동', item: actor.id, at: { ms: 400 }, ms: 1600, by: [160, 0], ease: '가속' },
    { id: 'slow', effect: '슬로 모션', item: '', at: { ms: 500 }, ms: 1000, rate: .5 },
    { id: 'stop', effect: '히트스톱', item: '', at: { ms: 700 }, ms: 202 },
    { id: 'outside', effect: '히트스톱', item: '', at: { ms: 2100 }, ms: 400 }
  ] }
  const move = movesFor(s, actor.id)[1]!
  const result = arrival(s, move)
  expect(result.ms).toBe(2601)
  expect(elapsed(s, 400, result.ms - 1)).toBeLessThan(move.ms)
  expect(result.ghost).toEqual([39, -50])
  expect(arrival(toggleFollow(s, actor), move)).toEqual(result)
})

test('감속 없는 이동과 화면 밖으로 나가는 이동에는 새 검사 안내를 붙이지 않는다', () => {
  const move = { ...newMove(scene, actor)!, by: [400, 0] as [number, number] }
  const plain = setPath(scene, move)
  expect(arrival(plain, move)).toEqual({ ms: 2000, by: move.by, ghost: move.by })
  expect(checkTiming(plain)).toEqual([])
  const s: Scene = { ...plain, effects: [...plain.effects, { id: 'pause', effect: '히트스톱', item: '', at: { ms: 10 }, ms: 150 }] }
  expect(checkTiming(s)).toEqual([])
  expect(checkTiming(toggleFollow(s, actor)).map(i => i.message)).toEqual(['move-1 · 도착 2.15초 · 씬보다 0.15초 늦음'])
})

test('멈춘 채로 씬이 끝나면 출발 자리에 남고, 경계에 도착하면 늦지 않는다', () => {
  const move = { ...newMove(scene, actor)!, by: [80, 0] as [number, number] }
  const s: Scene = { ...scene, effects: [move, { id: 'stop', effect: '히트스톱', item: '', at: { ms: 0 }, ms: 2000 }] }
  expect(arrival(s, move)).toMatchObject({ ms: 4000, by: move.by, ghost: [0, 0] })
  expect(checkTiming(s)).toHaveLength(1)
  expect(checkTiming({ ...s, items: [{ ...actor, depth: 1, tile: true }] })).toEqual([])
  const full = { ...s, ms: 4000 }
  expect(arrival(full, move)).toEqual({ ms: 4000, by: move.by, ghost: move.by })
  expect(checkTiming(full)).toEqual([])
})

test('새 이동은 재생과 표시가 한 프레임도 겹치지 않으면 만들지 않는다', () => {
  const notices: string[] = []
  for (const left of [-10, 0, 10, 16, 17]) {
    const item: AssetItem = { ...actor, from: 100, to: 1800, play: [1800 - left, 2500] }
    const move = newMove({ ...scene, items: [item] }, item, message => notices.push(message))
    if (left === 17) expect(move).toMatchObject({ at: { ms: 1783 }, ms: 17 })
    else expect(move).toBeUndefined()
  }
  expect(notices.map(s => s.match(/\d+ms/)?.[0])).toEqual(['0ms', '0ms', '10ms', '16ms'])
})

test('앞 이동이 끝난 위치가 뒤 이동의 출발점이다. 모서리를 옮겨도 마지막 도착점은 그대로다', () => {
  const s: Scene = { ...scene, markers: [{ id: 'm', name: '굽이', ms: 600 }], effects: [
    { id: 'a', item: 'tol', effect: '이동', at: { ms: 100 }, until: { marker: 'm' }, by: [0, -30] },
    { id: 'b', item: 'tol', effect: '이동', at: { marker: 'm', plus: 200 }, ms: 700, by: [40, 0], ease: '가속' }
  ] }
  const first = movesFor(s, actor.id)[0]!
  expect(shift(s, actor.id, 800)).toEqual([0, -30])
  expect(shift(setPath(s, { ...first, by: [8, -25] }), actor.id, 1500)).toEqual([48, -25])
  const moved = dragEnd(s, first, [8, -25])
  expect(shift(moved, actor.id, 600)).toEqual([8, -25])
  expect(shift(moved, actor.id, 800)).toEqual([8, -25])
  expect(shift(moved, actor.id, 1500)).toEqual([40, -30])
  expect(sceneSchema.parse(moved).effects).toEqual([{ ...s.effects[0], by: [8, -25] }, { ...s.effects[1], by: [32, -5] }])
})

test('멈춤과 감속 뒤에 도착한 시각부터 다음 이동까지 잇고 늦게 찍은 재생 머리를 지킨다', () => {
  const s: Scene = { ...scene, effects: [
    { id: 'a', item: 'tol', effect: '이동', at: { ms: 100 }, ms: 400, by: [0, -30] },
    { id: 'stop', item: '', effect: '히트스톱', at: { ms: 200 }, ms: 100 },
    { id: 'slow', item: '', effect: '슬로 모션', at: { ms: 300 }, ms: 400, rate: 0.5 },
    { id: 'b', item: 'tol', effect: '이동', at: { ms: 1300 }, ms: 500, by: [40, 0] }
  ] }
  const first = movesFor(s, actor.id)[0]!
  const before = JSON.stringify(s)
  const notices: string[] = []
  const chain = (t: number) => chainMove(s, actor, first, t, message => notices.push(message))
  expect(chain(0)).toMatchObject({ at: { ms: 800 }, ms: 500, by: [0, 0] })
  expect(chain(1000)).toMatchObject({ at: { ms: 1000 }, ms: 300 })
  expect(chain(1283)?.ms).toBe(17)
  expect(chain(1284)).toBeUndefined()
  expect(notices).toEqual([expect.stringContaining('16ms')])
  expect(JSON.stringify(s)).toEqual(before)
})

test('표시와 재생 구간 중 먼저 닫히는 곳까지 멈춤과 슬로 모션을 빼서 잇는다', () => {
  const item: AssetItem = { ...actor, play: [0, 1700], to: { marker: 'out' } }
  const s: Scene = { ...scene, items: [item], markers: [{ id: 'out', name: '퇴장', ms: 1600 }], effects: [
    { id: 'a', item: 'tol', effect: '이동', at: { ms: 0 }, ms: 500, by: [10, 0] },
    { id: 'slow', item: '', effect: '슬로 모션', at: { ms: 500 }, ms: 500, rate: 0.5 },
    { id: 'stop', item: '', effect: '히트스톱', at: { ms: 1100 }, ms: 100 }
  ] }
  const next = chainMove(s, item, movesFor(s, item.id)[0]!, 0, message => { throw Error(message) })!
  expect(next.ms).toBe(750)
  expect(arrival(s, next).ms).toBe(1600)
  const shorter = chainMove(s, { ...item, play: [0, 1300] }, movesFor(s, item.id)[0]!, 0, message => { throw Error(message) })!
  expect(arrival(s, shorter).ms).toBe(1300)
})

test('겹친 앞 이동이 계속되는 동안에는 이을 수 없고 겹친 끝은 따로 옮긴다', () => {
  const s: Scene = { ...scene, effects: [
    { id: 'a', item: 'tol', effect: '이동', at: { ms: 0 }, ms: 900, by: [30, 0] },
    { id: 'b', item: 'tol', effect: '이동', at: { ms: 200 }, ms: 300, by: [0, -50] }
  ] }
  const [a, b] = movesFor(s, actor.id)
  const notices: string[] = []
  expect(chainMove(s, actor, b!, 0, text => notices.push(text))).toBeUndefined()
  expect(notices[0]).toContain('앞 이동')
  expect(chainMove(s, actor, b!, 900, text => notices.push(text))?.at.ms).toBe(900)
  expect(dragEnd(s, a!, [35, 0]).effects[1]).toEqual(s.effects[1])
})

test('걷기 컷과 보폭이 이어지고 카메라만 되짚은 길을 따라간다. 인물을 뒤집지 않는다', () => {
  const item = { ...actor, from: 0, to: scene.ms, startCut: 2 }
  const s = toggleFollow({ ...scene, items: [item], effects: [
    { id: 'a', item: 'tol', effect: '이동', at: { ms: 0 }, ms: 500, by: [20, 0] }
  ] }, item)
  const next = chainMove(s, item, movesFor(s, item.id)[0]!, 0, message => { throw Error(message) })!
  const joined = setPath(s, { ...next, by: [-60, 0] })
  const now = playbackScene(joined)
  const walk = assets.톨!.motions.걷기!
  // 그림 대신 컷 번호로 걷기 순서를 비교한다.
  const draw = { assets, cuts: new Map([[walk, [1, 2]]]) } as unknown as DrawAssets
  expect([399, 400, 499, 500, 600].map(t => pose(now, item, t, draw)?.cut)).toEqual([1, 2, 2, 1, 2])
  expect(movesFor(joined, item.id).map(m => strideDistance(joined, item, m, assets))).toEqual([20, 60])
  expect([0, 500, 1000, 2000].map(t => corner(viewAt(joined, t))[0])).toEqual([0, 20, 0, -40])
  expect(joined.items).toEqual([{ ...actor, from: 0, to: scene.ms, startCut: 2 }])
})

test('마커에 연결된 이동부터 돌아서고, 쉬는 동안과 방향이 없는 이동에서도 그쪽을 본다', () => {
  const move = { ...newMove(scene, actor)!, by: [40, 0] as [number, number], ms: 300 }
  const trip: Scene = { ...scene, markers: [{ id: 'turn', name: '돌기', ms: 600 }], effects: [
    { ...move, id: 'again', at: { ms: 1600 } },
    { ...move, id: 'back', at: { marker: 'turn' }, by: [-40, 0] },
    { ...move, id: 'up', at: { ms: 1100 }, by: [0, -30] }, move
  ] }
  const left = setFacing(trip, 'back', true)
  const times = [0, 599, 600, 1000, 1100, 1599, 1600, 1999]
  const directions = (s: Scene, item = actor) => times.map(t => flipAt(s, item, t))
  expect(directions(trip)).toEqual(times.map(() => false))
  expect(directions(left)).toEqual([false, false, true, true, true, true, true, true])
  const right = setFacing(left, 'again', false)
  expect(directions(right)).toEqual([false, false, true, true, true, true, false, false])
  expect(directions(right, { ...actor, flip: true })).toEqual(directions(right).map(f => !f))
  expect(setFacing(left, 'back')).toStrictEqual(trip)
  expect(directions({ ...left, effects: left.effects.filter(e => e.id !== 'back') })).toEqual(directions(trip))
  expect(changes(trip, left, () => 0)[0].text).toContain('보는 쪽')
  expect(shift(left, actor.id, 1500)).toEqual(shift(trip, actor.id, 1500))
  const edited = setPath(left, { ...movesFor(left, actor.id)[1], ease: '가속' })
  expect(edited.effects[1]).toMatchObject({ at: { marker: 'turn' }, reverse: true })
  expect(flipAt(retimeMove(edited, movesFor(edited, actor.id)[1], 'from', 700), actor, 650)).toBe(false)
})

test('이동 방향은 줄인 씬을 다시 늘리거나 대사를 나눠 인물을 옮기고 씬을 복사해 합쳐도 남는다', () => {
  const line = { id: 'say', text: '여기', speaker: actor.id, size: 10, center: [160, 28] as [number, number] }
  const turn = { ...newMove(scene, actor)!, at: { ms: 1000 }, ms: 500, reverse: true }
  const s = { ...scene, items: [actor, line], effects: [turn] }
  const short = sceneSchema.parse(JSON.parse(JSON.stringify(setLength(s, 1000))))
  expect(playbackScene(short).effects).toEqual([])
  const restored = setLength(short, 2000)
  expect(restored.effects).toEqual(s.effects)
  const { next, rest } = splitFace(splitCaption(restored, line, 900)!.scene, actor, 'new')
  expect(rest.effects).toEqual([])
  expect(next.items).toHaveLength(3)
  const merged = sceneSchema.parse(mergeScenes(next, structuredClone(next)))
  const second = { ...actor, id: merged.items[3].id }
  expect(second.id).not.toBe(actor.id)
  expect(merged.items[4]).toMatchObject({ speaker: second.id })
  expect([999, 1000].map(t => flipAt(merged, actor, t))).toEqual([false, true])
  expect([2999, 3000].map(t => flipAt(merged, second, t))).toEqual([false, true])
})
