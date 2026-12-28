import { expect, test } from 'vitest'
import { sceneSchema } from '../shared/schema'
import { resolveScene } from '../shared/time'
import type { AssetItem, Scene, TextItem } from '../shared/types'
import { captionGap, captionLine, captions, moveCaption, splitCaption } from './captionTime'
import { mergeScenes, removeItem, setLength, trimForMerge } from './model'
import { express, splitFace } from './portrait'
import { moveMarker } from './timing'

const text: TextItem = { id: 'title', text: '시작', center: [160, 90], size: 10, color: '#ffe9b8' }
const link = { marker: 'bell' }
const scene: Scene = { id: 'a', title: '종', ms: 3000, markers: [{ id: 'bell', name: '종', ms: 1500 }], items: [text], effects: [] }
const cut = splitCaption(scene, text, 1000)!

test('같은 모양으로 잇고 맞닿은 양쪽을 마커에 붙인다', () => {
  expect(cut.scene.items[1]).toEqual({ ...text, id: cut.id, from: 1000 })
  expect(splitCaption(scene, text, 2990)).toBeUndefined()
  const next = moveCaption(cut.scene, cut.id, 'from', 1480, 25, [])
  expect(next.items[0].to).toEqual(link)
  expect(next.items[1].from).toEqual(link)
  expect(captions(moveMarker(next, 'bell', 1600)).map(i => [i.from, i.to])).toEqual([[0, 1600], [1600, 3000]])
})

test('빈 입력은 원문으로 잇고 옛 파일의 글도 그대로 둔다', () => {
  const old = { ...text, text: '다음 자막' }
  const before = { ...scene, items: [old] }
  for (const value of ['', '   ', old.text]) {
    const next = splitCaption(before, old, 1500, value)!
    expect(next.scene.items).toEqual([{ ...old, to: link }, { ...old, id: next.id, from: link }])
  }
  expect(before.items[0]).toEqual({ ...text, text: '다음 자막' })
  const padded = { ...text, text: '  시작  ' }
  expect(splitCaption({ ...scene, items: [padded] }, padded, 1500, padded.text)!.scene.items[1]).toMatchObject({ text: padded.text })
})

test('위아래 자막 중 고른 줄만 나누고 겹침 허용을 이어 간다', () => {
  const below: TextItem = { ...text, id: 'below', center: [160, 102], text: 'Start' }
  const before: Scene = { ...scene, items: [text, below], allowOverlap: [[text.id, below.id]] }
  const next = splitCaption(before, below, 1500, ' Finish ')!
  expect(next.scene.items).toEqual([text, { ...below, to: link }, { ...below, id: next.id, text: 'Finish', from: link }])
  expect(next.scene.allowOverlap).toEqual([[text.id, below.id], [text.id, next.id]])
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

test('줄인 끝에 맞닿은 시각과 뒤에 가려진 자막을 다시 늘려도 보존한다', () => {
  const first = { ...text, to: 1500 }
  const second = { ...text, id: 'b', from: 1500, to: 2500 }
  const trim = (from: number) => setLength({ ...scene, items: [first, { ...second, from }] }, 2000)
  for (const from of [1500, 2300]) {
    const moved = moveCaption(trim(from), text.id, 'to', 2050, 10, [])
    expect(setLength(moved, 3000).items).toEqual([{ ...first, to: 2000 }, { ...second, from: Math.max(2000, from) }])
  }
  const end = moveCaption(trim(1500), 'b', 'from', 2000, 0, [])
  expect(moveCaption(end, text.id, 'to', 1300, 0, []).items[1].from).toBe(1300)
})

test('이동 끝 마커는 자막과 함께 끌지 않는다', () => {
  const timed: Scene = { ...scene, markers: [{ ...scene.markers![0], endOf: 'walk' }], items: [{ ...text, to: link }],
    effects: [{ id: 'walk', item: 'tol', effect: '이동', by: [10, 10], at: { ms: 0 }, ms: 1500 }] }
  const moved = moveCaption(timed, text.id, 'to', 1100, 20, [])
  expect(moved.markers).toEqual(timed.markers)
  expect(moved.items[0].to).toBe(1100)
})

test('나눈 글자에도 원래 시각 그대로 이동, 딤과 겹침 허용을 적용한다', () => {
  const moving: Scene = { ...scene, effects: [
    { id: 'move', effect: '이동', item: text.id, at: { ms: 0 }, ms: 500, by: [40, 20] },
    { id: 'dim', effect: '딤', item: text.id, at: { ms: 0 }, ms: 3000, amount: .5 }
  ], allowOverlap: [['fox', text.id]] }
  const { scene: next, id } = splitCaption(moving, text, 1500)!
  expect(new Set(next.effects.map(e => e.id)).size).toBe(4)
  expect(next.effects.slice(2)).toMatchObject(moving.effects.map(({ id: _, ...e }) => ({ ...e, item: id })))
  expect(next.allowOverlap).toEqual([['fox', text.id], ['fox', id]])
})

const fox: AssetItem = { id: 'fox', asset: '여우', foot: [40, 80], animation: '기본', scale: 1, speed: 1, flip: false }
const line = { ...text, from: link, to: { marker: 'end' } }
const talk = express({ ...scene, markers: [...scene.markers!, { id: 'end', name: '끝', ms: 3000 }], items: [fox, line] }, fox, 1600, '웃음')

test('대사를 양끝까지 끌었다가 다시 당겨도 표정이 따른다', () => {
  let moved = talk
  for (const to of [2500, 3000, 2400]) moved = moveCaption(moved, line.id, 'to', to, 10, [fox.id])
  for (const from of [0, 900]) moved = moveCaption(moved, line.id, 'from', from, 10, [fox.id])
  expect(moved.items).toEqual(talk.items)
  expect(resolveScene(moved).effects[0]).toMatchObject({ at: { ms: 900 }, ms: 1500 })
})

test('어느 쪽 손잡이로 끌어도 맞닿은 자막과 표정이 함께 움직인다', () => {
  const joined = { ...talk, items: [{ ...text, id: 'first', to: 1500 }, ...talk.items] }
  const a = moveCaption(joined, 'first', 'to', 1200, 0, [fox.id])
  expect(a).toEqual(moveCaption(joined, line.id, 'from', 1200, 0, [fox.id]))
  expect(resolveScene(a).effects[0].at.ms).toBe(1200)
})

test('나눈 대사 중 표정 구간에 든 글자를 모두 옮긴다', () => {
  const { scene: divided, id } = splitCaption(talk, line, 2200)!
  const { next, rest } = splitFace({ ...divided, items: [...divided.items, { ...text, id: 'keep', from: 0, to: 1800 }] }, fox, 'next')
  expect(next.items.map(i => i.id)).toEqual([fox.id, text.id, id])
  expect(rest.items.map(i => i.id)).toEqual(['keep'])
})

const cat = { ...fox, id: 'cat', asset: '고양이' }
const start = { marker: 'start' }
const pair: Scene = {
  ...talk, items: [fox, cat, line, { ...text, id: 'numeric', from: 200, to: 1000 }],
  markers: [{ id: 'start', name: '시작', ms: 0 }, ...talk.markers!],
  effects: [
    { id: 'listen', effect: '동작', item: fox.id, at: start, until: line.to, animation: '웃음' },
    { id: 'say', effect: '동작', item: cat.id, at: link, until: line.to, animation: '웃음' }
  ]
}

test('듣는 사람의 표정과 겹쳐도 말하는 사람의 대사만 함께 옮긴다', () => {
  const first = splitCaption(pair, line, 2500)!
  const second = splitCaption(first.scene, first.scene.items[2] as TextItem, 2000)!
  for (const s of [pair, second.scene]) {
    expect(splitFace(s, fox, 'next').next.items).toEqual([fox])
    expect(splitFace(s, cat, 'next').rest.items.map(i => i.id)).toEqual([fox.id, 'numeric'])
  }
})

test('대화 씬을 합친 뒤에는 양쪽 손잡이가 서로 다른 두 표정 마커를 함께 옮긴다', () => {
  const one = (face: AssetItem): Scene => ({
    ...scene, ms: 2000, markers: [pair.markers![0], { id: 'end', name: '끝', ms: 2000 }],
    items: [face, { ...line, id: face.id + '-line', from: start, center: [face === fox ? 80 : 240, 80] }],
    effects: [{ id: 'pose', effect: '동작', item: face.id, at: start, until: line.to, animation: '웃음' }]
  })
  const joined = mergeScenes(one(fox), one(cat))
  const label = { ...text, id: 'label', to: 2000 }
  joined.items.push({ ...label, center: [240, 80] })
  const edited = moveCaption(joined, label.id, 'to', 1600, 0, [fox.id, cat.id])
  expect(edited.markers).toEqual(joined.markers)
  expect(edited.items.at(-1)?.to).toBe(1600)
  for (const [id, side] of [['fox-line', 'to'], ['cat-line', 'from']] as const) {
    const moved = moveCaption(joined, id, side, 1600, 0, [fox.id, cat.id])
    expect(moved.items).toEqual(joined.items)
    expect(resolveScene(moved).effects).toMatchObject([{ ms: 1600 }, { at: { ms: 1600 } }])
  }
})

test('끝을 쓰지 않은 제목을 당겨도 줄인 씬 뒤의 글자는 그대로 둔다', () => {
  const hidden = { ...text, id: 'hidden', from: 2000, to: 2800 }
  const short = setLength({ ...scene, items: [text, hidden] }, 2000)
  expect(moveCaption(short, text.id, 'to', 1500, 0, []).items[1]).toEqual(hidden)
  expect(moveCaption(short, hidden.id, 'from', 1500, 0, []).items[0]).toEqual(text)
})

const lower: TextItem = { ...text, id: 'brake', center: [160, 131] }
const lanes = splitCaption({ ...cut.scene, items: [...cut.scene.items, lower] }, lower, 1000)!

test('두 줄이 동시에 바뀌어도 어느 손잡이로 끌든 그 줄만 옮긴다', () => {
  const [a, b, c, d] = lanes.scene.items
  for (const items of [[a, b, c, d], [d, b, c, a]]) {
    const source = { ...scene, items }
    for (const [left, right] of [[a, b], [c, d]]) {
      const next = moveCaption(source, left.id, 'to', 680, 0, [])
      expect(next).toEqual(moveCaption(source, right.id, 'from', 680, 0, []))
      expect(next.items).toEqual(items.map(i => i === left ? { ...i, to: 680 } : i === right ? { ...i, from: 680 } : i))
    }
  }
})

test('같은 자리에 앞이나 뒤가 둘이면 고른 끝만 옮긴다', () => {
  const [a, b] = cut.scene.items
  for (const extra of [a, b]) {
    const source = { ...cut.scene, items: [a, b, { ...extra, id: 'also' }] }
    expect(moveCaption(source, a.id, 'to', 800, 0, []).items).toEqual([{ ...a, to: 800 }, b, source.items[2]])
    expect(moveCaption(source, b.id, 'from', 900, 0, []).items).toEqual([a, { ...b, from: 900 }, source.items[2]])
  }
})

test('이동이 끝난 자리에서 이어지는 다음 자막만 따라온다', () => {
  const moving: Scene = { ...lanes.scene, items: [cut.scene.items[0], lanes.scene.items[3], cut.scene.items[1]],
    effects: [{ id: 'down', effect: '이동', item: text.id, by: [0, 41], at: { ms: 0 }, ms: 500 }] }
  expect(moveCaption(moving, text.id, 'to', 800, 0, []).items.map(i => i.from)).toEqual([undefined, 800, 1000])
})

test('다른 줄이 같은 시각에 바뀌어도 끄는 쪽의 빈 시간과 겹침만 센다', () => {
  for (const to of [700, 1000, 1200]) {
    const rows = captions(lanes.scene)
    rows[0].to = to
    const line = captionLine(lanes.scene, rows, rows[0], to)
    expect(captionGap(line, rows[0], 'to')).toBe(1000 - to)
    expect(captionGap(line, rows[1], 'from')).toBe(1000 - to)
    expect(captionGap(line, rows[0], 'from')).toBe(0)
    expect(captionGap(line, rows[1], 'to')).toBe(0)
  }
})

test('같은 시각의 마커라도 다른 줄에 따로 붙인 마커는 남긴다', () => {
  const linked = { ...lanes.scene, markers: ['top', 'bottom'].map(id => ({ id, name: id, ms: 1000 })),
    items: lanes.scene.items.map((i, n) => ({ ...i, [n % 2 ? 'from' : 'to']: { marker: n < 2 ? 'top' : 'bottom' } })) }
  const next = moveCaption(linked, text.id, 'to', 750, 0, [])
  expect(next.markers?.map(m => m.ms)).toEqual([750, 1000])
  expect(next.items).toEqual(linked.items)
})

test('듣는 여우만 웃어도 평온한 고양이의 대사와 해설은 따라가지 않는다', () => {
  const said = { ...line, speaker: cat.id }
  const narration = { ...line, id: 'story', speaker: null }
  const both = { ...talk, items: [fox, cat, said, narration] }
  expect(splitFace(both, fox, 'next').next.items).toEqual([fox])
  expect(splitFace(both, cat, 'next').next.items).toEqual([cat, said])
  expect(sceneSchema.parse(both).items).toEqual(both.items)
  const legacy = { ...talk, items: [fox, cat, line] }
  expect(sceneSchema.parse(legacy).items[2]).not.toHaveProperty('speaker')
  expect(splitFace(legacy, fox, 'next').next.items).toEqual([fox, line])
})

test('나눈 자막과 복사한 씬은 화자를 유지하고 합칠 때 뒤쪽 인물의 새 ID를 쓴다', () => {
  const said = { ...text, speaker: cat.id }
  const first = { ...scene, items: [cat, said] }
  const split = splitCaption(first, said, 1200, '끝')!.scene
  expect(splitFace(split, cat, 'next').next.items).toEqual(split.items)
  const copy = structuredClone(split)
  const merged = mergeScenes(first, copy)
  const other = merged.items[2]
  expect(other.id).not.toBe(cat.id)
  expect(merged.items.slice(3)).toMatchObject([{ speaker: other.id }, { speaker: other.id }])
  expect(sceneSchema.safeParse(merged).success).toBe(true)
  expect(splitFace(merged, cat, 'next').next.items.map(i => i.id)).toEqual([cat.id, said.id])
  expect(copy.items[1]).toMatchObject({ speaker: cat.id })
})

test('화자를 지우거나 합칠 때 잘라 내면 글자는 해설로 남고 같은 ID를 다시 써도 연결되지 않는다', () => {
  const said = { ...line, speaker: cat.id }
  const both = { ...talk, items: [fox, cat, said] }
  const trimmed = trimForMerge({ ...both, items: [fox, { ...cat, from: 3200 }, said] })
  for (const edited of [removeItem(both, cat.id), trimmed]) {
    expect(edited.items).toEqual([fox, { ...said, speaker: null }])
    const reused = { ...edited, items: [...edited.items, cat] }
    expect(splitFace(reused, fox, 'next').next.items).toEqual([fox])
    expect(splitFace(reused, cat, 'next').next.items).toEqual([cat])
  }
  for (const speaker of ['missing', said.id]) {
    expect(sceneSchema.safeParse({ ...both, items: [fox, { ...said, speaker }] }).success).toBe(false)
  }
})

test('세 대사가 한 순간에 맞닿으면 화자를 기록해도 같은 줄의 두 대사만 함께 옮긴다', () => {
  const first = { ...text, speaker: fox.id, to: 1500 }
  const next = { ...text, id: 'next', speaker: fox.id, from: 1500 }
  const other: TextItem = { ...text, id: 'other', speaker: cat.id, center: [76, 78], from: 1500 }
  const talk = { ...scene, markers: [], items: [fox, cat, first, next, other] }
  for (const [id, side] of [['title', 'to'], ['next', 'from']] as const) {
    const moved = moveCaption(talk, id, side, 1800, 0, [])
    expect(moved.items.slice(2)).toEqual([{ ...first, to: 1800 }, { ...next, from: 1800 }, other])
  }
  expect(moveCaption(talk, 'other', 'from', 1800, 0, []).items.slice(2)).toEqual([first, next, { ...other, from: 1800 }])
})

test('평온한 두 화자의 씬을 합쳐도 위치가 다른 대사 경계를 함께 옮긴다', () => {
  const first = { ...scene, items: [fox, { ...text, speaker: fox.id }] }
  const reply: TextItem = { ...text, speaker: cat.id, center: [76, 78] }
  const joined = mergeScenes(first, { ...scene, items: [cat, reply] })
  const moved = moveCaption(joined, text.id, 'to', 2600, 0, [fox.id, cat.id])
  expect(moved.items[1].to).toBe(2600)
  expect(moved.items[3].from).toBe(2600)
})
