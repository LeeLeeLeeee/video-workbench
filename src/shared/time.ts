import type { At, Effect, MarkerRef, ResolvedEffect, ResolvedScene, Scene } from './types'

// Only cache the numeric output. A caller may edit the original markers between frames.
const numeric = new WeakSet<Scene>()

export function resolveScene(scene: Scene): ResolvedScene {
  if (numeric.has(scene)) return scene as ResolvedScene
  const markers = new Map(scene.markers?.map(m => [m.id, m.ms]))
  const effects = new Map(scene.effects.map(e => [e.id, e]))
  function marker(ref: MarkerRef, id: string) {
    const ms = markers.get(ref.marker)
    if (ms === undefined) throw new Error(id + '에 연결된 마커가 없습니다. ' + ref.marker)
    return ms + (ref.plus ?? 0)
  }
  function start(at: At, id: string, kind?: Effect['effect']): number {
    if ('ms' in at) return at.ms
    if ('marker' in at) return marker(at, id)
    const target = effects.get(at.after)
    if (kind === '히트스톱' || !target || (target.effect !== '히트스톱' &&
        (target.effect !== '슬로 모션' || kind === '슬로 모션'))) {
      throw new Error(id + '의 after 연결을 확인하세요. ' + at.after)
    }
    const e = resolveEffect(target)
    return e.at.ms + e.ms + (at.plus ?? 0)
  }
  function resolveEffect(e: Effect): ResolvedEffect {
    if ((e.ms === undefined) === (e.until === undefined)) throw new Error(e.id + '에 ms 또는 until 하나를 적으세요.')
    const { until, ...rest } = e
    const at = start(e.at, e.id, e.effect)
    const ms = until ? marker(until, e.id) - at : e.ms!
    if (until && ms < 1000 / 60) throw new Error(e.id + '의 길이가 한 프레임보다 짧습니다.')
    return { ...rest, at: { ms: at }, ms }
  }
  for (const m of scene.markers ?? []) {
    if (m.endOf && effects.get(m.endOf)?.effect !== '이동') throw new Error(m.id + '의 이동을 확인하세요. ' + m.endOf)
  }
  const result: ResolvedScene = {
    ...scene,
    effects: scene.effects.map(resolveEffect),
    items: scene.items.map(i => {
      const from = typeof i.from === 'object' ? marker(i.from, i.id) : i.from
      const to = typeof i.to === 'object' ? marker(i.to, i.id) : i.to
      if ((typeof i.from === 'object' || typeof i.to === 'object') && (to ?? scene.ms) - (from ?? 0) < 1000 / 60) {
        throw new Error(i.id + '의 표시 시간이 한 프레임보다 짧습니다.')
      }
      return { ...i, from, to }
    }),
    sounds: scene.sounds?.map(c => ({ ...c, at: { ms: start(c.at, c.id) } }))
  }
  numeric.add(result)
  return result
}
