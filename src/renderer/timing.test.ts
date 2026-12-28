import { describe, expect, test } from 'vitest'
import { viewAt } from '../core/motion'
import { sceneSchema } from '../shared/schema'
import { playbackScene, resolveScene } from '../shared/time'
import type { Effect, Scene } from '../shared/types'
import { changedRange, changes, hiddenCount, lineTiming, mergeNotice, mergeScenes, setAnimation, setLength, trimForMerge } from './model'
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
    expect(linkedTo(hit, 'hit')).toEqual({ endOf: 'dash', effects: ['dash', 'stop', 'shake', 'wave'], sounds: ['s1'], items: ['line'] })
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

test('줄여 저장한 뒤 다시 늘려도 동작, 마커 연결, 구간이 그대로다', () => {
  const before: Scene = { ...hit, markers: [...hit.markers!, { id: 'late', name: '끝', ms: 1400 }],
    items: [...hit.items, { id: 'a', asset: '톨', animation: '달리기', foot: [1, 2], flip: false, speed: 1, scale: 1, from: { marker: 'late' }, play: [1500, 2000] }],
    effects: hit.effects.map(e => e.id === 'dust' ? { ...e, at: { marker: 'late', plus: -500 } } : e) }
  const next = setLength(before, 1000)
  expect(hiddenCount(next)).toBe(4)
  const visible = playbackScene(next)
  expect(visible.items.map(i => i.id)).toEqual(['tol', 'line'])
  expect(visible.markers!.map(m => m.id)).toEqual(['hit'])
  expect(effect(visible, 'dust')).toMatchObject({ at: { ms: 900 }, ms: 100 })
  expect(effect(visible, 'wave').ms).toBe(1700)
  expect(visible.sounds!.map(s => s.id)).toEqual(['s1'])
  expect(setLength(JSON.parse(JSON.stringify(next)), before.ms)).toEqual(before)
  expect(() => mergeScenes(next, hit)).toThrow('늘린 뒤')
  const merged = mergeScenes(hit, next)
  expect(resolveScene(merged).items.at(-1)).toMatchObject({ from: 3400, play: [3500, 4000] })
  expect(hiddenCount(merged)).toBe(4)
  expect(merged.fullMs).toBe(4000)
  expect(setLength(merged, 4500).items.at(-1)).toMatchObject({ play: [3500, 4500] })
})

test('합치기 전에 없어지는 전환의 실제 길이와 뒤 씬에 붙인 이름을 알린다', () => {
  const next = { ...hit, title: '새 씬' }
  expect(mergeNotice(hit, next, '컷')).toBe('')
  expect(mergeNotice(hit, hit, '페이드')).toBe(' · 페이드 0.3초 없어짐')
  expect(mergeNotice(next, hit, '컷')).toBe(' · 뒤 씬 이름 없어짐')
  expect(mergeNotice({ ...next, ms: 125 }, hit, '디더 디졸브')).toBe(' · 디더 디졸브 0.125초, 뒤 씬 이름 없어짐')
})

test('합치면 앞 씬 이름을 쓰고 양쪽 소리의 여운과 카메라 구도를 유지한다', () => {
  const a: Scene = { ...hit, sounds: [{ ...hit.sounds![0], fadeOut: 150 }],
    effects: [...hit.effects, { id: 'cam', at: { ms: 0 }, ms: 500, effect: '카메라', item: '', zoom: 2 }] }
  const b: Scene = { ...a, title: '귀환', sounds: [{ ...hit.sounds![1], fadeOut: 250 }] }
  const joined = mergeScenes(a, b)
  expect(joined.title).toBe(a.title)
  expect(joined.sounds?.map(s => s.fadeOut)).toEqual([150, 250])
  for (const ms of [0, 250, 1800]) {
    expect(viewAt(joined, ms)).toEqual(viewAt(a, ms))
    expect(viewAt(joined, a.ms + ms)).toEqual(viewAt(b, ms))
  }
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

test('원래 끝을 지나 늘릴 때만 끝까지 움직이던 동작도 늘어난다', () => {
  const actor = { asset: '톨', animation: '달리기', foot: [1, 2] as [number, number], flip: false, speed: 1, scale: 1 }
  const s: Scene = { ...hit, items: [{ ...actor, id: 'run', play: [100, 2000] }, { ...actor, id: 'rest', play: [0, 900] }] }
  const cut = setLength(s, 1000)
  expect(setLength(cut, 1500).items).toEqual(s.items)
  for (const source of [s, cut]) {
    const next = setLength(source, 3000)
    expect(next.items[0]).toMatchObject({ play: [100, 3000] })
    expect(next.items[1]).toEqual(s.items[1])
  }
})

test('앞 씬의 마지막 10ms에 나오는 마커 연결도 합친 뒤 같은 때에 그린다', () => {
  const a: Scene = { ...hit, markers: [{ id: 'hit', name: '끝', ms: 1990 }], effects: [], sounds: [],
    items: [{ ...hit.items[1], from: { marker: 'hit' }, to: undefined }] }
  expect(resolveScene(mergeScenes(a, hit)).items[0]).toMatchObject({ from: 1990, to: 2000 })
})

test('마커를 밀어 가린 소리와 흔들림을 세고, 다시 당기면 복원한다', () => {
  const s: Scene = { ...hit, markers: [{ id: 'hit', name: '타격', ms: 300 }], items: [], effects: [effect(hit, 'shake')],
    sounds: [{ ...hit.sounds![0], at: { marker: 'hit', plus: 300 } }] }
  const moved = moveMarker(s, 'hit', 1950)
  expect(hiddenCount(moved)).toBe(2)
  expect(playbackScene(moved).sounds).toEqual([])
  expect(moveMarker(moved, 'hit', 300)).toEqual(s)
})

test('지우고 합치면 앞 씬의 가려진 마커와 소리가 빠지고 앞당겨 쓴 연결은 그대로다', () => {
  const first = setLength({ ...hit, markers: [...hit.markers!, { id: 'late', name: '끝', ms: 1000 }],
    sounds: [...hit.sounds!, { id: 's3', sound: '바람', at: { marker: 'late', plus: -900 }, volume: 0 }] }, 450)
  const merged = sceneSchema.parse(mergeScenes(trimForMerge(first), hit))
  expect(merged.markers?.map(m => m.ms)).toEqual([300, 750])
  const scene = resolveScene(merged)
  expect(scene.sounds?.map(s => s.at.ms)).toEqual([300, 100, 750, 1950])
  expect(scene.items[1]).toMatchObject({ from: 300, to: 450 })
  expect(effect(scene, 'stop').ms).toBe(150)
})

test('가려진 항목을 따라가는 카메라를 합쳐도 기준점만 남고 항목은 보이지 않는다', () => {
  const first: Scene = { ...hit, markers: [], sounds: [], items: [{ ...hit.items[0], from: 3000 }],
    effects: [{ id: 'cam', item: '', effect: '카메라', follow: 'tol', at: { ms: 0 }, ms: 500 }] }
  const merged = sceneSchema.parse(mergeScenes(trimForMerge(first), hit))
  expect(merged.items[0]).toMatchObject({ id: 'tol', from: 0, to: 0 })
  expect(merged.effects[0]).toMatchObject({ follow: 'tol' })
})

test('안쪽 동작 끝에 맞춰 줄여도 원래 끝과 구별하고 새 동작은 끝까지 이어진다', () => {
  const actor = { asset: '톨', animation: '걷기', foot: [1, 2] as [number, number], flip: false, speed: 1, scale: 1 }
  const source: Scene = { ...hit, effects: [], markers: [], sounds: [], ms: 4000, items: [
    { ...actor, id: 'walk', play: [1500, 3480] }, { ...actor, id: 'idle', animation: '기준그림' }
  ] }
  const cut = setLength(source, 3480)
  expect(setLength(cut, 4000)).toStrictEqual(source)
  const added = setAnimation(cut, 'idle', '뛰기')
  expect(added.items[1]).toMatchObject({ play: [0, 4000] })
  const longer = setLength(sceneSchema.parse(added), 5000)
  expect(longer.items[0]).toEqual(source.items[0])
  expect(longer.items[1]).toMatchObject({ play: [0, 5000] })
})

test('소리 방향은 마커 이동, 씬 복사와 합치기 뒤에도 남고 버전 비교에 표시된다', () => {
  const next = structuredClone(hit)
  next.sounds![0].pan = 'left'
  expect(changes(hit, next, () => 40).map(c => c.text)).toEqual(['타격음 방향  가운데 → 왼쪽'])
  const copy = moveMarker(structuredClone(next), 'hit', 410)
  const merged = playbackScene(mergeScenes(next, copy))
  expect(merged.sounds?.map(s => s.pan)).toEqual(['left', undefined, 'left', undefined])
})

describe('새 라인 드로잉', () => {
  const scene: Scene = { id: 's', title: '통전', ms: 4000, items: [], effects: [] }

  test('350ms가 들어가면 그대로, 늦으면 마지막 출력 프레임에서 끝낸다', () => {
    expect(lineTiming(scene, 3600)).toMatchObject({ start: 3600, duration: 350 })
    expect(lineTiming(scene, 3800)).toMatchObject({ start: 3800, duration: 183 })
    expect(lineTiming({ ...scene, ms: 4009 }, 3800)).toMatchObject({ start: 3800, duration: 200 })
  })

  test('마커 뒤에 겹치는 감속과 멈춤은 재생 시간만 센다', () => {
    const slow: Scene = { ...scene, markers: [{ id: 'on', name: '통전', ms: 3800 }], effects: [
      { id: 'slow', item: '', effect: '슬로 모션', at: { ms: 3700 }, ms: 200, rate: 0.5 },
      { id: 'stop', item: '', effect: '히트스톱', at: { marker: 'on', plus: 40 }, ms: 80 }
    ] }
    expect(lineTiming(slow, 3800)).toMatchObject({ start: 3800, duration: 83 })
  })

  test('한 프레임이 안 되거나 시간이 멈추면 고른 시각에 완성된 선을 놓는다', () => {
    expect(lineTiming(scene, 3966).duration).toBe(17)
    for (const start of [3967, 3983, 3990, 4000]) {
      expect(lineTiming(scene, start)).toMatchObject({ start, duration: 0, notice: expect.stringContaining('완성') })
    }
    expect(lineTiming({ ...scene, effects: [
      { id: 'stop', item: '', effect: '히트스톱', at: { ms: 3500 }, ms: 500 }
    ] }, 3600)).toMatchObject({ start: 3600, duration: 0 })
  })
})
