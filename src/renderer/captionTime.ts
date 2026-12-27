import { resolveScene } from '../shared/time'
import type { Scene, TextItem } from '../shared/types'
import { isText, itemKeys, nextId } from './model'
import { FRAME, linkedTo, moveMarker } from './timing'

export type Side = 'from' | 'to'

export function captions(scene: Scene) {
  return resolveScene(scene).items.flatMap(i => 'text' in i
    ? [{ id: i.id, text: i.text, from: i.from ?? 0, to: i.to ?? scene.ms }] : [])
}

export function splitCaption(scene: Scene, text: TextItem, time: number) {
  const ms = Math.round(time)
  const { from, to } = captions(scene).find(i => i.id === text.id)!
  if (ms - from < FRAME || Math.min(scene.ms, to) - ms < FRAME) return
  const marker = scene.markers?.find(m => m.ms === ms)
  const cut = marker ? { marker: marker.id } : ms
  const id = nextId(itemKeys(scene), 'text')
  const items = [...scene.items]
  items.splice(items.findIndex(i => i.id === text.id), 1, { ...text, to: cut }, { ...text, id, text: '다음 자막', from: cut })
  return { id, scene: { ...scene, items } }
}

/** 표정 이외의 동작이나 소리가 있으면 마커를 두고 자막만 옮긴다. */
function canMove(scene: Scene, marker: string, portraits: string[]) {
  const links = linkedTo(scene, marker)
  return !links.sounds.length &&
    scene.effects.every(e => !links.effects.includes(e.id) || (e.effect === '동작' && portraits.includes(e.item))) &&
    scene.items.every(i => !links.items.includes(i.id) || isText(i) || portraits.includes(i.id))
}

export function moveCaption(scene: Scene, id: string, side: Side, wanted: number, snap: number, portraits: string[]): Scene {
  const rows = captions(scene)
  const selected = rows.find(i => i.id === id)!
  const other = side === 'from' ? 'to' : 'from'
  const start = selected[side]
  const joined = rows.filter(i => i.id !== id && i[other] === start && start > 0 && start < scene.ms)
  const low = Math.max(0, ...(side === 'to' ? [selected] : joined).map(i => i.from + FRAME))
  const high = Math.min(scene.ms, ...(side === 'from' ? [selected] : joined).map(i => i.to - FRAME))
  if (low > high) return scene
  const ms = Math.min(high, Math.max(low, Math.round(wanted)))
  const edge = (side === 'from' && ms === 0) || (side === 'to' && ms === scene.ms)
  const link = scene.items.find(i => i.id === id)![side]
  let next = scene
  let value: TextItem['from'] = ms
  if (typeof link === 'object' && canMove(scene, link.marker, portraits)) {
    const offset = link.plus ?? 0
    next = moveMarker(scene, link.marker, ms - offset)
    value = link
  } else {
    const nearest = scene.markers?.filter(m => m.ms >= low && m.ms <= high && Math.abs(wanted - m.ms) <= snap)
      .sort((a, b) => Math.abs(wanted - a.ms) - Math.abs(wanted - b.ms))[0]
    if (nearest) value = { marker: nearest.id }
  }
  const items = next.items.map(i => {
    const key = i.id === id ? side : joined.some(j => j.id === i.id) ? other : undefined
    if (!key || !isText(i)) return i
    const edited = { ...i }
    if (edge) delete edited[key]
    else edited[key] = value
    return edited
  })
  return { ...next, items }
}
