import { expect, test } from 'vitest'
import { resolveScene } from '../shared/time'
import type { Scene, TextItem } from '../shared/types'
import { captions, moveCaption, splitCaption } from './captionTime'
import { setLength } from './model'
import { moveMarker } from './timing'

const text: TextItem = { id: 'title', text: '시작', center: [160, 90], size: 10, color: '#ffe9b8' }
const link = { marker: 'bell' }
const scene: Scene = { id: 'a', title: '종', ms: 3000, markers: [{ id: 'bell', name: '종', ms: 1500 }], items: [text], effects: [] }
const cut = splitCaption(scene, text, 1000)!

test('같은 모양으로 잇고 맞닿은 양쪽을 마커에 붙인다', () => {
  expect(cut.scene.items[1]).toEqual({ ...text, id: cut.id, text: '다음 자막', from: 1000 })
  expect(splitCaption(scene, text, 2990)).toBeUndefined()
  const next = moveCaption(cut.scene, cut.id, 'from', 1480, 25, [])
  expect(next.items[0].to).toEqual(link)
  expect(next.items[1].from).toEqual(link)
  expect(captions(moveMarker(next, 'bell', 1600)).map(i => [i.from, i.to])).toEqual([[0, 1600], [1600, 3000]])
})

test('표정만 함께 옮기고 일반 동작, 소리가 붙은 마커는 둔다', () => {
  const talk = splitCaption(scene, text, 1500)!.scene
  const face: Scene = { ...talk, effects: [{ id: 'pose', effect: '동작', item: 'fox', animation: '웃음', at: { ms: 0 }, until: link }] }
  const shifted = moveCaption(face, text.id, 'to', 1100, 25, ['fox'])
  expect(resolveScene(shifted).effects[0].ms).toBe(1100)
  expect(shifted.items).toEqual(talk.items)
  const sound = { id: 's', sound: '종', volume: 0, at: link }
  for (const from of [face, { ...talk, sounds: [sound] }]) {
    const next = moveCaption(from, text.id, 'to', 1100, 25, [])
    expect(next.markers).toEqual(talk.markers)
    expect(next.items[0].to).toBe(1100)
    expect(next.items[1].from).toBe(1100)
  }
})

test('끝을 가려도 시간을 보존하고 씬 양끝까지 끌면 시각을 지운다', () => {
  const three = splitCaption(cut.scene, cut.scene.items[1] as TextItem, 2300)!.scene
  expect(setLength(setLength(three, 2000), 3000).items).toEqual(three.items)
  const trimmed = { ...scene, items: [{ ...text, from: 100, to: 2500 }] }
  const first = moveCaption(trimmed, text.id, 'from', -1, 25, [])
  expect(moveCaption(first, text.id, 'to', 3010, 25, []).items).toEqual([text])
})
