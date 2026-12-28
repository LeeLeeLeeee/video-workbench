// 마커와 연결된 시각을 고치는 함수. 화면과 파일을 모른다.
import { afterTimingEdit, originalItem, originalTiming, resolveScene } from '../shared/time'
import type { At, Effect, Item, Marker, MarkerRef, Scene, SoundClip } from '../shared/types'

/** 60fps 한 프레임보다 짧지 않은 가장 작은 정수. */
export const FRAME = 17

type Ref = At | MarkerRef
export interface Linked { endOf?: string; effects: string[]; sounds: string[]; items: string[] }

export function shiftAt(at: At, by: number): At {
  if ('ms' in at) return { ms: at.ms + by }
  const plus = (at.plus ?? 0) + by
  if ('marker' in at) return { marker: at.marker, ...(plus !== 0 && { plus }) }
  return { after: at.after, ...(plus !== 0 && { plus }) }
}

/** 마커를 옮기면 시작이나 끝이 따라 움직이는 것. 히트스톱을 거쳐 이어진 것도 센다. */
export function linkedTo(scene: Scene, marker: string): Linked {
  const effects = new Map(scene.effects.map((e) => [e.id, e]))
  const start = (at: At): boolean => {
    if ('ms' in at) return false
    if ('marker' in at) return at.marker === marker
    const target = effects.get(at.after)
    return target !== undefined && moves(target)
  }
  const moves = (e: Effect): boolean => start(e.at) || e.until?.marker === marker
  const edge = (t: Item['from']): boolean => typeof t === 'object' && t.marker === marker
  return {
    endOf: scene.markers?.find(m => m.id === marker)?.endOf,
    effects: scene.effects.filter(moves).map((e) => e.id),
    sounds: (scene.sounds ?? []).filter((s) => start(s.at)).map((s) => s.id),
    items: scene.items.map(originalItem).filter((i) => edge(i.from) || edge(i.to)).map((i) => i.id)
  }
}

/** 끝을 맞춘 것이 한 프레임보다 짧아지거나, 시작이 씬 앞으로 나가면 안 된다. */
function fits(scene: Scene): boolean {
  try {
    const { effects, sounds } = resolveScene(originalTiming(scene))
    return [...effects, ...sounds ?? []].every((e) => e.at.ms >= 0)
  } catch {
    return false
  }
}

/** from에서 to 쪽으로 갈 수 있는 데까지 간 씬. */
function reach(from: number, to: number, make: (value: number) => Scene): Scene {
  const wanted = make(to)
  if (fits(wanted)) return wanted
  let good = from
  let bad = to
  while (Math.abs(bad - good) > 1) {
    const middle = Math.trunc((good + bad) / 2)
    if (fits(make(middle))) good = middle
    else bad = middle
  }
  return make(good)
}

export function moveMarker(scene: Scene, id: string, ms: number): Scene {
  const marker = scene.markers?.find((m) => m.id === id)
  return marker ? moveMarkers(scene, new Set([id]), ms - marker.ms) : scene
}

export function moveMarkers(scene: Scene, ids: Set<string>, by: number): Scene {
  const times = scene.markers!.filter(m => ids.has(m.id)).map(m => m.ms)
  const delta = Math.max(-Math.min(...times), Math.min(Math.round(by), scene.ms - Math.max(...times)))
  const next = reach(0, delta, value => ({
    ...scene, markers: scene.markers!.map(m => ids.has(m.id) ? { ...m, ms: m.ms + value } : m)
  }))
  return afterTimingEdit(scene, next)
}

/** 시작 시각을 옮긴다. 연결은 남고 plus만 바뀐다. */
export function moveStarts(scene: Scene, ids: Pick<Linked, 'effects' | 'sounds'>, by: number): Scene {
  const next = reach(0, Math.round(by), (value) => ({
    ...scene,
    effects: scene.effects.map((e): Effect => (ids.effects.includes(e.id) ? { ...e, at: shiftAt(e.at, value) } : e)),
    ...(scene.sounds && { sounds: scene.sounds.map((s) => (ids.sounds.includes(s.id) ? { ...s, at: shiftAt(s.at, value) } : s)) })
  }))
  return afterTimingEdit(scene, next)
}

/** `lost`인 연결을 푼다. 지금 시각이 ms로 남아 화면과 소리는 그대로다. */
export function detach(scene: Scene, lost: (ref: Ref, id: string) => boolean): Scene {
  const now = resolveScene(originalTiming(scene))
  const gone = (ref: Ref | number | undefined, id: string): boolean => typeof ref === 'object' && !('ms' in ref) && lost(ref, id)
  const effects = scene.effects.map((e, i): Effect => {
    const at = gone(e.at, e.id) ? { ms: Math.max(0, now.effects[i]!.at.ms) } : e.at
    if (!gone(e.until, e.id)) return at === e.at ? e : { ...e, at }
    const { until: _until, ...rest } = e
    return { ...rest, at, ms: now.effects[i]!.ms } as Effect
  })
  const items = scene.items.map((item, i): Item => {
    const { from, to } = now.items[i]!
    const original = originalItem(item)
    const start = gone(original.from, item.id), end = gone(original.to, item.id)
    if (!start && !end) return item
    const edges = { ...(start && { from }), ...(end && { to }) }
    if ('beforeTrim' in item && item.beforeTrim) return { ...item, beforeTrim: { ...item.beforeTrim, ...edges } }
    return { ...item, ...edges }
  })
  const sounds = scene.sounds?.map((s, i): SoundClip => (gone(s.at, s.id) ? { ...s, at: { ms: Math.max(0, now.sounds![i]!.at.ms) } } : s))
  return { ...scene, effects, items, ...(sounds && { sounds }) }
}

export const unlink = (scene: Scene, id: string): Scene => detach(scene, (_ref, owner) => owner === id)
export const unlinkMarker = (scene: Scene, id: string): Scene => detach(scene, (ref) => 'marker' in ref && ref.marker === id)

export function removeMarker(scene: Scene, id: string): Scene {
  return { ...unlinkMarker(scene, id), markers: scene.markers?.filter((m) => m.id !== id) }
}

/** 지워진 이동을 가리키는 endOf를 뺀다. */
export function keepEnds(scene: Scene): Scene {
  if (!scene.markers?.some((m) => m.endOf)) return scene
  const markers = scene.markers.map((m): Marker => {
    if (!m.endOf || scene.effects.some((e) => e.id === m.endOf)) return m
    const { endOf: _endOf, ...rest } = m
    return rest
  })
  return { ...scene, markers }
}
