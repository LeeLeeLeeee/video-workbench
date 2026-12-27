import { expect, test } from 'vitest'
import { sceneSchema } from '../shared/schema'
import { playbackScene, resolveScene } from '../shared/time'
import type { Effect, Scene } from '../shared/types'
import { checkTiming, screen, viewAt } from './motion'

const hit = { marker: 'hit' }
function example(ms = 300, stop = 260): Scene {
  const effects = Array.from({ length: 25 }, (_, i): Effect => {
    const n = i + 1, id = 'e' + n
    if (n === 4) return { id, effect: '이동', item: 't', by: [1, 0], at: { ms: 0 }, until: hit }
    if (n === 9) return { id, effect: '히트스톱', item: '', at: hit, ms: stop }
    const after = { after: 'e9', plus: n === 13 ? 120 : 0 }
    if (n === 10) return { id, effect: '슬로 모션', item: '', at: after, ms: 500, rate: .5 }
    const at = [3, 12, 13, 18].includes(n) ? after : n === 1 || n >= 23 ? { ms: 0 } : { marker: 'hit', plus: 84 }
    return { id, effect: '흔들림', item: '', at, ms: 500, power: 1 }
  })
  return sceneSchema.parse({
    id: 's', title: '시험', ms: 2000, effects, markers: [{ id: 'hit', name: '타격', ms }],
    items: [{ id: 't', text: '톨', center: [0, 0], size: 16, to: hit }],
    sounds: [{ id: 's1', sound: '종', volume: -6, at: { after: 'e10', plus: -20 } }]
  })
}

test('히트스톱 끝을 미는 것과 마커를 미는 것의 범위가 다르다', () => {
  const before = resolveScene(example())
  const longer = resolveScene(example(300, 320))
  const later = resolveScene(example(400))
  expect(longer.effects.filter((e, i) => e.at.ms - before.effects[i].at.ms === 60).map(e => e.id))
    .toEqual(['e3', 'e10', 'e12', 'e13', 'e18'])
  expect(later.effects.filter((e, i) => e.at.ms === before.effects[i].at.ms && e.ms === before.effects[i].ms).map(e => e.id))
    .toEqual(['e1', 'e23', 'e24', 'e25'])
  expect(later.items[0].to).toBe(400)
  expect(later.sounds?.[0].at.ms).toBe(1140)
})

test('없는 마커, 잘못된 after, 이중 길이, 한 프레임 미만의 연결을 거절한다', () => {
  const scene = example()
  const stop = scene.effects[8]
  for (const edit of [{ at: { marker: 'gone' } }, { at: { after: 'e10' } }, { until: hit }]) {
    expect(() => sceneSchema.parse({ ...scene, effects: [...scene.effects.slice(0, 8), { ...stop, ...edit }] })).toThrow('e9')
  }
  expect(() => example(16)).toThrow('e4')
})

test('이동 끝은 실제로 느려진 시간과 비교하고, 중첩을 알리되 가려진 시작은 무시한다', () => {
  const s = example()
  s.markers!.push({ id: 'end', name: '도착', ms: 300, endOf: 'e4' })
  s.effects.push({ id: 'pause', effect: '히트스톱', item: '', at: { ms: 100 }, ms: 250 },
    { id: 'outside', effect: '흔들림', item: '', at: { marker: 'hit', plus: 1700 }, ms: 10, power: 1 })
  const errors = checkTiming(s).map(e => e.message)
  expect(errors.filter(m => m.includes('이동 끝 960ms'))).toHaveLength(2)
  expect(errors.some(m => m.includes('겹칩니다'))).toBe(true)
  expect(errors.some(m => m.includes('씬 밖'))).toBe(false)
})

test('cut 직전까지 원래 길이를 유지하고 경계부터 사라진다', () => {
  const s = example()
  s.effects.push({ id: 'a', effect: '색 분리', item: '', at: hit, ms: 600, amount: 2, cut: 500 })
  const scene = resolveScene(sceneSchema.parse(s))
  expect(screen(scene, '색 분리', 499)[0].ms).toBe(600)
  expect(screen(scene, '색 분리', 500)).toEqual([])
})

test('가려진 주인공의 자리를 따라가는 카메라는 줄이기 전과 같다', () => {
  const source: Scene = { id: 'cam', title: '시험', ms: 4000, items: [
    { id: 'hero', text: '주인공', center: [260, 90], size: 10, from: 3000 }
  ], effects: [{ id: 'camera', item: '', effect: '카메라', follow: 'hero', at: { ms: 1000 }, ms: 1000 }] }
  const cut = playbackScene({ ...source, ms: 2500 })
  expect(viewAt(cut, 2000)).toEqual(viewAt(source, 2000))
  expect(viewAt(cut, 2000).x).toBe(260)
})
