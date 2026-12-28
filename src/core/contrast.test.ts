import { expect, test } from 'vitest'
import { sceneSchema } from '../shared/schema'
import { backing, hiddenPair, INK, lineInk, lowContrast } from './contrast'

const dark = [18, 20, 32, 255]
const white = [255, 255, 255, 255]
test('새 선은 시작점에서 대비가 큰 팔레트 색을 쓴다', () => {
  expect(lineInk(new Uint8ClampedArray(dark))).toBe('#ffffff')
  expect(lineInk(new Uint8ClampedArray(white))).toBe(INK)
})

const background = new Uint8ClampedArray([...dark, ...white, ...dark, ...dark])
test('어두운 곳의 먹색만 묻히고 테두리와 받침에 맞춰 바뀐다', () => {
  expect(lowContrast({})!(background)).toBe(.75)
  expect(lowContrast({ color: '#ffe9b8' })!(background)).toBe(.25)
  expect(backing(INK)).toBe('#ffffff')
  expect(backing('#ffe9b8')).toBe('#10131f')
  expect(lowContrast({ edge: { kind: '테두리', color: backing(INK) } })).toBeUndefined()
  expect(lowContrast({ edge: { kind: '받침', color: backing(INK) } })!(background)).toBe(0)
})

test('AI와 편집기가 읽는 씬에는 선택한 글자 뒤만 적는다', () => {
  const scene = { id: 's', title: '씬', ms: 1000, effects: [] }
  const item = { id: 'c', text: '제목', size: 9, center: [160, 90] }
  const before = { ...scene, items: [item] }
  expect(sceneSchema.parse(before)).toEqual(before)
  for (const kind of ['받침', '테두리']) {
    const next = { ...scene, items: [{ ...item, edge: { kind, color: '#ffffff' } }] }
    expect(sceneSchema.parse(next)).toEqual(next)
  }
  expect(sceneSchema.safeParse({ ...scene, items: [{ ...item, edge: { kind: '받침' } }] }).success).toBe(false)
})

test('한 줄에서 두 글자가 묻히면 전체의 21%여도 알리고 75% 경계에서는 통과한다', () => {
  const pixels = new Uint8ClampedArray(Array.from({ length: 100 }, (_, i) => i >= 9 && i < 30 ? white : dark).flat())
  const columns = new Uint32Array(100)
  expect(lowContrast({ color: '#ffffff' })!(pixels, columns)).toBe(.21)
  expect(hiddenPair(columns, 1, 20)).toBe(true)
  expect(hiddenPair(columns, 1, 28)).toBe(false)
  expect(hiddenPair(columns.slice(0, 19), 1, 20)).toBe(false)
  expect(hiddenPair(columns.slice(19), 1, 20)).toBe(false)
})

test('딤을 글자와 테두리에 적용하고 완전히 사라진 글자는 검사하지 않는다', () => {
  const text = { color: '#ffffff' }
  expect(lowContrast(text, .85)!(new Uint8ClampedArray(dark))).toBe(1)
  expect(lowContrast(text, 1)).toBeUndefined()
  expect(lowContrast({ ...text, edge: { kind: '테두리', color: '#10131f' } }, .5)!(new Uint8ClampedArray(white))).toBe(1)
})
