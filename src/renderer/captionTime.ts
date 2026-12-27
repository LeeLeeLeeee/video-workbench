import { resolveScene } from '../shared/time'
import type { Scene, TextItem } from '../shared/types'
import { isText, itemKeys, nextId } from './model'
import { FRAME, linkedTo, moveMarkers } from './timing'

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
  const effects = [...scene.effects]
  for (const e of scene.effects) {
    if (e.item !== text.id || (e.effect !== '이동' && e.effect !== '딤')) continue
    effects.push({ ...e, item: id, id: nextId(effects.map(f => f.id), 'effect') })
  }
  const next = { ...scene, items, effects }
  if (scene.allowOverlap) {
    const copies = scene.allowOverlap.filter(pair => pair.includes(text.id))
      .map(([a, b]): [string, string] => [a === text.id ? id : a, b === text.id ? id : b])
    next.allowOverlap = [...scene.allowOverlap, ...copies]
  }
  return { id, scene: next }
}

/** 표정 이외의 동작이나 소리가 있으면 마커를 두고 자막만 옮긴다. */
function canMove(scene: Scene, marker: string, portraits: string[]) {
  const { effects, sounds, items, endOf, ...other } = linkedTo(scene, marker)
  if (endOf || sounds.length || Object.keys(other).length) return false
  return scene.effects.every(e => !effects.includes(e.id) || (e.effect === '동작' && portraits.includes(e.item))) &&
    scene.items.every(i => !items.includes(i.id) || isText(i) || portraits.includes(i.id))
}

export function moveCaption(scene: Scene, id: string, side: Side, wanted: number, snap: number, portraits: string[]): Scene {
  const rows = captions(scene)
  const selected = rows.find(i => i.id === id)!
  const other = side === 'from' ? 'to' : 'from'
  const start = selected[side]
  const original = new Map(scene.items.map(i => [i.id, i]))
  const joined = original.get(id)![side] === undefined || start <= 0 || start > scene.ms ? [] :
    rows.filter(i => i.id !== id && i[other] === start && original.get(i.id)![other] !== undefined)
  const low = Math.max(0, ...(side === 'to' ? [selected] : joined).map(i => i.from + FRAME))
  const high = Math.min(scene.ms, ...(side === 'from' ? [selected] : joined).map(i => i.to - FRAME))
  if (low > high) return scene
  const ms = Math.min(high, Math.max(low, Math.round(wanted)))
  const edge = !scene.fullMs && !joined.length && (side === 'from' ? ms === 0 : ms === scene.ms)
  const boundary = (key: string) => key === id ? side : joined.some(j => j.id === key) ? other : undefined
  // 씬을 합친 경계에는 같은 시각을 가리키는 마커가 여럿일 수 있다.
  const links = scene.items.flatMap(i => {
    const key = boundary(i.id)
    const ref = key && i[key]
    return typeof ref === 'object' && canMove(scene, ref.marker, portraits) ? [ref] : []
  })
  const markers = new Set(links.map(ref => ref.marker))
  const link = links[0]
  let next = scene
  let value: TextItem['from'] = ms
  if (link) {
    next = moveMarkers(scene, markers, ms - start)
    value = link
  } else {
    const nearest = scene.markers?.filter(m => m.ms >= low && m.ms <= high && Math.abs(wanted - m.ms) <= snap)
      .sort((a, b) => Math.abs(wanted - a.ms) - Math.abs(wanted - b.ms))[0]
    if (nearest) value = { marker: nearest.id }
  }
  const items = next.items.map(i => {
    const key = boundary(i.id)
    if (!key || !isText(i)) return i
    const ref = i[key]
    if (typeof ref === 'object' && markers.has(ref.marker)) return i
    const edited = { ...i }
    if (edge && !link) delete edited[key]
    else edited[key] = value
    return edited
  })
  return { ...next, items }
}
