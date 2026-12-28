import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { mergeScenes, setLength, trimForMerge } from '../renderer/model'
import { sceneSchema } from '../shared/schema'
import { playbackScene } from '../shared/time'
import type { Scene } from '../shared/types'
import { moveMarker, removeMarker } from '../renderer/timing'
import { checkTiming } from './motion'
import { readJson, saveJson } from './files'

test.each(['톨의-세-갈래-길', '종이-울리기-전에'])('%s의 모든 씬을 줄이고 늘릴 때마다 저장하고 다시 연다', async name => {
  const scenes = join(__dirname, '../../samples', name, 'scenes')
  const dir = await mkdtemp(join(tmpdir(), 'scene-length-'))
  try {
    for (const file of await readdir(scenes)) {
      const original = sceneSchema.parse((await readJson(join(scenes, file))).data)
      const end = original.ms
      async function change(steps: number[]) {
        let scene = original
        const path = join(dir, steps.length + file)
        let longest = end
        let hash: string | null = null
        for (const ms of steps) {
          await saveJson(path, setLength(scene, ms), hash)
          const saved = await readJson(path)
          hash = saved.hash
          scene = sceneSchema.parse(saved.data)
          longest = Math.max(longest, ms)
          expect(scene.fullMs).toBe(ms < longest ? longest : undefined)
        }
        return scene
      }
      expect(await change([end - 1000, end - 1400, end - 300, end])).toStrictEqual(original)
      const restored = await change([end - 1000, end + 1000, end])
      const items = restored.items.map(i => 'play' in i && i.play ? { ...i, play: [i.play[0], Math.min(i.play[1], end)] } : i)
      expect({ ...restored, items }).toStrictEqual({ ...original, fullMs: end + 1000 })
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

const race: Scene = { id: 's', title: '결승', ms: 4000,
  markers: [{ id: 'go', name: '출발', ms: 100 }, { id: 'mark', name: '기록', ms: 3850 }],
  items: [{ id: 'tick', line: [[0, 0], [4, 3]], color: '#ffffff', from: { marker: 'go' }, to: { marker: 'mark', plus: 10 } }],
  effects: [{ id: 'draw', effect: '라인 드로잉', at: { marker: 'mark' }, item: 'tick', ms: 100 }] }

test('줄인 선은 저장과 복사 뒤에도 가려지고 길이를 늘리거나 마커를 옮기면 원래 표시 구간으로 돌아온다', () => {
  const cut = sceneSchema.parse(JSON.parse(JSON.stringify(setLength(race, 3000))))
  expect(playbackScene(cut).items).toEqual([])
  expect(checkTiming(cut)).toEqual([])
  expect(playbackScene(setLength(cut, 3850)).items).toEqual([])
  expect(setLength(structuredClone(cut), 3851).items).toEqual(race.items)
  expect(setLength(cut, 4000)).toEqual(race)
  expect(moveMarker(cut, 'mark', 2900).items).toEqual(race.items)
  expect(setLength(removeMarker(cut, 'go'), 4000).items[0]!.from).toBe(100)
  expect(trimForMerge(cut).items).toEqual([])
  const a = { ...race, items: [], effects: [] }
  expect(setLength(mergeScenes(a, cut), 8000).items).toEqual(mergeScenes(a, race).items)
})

test('옛 영상은 검수만 하고 앞에 다른 그리기 효과가 남으면 선을 숨기지 않는다', () => {
  const old = { ...race, ms: 3000, fullMs: 4000 }
  expect(playbackScene(old).items).toHaveLength(1)
  expect(checkTiming(old)[0]?.message).toContain('잘린 뒤에 시작하는 선')
  const twice: Scene = { ...race, effects: [...race.effects, { ...race.effects[0]!, id: 'first', at: { ms: 500 } }] }
  expect(setLength(twice, 3000).items).toEqual(race.items)
  expect(checkTiming(setLength(twice, 3000))).toEqual([])
})
