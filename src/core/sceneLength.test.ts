import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { setLength } from '../renderer/model'
import { sceneSchema } from '../shared/schema'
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
