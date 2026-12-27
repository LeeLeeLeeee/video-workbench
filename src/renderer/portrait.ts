import type { Assets, Asset, AssetItem, Point, Scene, Effect } from '../shared/types'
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

export function dialogue(scene: Scene, ms: number) {
  const markers = [...scene.markers ?? []].sort((a, b) => a.ms - b.ms)
  const at = Math.min(Math.round(ms), scene.ms - FRAME)
  function create(time: number, name: string) {
    const marker = { id: nextId(markers.map(m => m.id), 'talk'), name, ms: time }
    markers.push(marker)
    return marker
  }
  const start = markers.findLast(m => m.ms <= at) ?? create(Math.max(0, at), '대사')
  const end = markers.find(m => m.ms > at && m.ms <= scene.ms) ?? create(scene.ms, '끝')
  if (end.ms - start.ms < FRAME) return
  return { markers, from: { marker: start.id }, to: { marker: end.id } }
}

export function express(scene: Scene, item: AssetItem, ms: number, animation: string): Scene {
  const range = dialogue(scene, ms)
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
  const items = scene.items.filter((item, index) => {
    if (!('text' in item)) return item.id === face.id
    const { from, to } = now.items[index]
    if (from === undefined || to === undefined) return false
    const owners = scene.effects.filter((e, i) => {
      if (e.effect !== '동작' || !('marker' in e.at) || !e.until) return false
      const { at, ms } = now.effects[i]
      return from >= at.ms && to <= at.ms + ms
    })
    return owners.length > 0 && owners.every(e => e.item === face.id)
  })
  const moved = new Set(items.map(i => i.id))
  const effects = detach(scene, ref => 'after' in ref).effects.filter(e => moved.has(e.item))
  const markers = scene.markers?.map(({ endOf, ...m }) => endOf && effects.some(e => e.id === endOf) ? { ...m, endOf } : m)
  const next: Scene = { id, title: face.asset, ms: scene.ms, background: scene.background, items, markers, effects }
  return { next: withBackground(scene, ms, next, assets), rest: items.reduce((s, i) => removeItem(s, i.id), scene) }
}
