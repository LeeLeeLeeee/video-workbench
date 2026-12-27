import { describe, expect, test } from 'vitest'
import { resolveScene } from '../shared/time'
import type { Effect, Scene } from '../shared/types'
import { changedRange, changes, mergeScenes, setLength } from './model'
import { detach, linkedTo, moveMarker, moveStarts, removeMarker, unlink } from './timing'

/** 타격 하나에 돌진의 끝, 히트스톱, 그 뒤의 파동, 소리가 묶인 씬. */
const hit: Scene = {
  id: 'hit', title: '타격', ms: 2000, markers: [{ id: 'hit', name: '타격', ms: 300, endOf: 'dash' }],
  items: [{ id: 'tol', text: '톨', center: [0, 0], size: 9 }, { id: 'line', line: [[0, 0], [9, 0]], color: '#ffffff', from: { marker: 'hit' }, to: { marker: 'hit', plus: 200 } }],
  effects: [
    { id: 'dash', effect: '이동', item: 'tol', at: { ms: 0 }, until: { marker: 'hit' }, by: [9, 0] },
    { id: 'stop', effect: '히트스톱', item: '', at: { marker: 'hit' }, ms: 260 },
    { id: 'shake', effect: '흔들림', item: '', at: { marker: 'hit', plus: 84 }, ms: 600, power: 3 },
    { id: 'wave', effect: '파동', item: '', at: { after: 'stop', plus: 120 }, ms: 1700, center: [0, 0], radius: 9, width: 1, power: 1 },
    { id: 'dust', effect: '딤', item: 'tol', at: { ms: 900 }, ms: 100, amount: 1 }
  ],
  sounds: [{ id: 's1', sound: '타격음', at: { marker: 'hit' }, volume: -3 }, { id: 's2', sound: '바람', at: { ms: 1500 }, volume: 0 }]
}
const starts = (scene: Scene): Record<string, number> => {
  const { effects, sounds } = resolveScene(scene)
  return Object.fromEntries([...effects, ...sounds ?? []].map((e) => [e.id, e.at.ms]))
}
const effect = (scene: Scene, id: string): Effect => scene.effects.find((e) => e.id === id)!

describe('마커', () => {
  test('옮기면 연결된 것만 따라오고 파일에서는 마커의 숫자 하나만 바뀐다', () => {
    const next = moveMarker(hit, 'hit', 400)
    expect(next).toEqual({ ...hit, markers: [{ ...hit.markers![0], ms: 400 }] })
    expect(starts(next)).toEqual({ dash: 0, stop: 400, shake: 484, wave: 780, dust: 900, s1: 400, s2: 1500 })
    expect(linkedTo(hit, 'hit')).toEqual({ effects: ['dash', 'stop', 'shake', 'wave'], sounds: ['s1'], items: ['line'] })
  })

  test('끝을 맞춘 이동이 한 프레임 남으면 거기서 멈춘다', () => {
    expect(moveMarker(hit, 'hit', 0).markers![0]!.ms).toBe(17)
    expect(moveMarker(hit, 'hit', 9999).markers![0]!.ms).toBe(2000)
  })

  test('연결된 것을 끌면 plus만 바뀌고, 씬 앞으로는 나가지 않는다', () => {
    expect(effect(moveStarts(hit, { effects: ['shake'], sounds: [] }, -84), 'shake').at).toEqual({ marker: 'hit' })
    expect(starts(moveStarts(hit, { effects: [], sounds: ['s1'] }, -999)).s1).toBe(0)
  })

  test('연결을 풀거나 마커를 지워도 시각은 그대로다', () => {
    const freed = unlink(hit, 'dash')
    expect(effect(freed, 'dash')).toMatchObject({ at: { ms: 0 }, ms: 300 })
    expect(effect(freed, 'dash')).not.toHaveProperty('until')
    const removed = removeMarker(hit, 'hit')
    expect(starts(removed)).toEqual(starts(hit))
    expect(removed.items[1]).toMatchObject({ from: 300, to: 500 })
    // 히트스톱에 연결된 것은 마커를 지워도 히트스톱을 따라간다.
    expect(effect(removed, 'wave').at).toEqual({ after: 'stop', plus: 120 })
    expect(effect(detach(hit, (ref) => 'after' in ref), 'wave').at).toEqual({ ms: 680 })
  })
})

test('길이를 줄이면 밖으로 나간 마커가 사라지고 연결은 ms로 남는다', () => {
  const next = setLength({ ...hit, effects: hit.effects.map((e) => (e.id === 'dust' ? { ...e, at: { marker: 'late', plus: -500 } } : e)), markers: [...hit.markers!, { id: 'late', name: '끝', ms: 1400 }] }, 1000)
  expect(next.markers!.map((m) => m.id)).toEqual(['hit'])
  expect(effect(next, 'dust')).toMatchObject({ at: { ms: 900 }, ms: 100 })
  expect(effect(next, 'wave')).toMatchObject({ at: { after: 'stop', plus: 120 }, ms: 320 })
  expect(next.sounds!.map((s) => s.id)).toEqual(['s1'])
})

test('합치면 연결된 시각이 한 번만 밀리고, 앞 씬의 파동은 씬 끝에서 잘린다', () => {
  const next = mergeScenes(hit, hit)
  const [first, second] = [next.effects.slice(0, 5), next.effects.slice(5)]
  expect(next.markers!.map((m) => m.ms)).toEqual([300, 2300])
  expect(new Set(next.markers!.map((m) => m.id)).size).toBe(2)
  const now = starts(next)
  expect(second.map((e) => now[e.id]! - 2000)).toEqual(first.map((e) => now[e.id]))
  expect(next.sounds!.map((s) => now[s.id])).toEqual([300, 1500, 2300, 3500])
  expect(effect(next, 'wave')).toMatchObject({ cut: 2000, ms: 1700 })
  expect(second.find((e) => e.effect === '파동')).not.toHaveProperty('cut')
  expect(next.markers![1]!.endOf).toBe(second[0]!.id)
  expect(resolveScene(next).items[3]).toMatchObject({ from: 2300, to: 2500 })
})

test('버전 비교는 마커를 옮긴 것을 한 줄로 묶고, 따라 움직인 구간까지 보인다', () => {
  const next = moveMarker(hit, 'hit', 400)
  const length = (sound: string): number => (sound === '바람' ? 400 : 1200)
  const list = changes(hit, next, length)
  expect(list.map((c) => c.text)).toEqual(['타격  0.30 → 0.40초 · 이펙트 4개, 소리 1개'])
  expect(changedRange(hit, next, list, length)).toEqual([0, 2000])
  const louder = { ...hit, sounds: [{ ...hit.sounds![0]!, volume: 1 }, hit.sounds![1]!] }
  const volume = changes(hit, louder, length)
  expect(volume.map((c) => c.text)).toEqual(['타격음 크기  −3 dB → +1 dB'])
  // 300ms에 시작한 1.2초짜리 소리가 끝날 때까지, 더 길면 씬 끝까지 들려준다.
  expect(changedRange(hit, louder, volume, length)).toEqual([0, 1800])
  expect(changedRange(hit, louder, changes(hit, louder, () => 5000), () => 5000)).toEqual([0, 2000])
})
