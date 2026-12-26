import { expect, test } from 'vitest'
import type { Effect, Scene } from '../shared/types'
import { elapsed, shift, viewAt } from './motion'

const scene = (...effects: Effect[]): Scene => ({
  id: 's', title: '시험', ms: 2000, effects,
  items: [{ id: 'tol', asset: '톨', animation: '기준그림', speed: 1, flip: false, scale: 1, foot: [50, 150] }]
})
const stop: Effect = { id: 'stop', effect: '히트스톱', item: '', at: { ms: 200 }, ms: 100 }

test('히트스톱은 움직이던 것만 늦추고 나중에 시작하는 것은 제때 시작한다', () => {
  const s = scene(stop,
    { id: 'a', effect: '이동', item: 'tol', at: { ms: 0 }, ms: 400, by: [40, 0] },
    { id: 'b', effect: '이동', item: 'tol', at: { ms: 1000 }, ms: 100, by: [0, 10] })
  expect([200, 250, 300, 400, 500].map(ms => shift(s, 'tol', ms)[0])).toEqual([20, 20, 20, 30, 40])
  expect([1000, 1050, 1100].map(ms => shift(s, 'tol', ms)[1])).toEqual([0, 5, 10])
})

test('겹친 슬로 모션과 히트스톱은 더 느린 쪽을 따른다', () => {
  const s = scene(stop, { id: 'slow', effect: '슬로 모션', item: '', at: { ms: 100 }, ms: 400, rate: 0.5 })
  expect(elapsed(s, 0, 600)).toBe(100 + 50 + 0 + 100 + 100)
})

test('카메라는 배율이 어떻든 칸을 정수 픽셀로 키우고, 항목을 따라간다', () => {
  const s = scene(
    { id: 'zoom', effect: '카메라', item: '', at: { ms: 0 }, ms: 1000, center: [100, 90], zoom: 2 },
    { id: 'follow', effect: '카메라', item: '', at: { ms: 1000 }, ms: 0, follow: 'tol', center: [0, -60] },
    { id: 'run', effect: '이동', item: 'tol', at: { ms: 1000 }, ms: 500, by: [500, 0] })
  for (let ms = 0; ms < 1000; ms += 50) expect(Number.isInteger(viewAt(s, ms).k)).toBe(true)
  expect(viewAt(s, 1250)).toMatchObject({ x: 300, y: 90, k: 12 })
  expect(viewAt(s, 0)).toEqual({ x: 160, y: 90, k: 6, w: 320, h: 180 })
})
