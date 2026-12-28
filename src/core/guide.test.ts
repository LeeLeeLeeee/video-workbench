import { expect, test } from 'vitest'
import type { Effect, Item, LineItem, Point, Scene } from '../shared/types'
import { freeOffset, hitItem, lineHandles } from './draw'

test('안내에서 물건은 빈 자리에 놓고 공간이 부족하면 겹치는 면적을 최소화한다', () => {
  const box = { id: '상자', x: 140, y: 90, w: 40, h: 40 }
  expect(freeOffset(box, [])).toEqual([0, 0])
  expect(freeOffset(box, [box])).toEqual([-40, 0])
  const wall = { id: '벽', x: 0, y: 0, w: 300, h: 180 }
  expect(freeOffset(box, [wall])).toEqual([140, 0])
})

const line = (id: string, ...line: Point[]): LineItem => ({ id, line, color: '#232b44' })
const scene = (items: Item[], ...effects: Effect[]): Scene => ({ id: 's', title: '탐지기', items, effects, ms: 4000 })
const box = (id: string) => ({ id, x: 0, y: 0, w: 320, h: 180 })

test('같은 사각형 안의 두 대각선 중 가까운 선, 동점이면 앞선, 이미 고른 선이 닿으면 그 선을 잡는다', () => {
  const s = scene([line('a', [74, 98], [194, 36]), line('b', [74, 36], [194, 98])])
  const boxes = [box('a'), box('b')]
  expect(hitItem(s, 2660, boxes, [115, 77], 'b')).toBe('a')
  expect(hitItem(s, 2660, boxes, [115, 57], '')).toBe('b')
  expect(hitItem(s, 2660, boxes, [115, 90], '')).toBe('')
  expect(hitItem(s, 2660, boxes, [134.5, 67.5], '')).toBe('b')
  expect(hitItem(s, 2660, boxes, [134.5, 67.5], 'a')).toBe('a')
  expect(hitItem(s, 2660, boxes, [135.5, 66.5], '')).toBe('a')
  expect(hitItem(s, 2660, boxes, [135.5, 66.5], 'b')).toBe('b')
})

test('여러 번 꺾인 선은 그린 데까지만 잡고, 고른 선은 그리기 전에도 위치를 바꿀 수 있다', () => {
  const s = scene([line('a', [10, 10], [30, 10], [30, 50], [70, 50])],
    { id: 'pen', effect: '라인 드로잉', item: 'a', at: { ms: 100 }, ms: 1000 })
  expect(hitItem(s, 50, [], [30, 30], '')).toBe('')
  expect(hitItem(s, 50, [], [30, 30], 'a')).toBe('a')
  expect(hitItem(s, 500, [box('a')], [30, 30], '')).toBe('a')
  expect(hitItem(s, 500, [box('a')], [30, 40], '')).toBe('')
  expect(hitItem(s, 500, [box('a')], [30, 40], 'a')).toBe('a')
  expect(hitItem(s, 1200, [box('a')], [50, 50], '')).toBe('a')
  expect(hitItem(s, 1200, [box('a')], [50, 30], '')).toBe('')
})

test('완전히 흐려진 선과 화면 밖의 선은 가장자리에서도 잡히지 않는다', () => {
  const s = scene([line('a', [10, 10], [30, 10]), line('b', [-5, 10], [-1, 10])],
    { id: 'dim', effect: '딤', item: 'a', at: { ms: 0 }, ms: 1000, amount: 1 })
  const boxes = [box('a'), box('b')]
  expect(hitItem(s, 500, boxes, [20, 10], '')).toBe('a')
  expect(hitItem(s, 1000, boxes, [20, 10], '')).toBe('')
  expect(hitItem(s, 500, boxes, [0, 10], '')).toBe('')
})

test('이동과 카메라를 적용한 뒤에도 선 가장자리에서 두 화면 칸까지만 잡는다', () => {
  for (const zoom of [0.5, 1, 2]) {
    const s = scene([line('a', [90, 80], [130, 80])],
      { id: 'move', effect: '이동', item: 'a', at: { ms: 0 }, ms: 1000, by: [0, 40] },
      { id: 'cam', effect: '카메라', item: '', at: { ms: 0 }, ms: 0, center: [110, 100], zoom })
    expect(hitItem(s, 500, [box('a')], [160, 88], '')).toBe('a')
    expect(hitItem(s, 500, [box('a')], [160, 87], '')).toBe('')
    expect(hitItem(s, 500, [box('a')], [160, 90 + zoom + 2], '')).toBe('a')
    expect(hitItem(s, 500, [box('a')], [160, 90 + zoom + 3], '')).toBe('')
    expect(hitItem(s, 0, [box('a')], [160, 90], '')).toBe('')
  }
})

test('선의 빈 곳은 원래대로 그림과 자막, 맨 뒤 배경을 고르고 코멘트는 배경을 건너뛴다', () => {
  const art = { id: '원', asset: '원', animation: '기준그림', speed: 1, scale: 1, flip: false, foot: [30, 30] as Point }
  const s = scene([{ ...art, id: '배경', depth: 1 }, art, { id: '글', text: '네모', center: [30, 30], size: 10 }, line('a', [0, 0], [70, 70])])
  const boxes = [box('배경'), box('원'), box('글'), box('a')]
  expect(hitItem(s, 0, boxes, [30, 10], 'a')).toBe('글')
  expect(hitItem(s, 0, boxes.slice(0, 2), [30, 10], '')).toBe('원')
  expect(hitItem(s, 0, boxes.slice(0, 1), [30, 10], '')).toBe('배경')
  expect(hitItem(s, 0, boxes.slice(0, 1), [30, 10], '', true)).toBe('')
})

test('꺾은선 손잡이는 이동과 카메라 확대를 적용한 칸의 중심에 놓인다', () => {
  const bolt = line('bolt', [130, 80], [140, 100], [170, 75])
  const s = scene([bolt],
    { id: 'move', effect: '이동', item: bolt.id, at: { ms: 0 }, ms: 200, by: [10, -5] },
    { id: 'cam', effect: '카메라', item: '', at: { ms: 0 }, ms: 0, zoom: 2, center: [170, 90] })
  expect(lineHandles(s, 300, bolt)).toEqual([[101, 61], [121, 101], [181, 51]])
})

test('한 획의 절반은 모서리 개수와 무관하게 전체 길이의 절반까지 그린다', () => {
  const s = scene([line('a', [10, 10], [20, 10], [20, 30], [90, 30])],
    { id: 'pen', effect: '라인 드로잉', item: 'a', at: { ms: 0 }, ms: 350 })
  expect(hitItem(s, 175, [box('a')], [40, 30], '')).toBe('a')
  expect(hitItem(s, 175, [box('a')], [45, 30], '')).toBe('')
})

test('그려지는 직선도 이동과 카메라를 적용한 양끝을 잡고, 선택 전에는 보이는 부분만 잡는다', () => {
  const path = line('path', [120, 70], [180, 90])
  const s = scene([path],
    { id: 'pen', effect: '라인 드로잉', item: path.id, at: { ms: 0 }, ms: 1000 },
    { id: 'move', effect: '이동', item: path.id, at: { ms: 0 }, ms: 1000, by: [20, 20] },
    { id: 'cam', effect: '카메라', item: '', at: { ms: 0 }, ms: 0, zoom: 0.5, center: [160, 90] })
  const ends = lineHandles(s, 500, path)
  expect(ends).toEqual([[145.25, 85.25], [175.25, 95.25]])
  expect(hitItem(s, 500, [box(path.id)], ends[1], '')).toBe('')
  expect(hitItem(s, 500, [box(path.id)], ends[1], path.id)).toBe(path.id)
})

test('축소한 짧은 직선은 손잡이 사이에 선 전체를 옮길 자리가 남는다', () => {
  for (const [x, y] of [[1, 0], [0, -2], [-3, 4], [0, 0]]) {
    const path = line('path', [160, 90], [160 + x, 90 + y])
    const s = scene([path], { id: 'cam', effect: '카메라', item: '', at: { ms: 0 }, ms: 0, zoom: 0.5 })
    const center: Point = [160.25 + x / 4, 90.25 + y / 4]
    const ends = lineHandles(s, 0, path)
    for (const [cx, cy] of ends) expect(Math.hypot(cx - center[0], cy - center[1])).toBeGreaterThan(4)
    expect(hitItem(s, 0, [], center, path.id)).toBe(path.id)
  }
})
