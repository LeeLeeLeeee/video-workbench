import type { At, Comment, Effect, Item, SoundClip, MarkerRef, ResolvedEffect, ResolvedScene, Scene } from './types'

export const transitionMs = (sceneMs: number): number => Math.min(sceneMs, 300)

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
      if ((typeof i.from === 'object' || typeof i.to === 'object') && to !== undefined && to - (from ?? 0) < 1000 / 60) {
        throw new Error(i.id + '의 표시 시간이 한 프레임보다 짧습니다.')
      }
      return { ...i, from, to }
    }),
    sounds: scene.sounds?.map(c => ({ ...c, at: { ms: start(c.at, c.id) } }))
  }
  numeric.add(result)
  return result
}

export function originalItem(item: Item): Item {
  if (!('beforeTrim' in item) || !item.beforeTrim) return item
  const { beforeTrim, from, to, ...rest } = item
  return { ...rest, ...beforeTrim }
}

// 가린 동안에도 원래 양끝의 마커가 유효해야 한다.
export function originalTiming(scene: Scene): Scene {
  return scene.items.some(i => 'beforeTrim' in i) ? { ...scene, items: scene.items.map(originalItem) } : scene
}

export const lastFrameMs = (ms: number) => (Math.round(ms * 60 / 1000) - 1) * 1000 / 60

export function appearanceStarts(scene: ResolvedScene) {
  const starts = new Map<string, number>()
  for (const e of scene.effects) {
    // styleAt은 리빌을 만날 때마다 보이는 양을 덮어쓴다. 시각순으로 정렬하지 않는다.
    if (e.effect === '리빌') starts.set(e.item, e.at.ms)
    if (e.effect === '라인 드로잉') starts.set(e.item, Math.min(starts.get(e.item) ?? Infinity, e.at.ms))
  }
  return starts
}

/** 재생 바와 AI 편집에 같은 규칙을 적용한다. 옛 파일에서 이미 씬 밖에 있던 소리는 계속 들린다. */
export function afterTimingEdit(before: Scene, next: Scene): Scene {
  const fullMs = before.fullMs ?? before.ms
  const scene = { ...next }
  if (next.ms < fullMs) scene.fullMs = fullMs
  else delete scene.fullMs
  // 줄인 끝이 안쪽 동작의 끝과 우연히 같아도 그 동작은 늘리지 않는다.
  if (next.ms > fullMs) scene.items = next.items.map((i): Item => {
    if (!('play' in i) || i.play?.[1] !== fullMs) return i
    return { ...i, play: [i.play[0], next.ms] }
  })
  // 등장 효과가 잘리면 완성된 선이나 그림이 처음부터 보인다. 원래 양끝은 마커 연결까지 보관한다.
  if (scene.ms < before.ms || scene.items.some(i => 'beforeTrim' in i)) {
    const starts = appearanceStarts(resolveScene(scene))
    const last = lastFrameMs(scene.ms)
    scene.items = scene.items.map((item): Item => {
      if ('text' in item || (scene.ms >= before.ms && !item.beforeTrim)) return item
      const start = starts.get(item.id)
      if (start === undefined) return originalItem(item)
      // 시작 프레임의 리빌 진행률은 0이다. 다음 프레임이 없으면 끝까지 가려 둔다.
      const pending = 'asset' in item && scene.fullMs && start > 0 && start >= last
      if (start < scene.ms && !pending) return originalItem(item)
      const { from, to, ...rest } = item
      return { ...rest, from: Math.max(start, scene.ms), beforeTrim: item.beforeTrim ?? { ...(from !== undefined && { from }), ...(to !== undefined && { to }) } }
    })
  }
  if (!next.sounds?.length) return scene
  const old = new Map(resolveScene(before).sounds?.map(s => [s.id, s]))
  const now = resolveScene(next).sounds!
  scene.sounds = next.sounds.map(({ hidden, ...s }, i): SoundClip => {
    const at = now[i].at.ms
    if (at < next.ms) return s
    const was = old.get(s.id)
    if (was && !was.hidden && was.at.ms >= before.ms && was.at.ms === at) return s
    return { ...s, hidden: true }
  })
  return scene
}

/** 연결은 전체 씬에서 먼저 계산한다. 끝 밖 마커를 앞당겨 시작하는 효과도 있다. */
const playable = new WeakSet<Scene>()
export function playbackScene(source: Scene): ResolvedScene {
  if (playable.has(source)) return source as ResolvedScene
  const scene = resolveScene(source)
  const effects = scene.effects.filter(e => e.at.ms < scene.ms)
  const followed = new Set(effects.map(e => 'follow' in e ? e.follow : undefined))
  // 리빌로 가린 그림 뒤에 그리던 입자와 스피드 라인의 순서도 보존한다.
  const result = {
    ...scene,
    items: scene.items.filter(i => (i.from ?? 0) < scene.ms || followed.has(i.id)
      || ('asset' in i && i.beforeTrim && effects.some(e => 'behind' in e && e.behind === i.id))),
    effects,
    markers: scene.markers?.filter(m => m.ms <= scene.ms),
    sounds: scene.sounds?.filter(s => !s.hidden || s.at.ms < scene.ms)
  }
  numeric.add(result)
  playable.add(result)
  return result
}

export function outsideScene(comment: Comment, scene: Scene) {
  return comment.from < 0 || comment.from >= comment.to || comment.to > scene.ms
}
