import { fitsPortrait } from './assets'
import { expect, test } from 'vitest'
import { frameAt, wrapText } from './draw'
import { resolveScene } from '../shared/time'
import type { Asset, AssetItem, Scene } from '../shared/types'
import { caption, dialogue, express, placeFace, resizeAsset, splitFace } from '../renderer/portrait'
import { moveMarker } from '../renderer/timing'

const asset: Asset = { id: 'fox', kind: 'character', revision: '', name: '여우',
  portrait: { bottom: 188, face: [8,83,127,67], facing: 'left' },
  motions: { 기준그림: { src: '', width: 192, height: 192, foot: [96,192], loop: false, durations: [300] } } }
const face: AssetItem = { id: 'fox', asset: '여우', animation: '기준그림', speed: 1, ...placeFace(asset, '가운데') }

test('클로즈업은 아래를 맞추고 안쪽을 본다', () => {
  expect(placeFace(asset, '왼쪽')).toMatchObject({ foot: [96,184], flip: true })
  expect(face).toMatchObject({ foot: [160,184], flip: false })
  expect(placeFace(asset, '오른쪽')).toMatchObject({ foot: [224,184], flip: false })
})

test('클로즈업 크기를 바꿔도 보이는 그림의 아래와 직접 옮긴 거리가 유지된다', () => {
  const twice = resizeAsset(face, asset, 2)
  expect(twice.foot).toEqual([160, 188])
  const moved = resizeAsset({ ...twice, foot: [145, 181] }, asset, 3)
  expect(moved.foot).toEqual([145, 185])
  expect(resizeAsset(twice, asset, 1)).toEqual(face)
  expect(resizeAsset(face, { ...asset, portrait: undefined }, 2).foot).toEqual(face.foot)
})

test('두 마커가 글과 표정을 함께 옮긴다', () => {
  const s: Scene = { id: 'a', title: 'a', items: [face], ms: 5700, effects: [] }
  const { markers, from, to } = dialogue(s, 2800)!
  const talk = express({ ...s, markers, items: [face, { id: 'line', text: '왜?', center: [76,78], size: 13, from, to }] }, face, 4100, '화남')
  const moved = resolveScene(moveMarker(talk, from.marker, 3300))
  expect(moved.items[1]).toMatchObject({ from: 3300, to: 5700 })
  expect(moved.effects[0]).toMatchObject({ at: { ms: 3300 }, ms: 2400 })
  expect(express(talk, face, 4100, '기준그림').effects).toHaveLength(0)
})

test('남은 시간만큼 정점에서 머물고, 짧은 대사는 원래 속도로 움직인다', () => {
  const anger = { ...asset.motions.기준그림, durations: [1170,530,300], hold: 1 }
  expect([1169,1170,2599,2600].map(t => frameAt(anger,t,2900))).toEqual([0,1,1,2])
  expect(frameAt(anger,999,1000)).toBe(0)
  expect(wrapText('가나다라마바사아', s => s.length * 13, 88)).toEqual(['가나다라마바','사아'])
})

const scene: Scene = { id: 'a', title: 'a', items: [face], ms: 3000, effects: [],
  markers: [0,1000,2000,3000].map(ms => ({ id: String(ms), ms, name: String(ms) })) }

test('마커를 나중에 끼워도 바꾼 구간만 평온해진다', () => {
  const angry = express({ ...scene, markers: scene.markers!.filter(m => m.ms % 3000 === 0) }, face, 0, '화남')
  const split = express({ ...angry, markers: scene.markers }, face, 1100, '기준그림')
  expect(resolveScene(split).effects.map(e => [e.at.ms, e.ms])).toEqual([[0,1000],[2000,1000]])
  expect(resolveScene(express(split, face, 2200, '기준그림')).effects).toHaveLength(1)
})

test('옆에 넣은 대사만 폭을 지정한다', () => {
  expect([caption(-64).wrap, caption(0).wrap, caption(64).wrap]).toEqual([88, undefined, 88])
})

test('표정과 연결된 글과 리빌을 옮기고 히트스톱 연결을 끊는다', () => {
  const s = express(scene, face, 0, '화남')
  s.items.push({ id: 't', text: '왜?', center: [76,78], size: 13, from: { marker: '0' }, to: { marker: '1000' } })
  s.effects.push({ id: 'h', item: '', effect: '히트스톱', at: { ms: 50 }, ms: 100 },
    { id: 'r', item: face.id, effect: '리빌', at: { after: 'h' }, ms: 350 })
  const { next, rest } = splitFace(s, face, 'b')
  expect(next.items).toEqual(s.items)
  expect(resolveScene(next).effects[1].at.ms).toBe(150)
  expect(rest.effects.map(e => e.id)).toEqual(['h'])
})

test('얼굴 마지막 행이 bottom과 같아도 된다', () => {
  expect(fitsPortrait({ ...asset.portrait!, face: [0,40,150,152], bottom: 191 }, asset.motions)).toBe(true)
})

test('씬 끝의 짧은 판정 구간에서 대사와 표정을 앞 마커에 넣지 않는다', () => {
  const notices: string[] = []
  const notice = (s: string) => notices.push(s)
  const s: Scene = { id: 's', title: '판정', ms: 4000, items: [face], effects: [],
    markers: [{ id: 'go', name: '출발', ms: 2990 }, { id: 'end', name: '판정', ms: 3990 }] }
  expect(dialogue(s, 3989)?.from.marker).toBe('go')
  expect(dialogue(s, 3990, notice)).toBeUndefined()
  expect(express(s, face, 3999, '화남', notice)).toBe(s)
  expect(notices).toEqual([expect.stringContaining('10ms'), expect.stringContaining('10ms')])
  expect(dialogue({ ...s, ms: 4007 }, 4000)?.from.marker).toBe('end')
  expect(dialogue({ ...s, markers: [] }, 3990)).toBeUndefined()
})
