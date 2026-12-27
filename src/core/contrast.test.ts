import { expect, test } from 'vitest'
import { sceneSchema } from '../shared/schema'
import { backing, INK, lowContrast } from './contrast'

const dark = [18, 20, 32, 255]
const white = [255, 255, 255, 255]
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
