import type { Assets, Asset, AssetItem, Point, Scene, Effect, MarkerRef } from '../shared/types'
import { BASE_POSE, nextId, removeItem, withBackground } from './model'
import { resolveScene } from '../shared/time'
import { detach, FRAME } from './timing'

export const positions = ['왼쪽', '가운데', '오른쪽'] as const

export function placeFace(asset: Asset, side: typeof positions[number]) {
  const { bottom, facing } = asset.portrait!
  const { width, foot: [x, y] } = asset.motions[BASE_POSE]
  const flip = (side === '왼쪽' && facing === 'left') || (side === '오른쪽' && facing === 'right')
  const left = Math.round((320 - width) * positions.indexOf(side) / 2)
  const foot: Point = [left + (flip ? width - x : x), 180 - bottom + y]
  return { foot, flip, scale: 1 }
}

export function resizeAsset(item: AssetItem, asset: Asset, scale: number): AssetItem {
  if (!asset?.portrait) return { ...item, scale }
  const margin = asset.motions[BASE_POSE].foot[1] - asset.portrait.bottom
  const [x, y] = item.foot
  return { ...item, scale, foot: [x, y + margin * (scale - item.scale)] }
}

export function dialogue(scene: Scene, ms: number, notice?: (message: string) => void) {
  const markers = [...scene.markers ?? []].sort((a, b) => a.ms - b.ms)
  const at = Math.min(Math.round(ms), scene.ms)
  function create(time: number, name: string) {
    const marker = { id: nextId(markers.map(m => m.id), 'talk'), name, ms: time }
    markers.push(marker)
    return marker
  }
  const start = markers.findLast(m => m.ms <= at) ?? create(Math.max(0, at), '대사')
  const end = markers.find(m => m.ms > at && m.ms <= scene.ms) ?? create(scene.ms, '끝')
  if (end.ms - start.ms < FRAME) {
    notice?.(`이 구간에 ${end.ms - start.ms}ms 남았습니다. 씬을 늘리거나 마커 사이를 벌리세요.`)
    return
  }
  return { markers, from: { marker: start.id }, to: { marker: end.id } }
}

export function express(scene: Scene, item: AssetItem, ms: number, animation: string, notice?: (message: string) => void): Scene {
  const range = dialogue(scene, ms, notice)
  if (!range) return scene
  const { markers, from, to } = range
  const now = resolveScene(scene)
  const start = markers.find(m => m.id === from.marker)!.ms
  const end = markers.find(m => m.id === to.marker)!.ms
  const effects: Effect[] = []
  const ids = scene.effects.map(e => e.id)
  scene.effects.forEach((e, i) => {
    const { at, ms } = now.effects[i]
    const stop = at.ms + ms
    if (e.item !== item.id || e.effect !== '동작' || stop <= start || at.ms >= end) {
      effects.push(e)
      return
    }
    const left = start - at.ms >= FRAME
    const { ms: _ms, until, ...base } = e
    if (left) effects.push({ ...base, until: from })
    if (stop - end < FRAME) return
    const id = left ? nextId(ids, 'face') : e.id
    ids.push(id)
    effects.push({ ...base, id, at: to, ...(until ? { until } : { ms: stop - end }) })
  })
  if (animation !== BASE_POSE) effects.push({
    id: nextId(ids, 'face'), effect: '동작', item: item.id, at: from, until: to, animation
  })
  return { ...scene, markers, effects }
}

export function caption(side: number): { center: Point; wrap?: number } {
  if (!side) return { center: [160, 30] }
  return { center: [side > 0 ? 76 : 244, 78], wrap: 88 }
}

export function splitFace(scene: Scene, face: AssetItem, id: string, ms = 0, assets: Assets = {}) {
  const now = resolveScene(scene)
  const key = (t: number | MarkerRef) => typeof t === 'number' ? t : JSON.stringify([t.marker, t.plus ?? 0])
  const lines = scene.items.flatMap((item, i) => {
    if (!('text' in item) || item.from === undefined || item.to === undefined) return []
    return [{ id: item.id, start: now.items[i].from!, end: now.items[i].to!, from: key(item.from), to: key(item.to) }]
  }).sort((a, b) => a.start - b.start)
  const owners = new Map<string, { rank: number; face?: string }>()
  scene.effects.forEach((e, i) => {
    if (e.effect !== '동작' || !('marker' in e.at) || !e.until) return
    const { at, ms } = now.effects[i]
    const inside = lines.filter(l => l.start >= at.ms && l.end <= at.ms + ms)
    // 나눈 대사는 양쪽 표정 마커에서 안쪽으로 이어 간다. 가운데 조각은 양끝이 숫자일 수 있다.
    const from = key(e.at), to = key(e.until)
    const starts = new Set([from]), ends = new Set([to])
    for (const l of inside) if (starts.has(l.from)) starts.add(l.to)
    for (const l of inside.reverse()) {
      if (ends.has(l.to)) ends.add(l.from)
      const exact = l.from === from && l.to === to
      const connected = starts.has(l.from) && ends.has(l.to)
      const rank = exact ? 3 : connected ? 2 : l.from === from || l.to === to ? 1 : 0
      const owner = owners.get(l.id)
      if (!rank || (owner && owner.rank > rank)) continue
      const ambiguous = owner?.rank === rank && owner.face !== e.item
      owners.set(l.id, { rank, face: ambiguous ? undefined : e.item })
    }
  })
  const items = scene.items.filter(item => {
    if (!('text' in item)) return item.id === face.id
    // 해설은 옮기지 않는다. 화자를 기록하지 않은 옛 자막만 표정 마커로 판단한다.
    return (item.speaker === undefined ? owners.get(item.id)?.face : item.speaker) === face.id
  })
  const moved = new Set(items.map(i => i.id))
  const effects = detach(scene, ref => 'after' in ref).effects.filter(e => moved.has(e.item))
  const markers = scene.markers?.map(({ endOf, ...m }) => endOf && effects.some(e => e.id === endOf) ? { ...m, endOf } : m)
  const next: Scene = { id, title: face.asset, ms: scene.ms, background: scene.background, items, markers, effects }
  return { next: withBackground(scene, ms, next, assets), rest: items.reduce((s, i) => removeItem(s, i.id), scene) }
}
