import { describe, expect, it } from 'vitest'
import { frameAt, pose, type DrawAssets } from '../core/draw'
import { sceneSchema } from '../shared/schema'
import type { AssetItem, Motion, ResolvedScene, Scene, TextItem } from '../shared/types'
import { splitCaption } from './captionTime'
import { mergeScenes, setAnimation, setStartCut } from './model'
import { splitFace } from './portrait'

const swim: Motion = { src: '', width: 32, height: 24, foot: [16, 24], durations: [80, 40, 160, 120], loop: true }
const fish = { id: 'fin', asset: '귤빛핀', animation: '헤엄', foot: swim.foot, flip: false, speed: 2, from: 50 }
const scene: Scene = { id: 'reef', ms: 1500, title: '물결', items: [{ ...fish, scale: 1 }], effects: [] }

describe('반복 동작의 시작 컷', () => {
  it('고른 인물에만 번호를 적고 1컷을 고르면 옛 형식으로 돌아간다', () => {
    const pair = { ...scene, items: [...scene.items, { ...scene.items[0], id: 'tail' }] }
    expect(sceneSchema.parse(pair)).toStrictEqual(pair)
    const next = sceneSchema.parse(setStartCut(pair, 'fin', 3))
    expect(next.items).toStrictEqual([{ ...pair.items[0], startCut: 3 }, pair.items[1]])
    expect(setStartCut(next, 'fin', 1)).toStrictEqual(pair)
    expect(setAnimation(next, 'fin', '서핑').items[0]).not.toHaveProperty('startCut')
    expect(sceneSchema.safeParse(setStartCut(pair, 'fin', 1.5)).success).toBe(false)
  })

  it('컷마다 길이가 달라도 선택한 컷부터 온전히 한 바퀴 돈다', () => {
    const at = (ms: number) => frameAt(swim, ms, 0, 3)
    expect([0, 159, 160, 279, 280, 359, 360, 399, 400].map(at)).toEqual([2, 2, 3, 3, 0, 0, 1, 1, 2])
    const changed = { ...swim, durations: [270, 10, 45, 75] }
    expect([0, 44, 45, 400].map(ms => frameAt(changed, ms, 0, 3))).toEqual([2, 2, 3, 2])
  })

  it('선택한 컷이 사라지거나 반복이 풀리면 첫 컷부터 재생한다', () => {
    const short = { ...swim, durations: [80, 40] }
    expect([0, 80, 120].map(ms => frameAt(short, ms, 0, 3))).toEqual([0, 1, 0])
    expect(frameAt({ ...swim, loop: false }, 0, 0, 3)).toBe(0)
  })

  it('재생 구간 안에서만 배속과 슬로 모션을 따르고 같은 이름의 별도 동작은 처음부터 튼다', () => {
    const item = { ...fish, scale: 1, play: [200, 900] as [number, number], startCut: 3 }
    const source: ResolvedScene = { id: 'a', title: '수조', ms: 1200, items: [item], effects: [
      { id: 'slow', item: '', effect: '슬로 모션', at: { ms: 200 }, ms: 200, rate: .5 },
      { id: 'once', item: 'fin', effect: '동작', animation: '헤엄', at: { ms: 600 }, ms: 100 }
    ] }
    const base = { ...swim, durations: [100], loop: false }
    // pose는 그림을 그리지 않고 컷을 찾기만 하므로 캔버스 대신 번호로 구별한다.
    const assets = { assets: { 귤빛핀: { motions: { 헤엄: swim, 기준그림: base } } },
      cuts: new Map([[swim, [1, 2, 3, 4]], [base, [0]]]) } as unknown as DrawAssets
    const at = (ms: number) => pose(source, item, ms, assets)?.cut
    expect([199, 200, 359, 360, 440, 500, 600, 700, 900].map(at)).toEqual([0, 3, 3, 4, 1, 3, 1, 3, 0])
  })

  it('자막 나누기, 새 씬으로, 복사와 합치기를 거쳐도 번호와 재생 구간이 남는다', () => {
    const face: AssetItem = { ...fish, scale: 1, play: [100, 900], startCut: 4 }
    const line: TextItem = { id: 'line', text: '물결', size: 12, center: [160, 20], speaker: face.id }
    const split = splitCaption({ ...scene, items: [face, line] }, line, 700)!.scene
    const { next } = splitFace(split, face, 'new')
    expect(next.items).toHaveLength(3)
    const merged = mergeScenes(next, structuredClone(next))
    expect(merged.items[0]).toMatchObject({ startCut: 4, play: [100, 900] })
    expect(merged.items[3]).toMatchObject({ startCut: 4, play: [1600, 2400] })
  })
})
