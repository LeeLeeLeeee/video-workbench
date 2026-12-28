import { shift } from '../core/motion'
import { resolveScene } from '../shared/time'
import type { Scene, TextItem } from '../shared/types'
import { isText, itemKeys, nextId } from './model'
import { FRAME, linkedTo, moveMarkers } from './timing'

export type Side = 'from' | 'to'

export function captions(scene: Scene) {
  return resolveScene(scene).items.flatMap(i => 'text' in i
    ? [{ id: i.id, text: i.text, center: i.center, from: i.from ?? 0, to: i.to ?? scene.ms }] : [])
}

type Row = ReturnType<typeof captions>[number]

/** 나눈 글자는 이동도 물려받는다. 경계 시각에 화면에 놓일 자리로 비교한다. */
export function captionLine(scene: Scene, rows: Row[], row: Row, ms: number) {
  const now = resolveScene(scene)
  const [dx, dy] = shift(now, row.id, ms)
  const x = row.center[0] + dx, y = row.center[1] + dy
  return rows.filter(i => {
    const [tx, ty] = shift(now, i.id, ms)
    return i.center[0] + tx === x && i.center[1] + ty === y
  })
}

/** 같은 자리에서 끄는 쪽이 비면 양수, 다른 자막과 겹치면 음수다. */
export function captionGap(line: Row[], row: Row, side: Side) {
  let gap = Infinity
  for (const i of line) {
    if (i.id === row.id || (side === 'from' ? i.to > row.to : i.from < row.from)) continue
    const distance = Math.max(row.from, i.from) - Math.min(row.to, i.to)
    gap = Math.min(gap, distance)
  }
  return Number.isFinite(gap) ? gap : 0
}

export function canSplitCaption(scene: Scene, text: TextItem, time: number) {
  const ms = Math.round(time)
  const { from, to } = captions(scene).find(i => i.id === text.id)!
  return ms - from >= FRAME && Math.min(scene.ms, to) - ms >= FRAME
}

export function splitCaption(scene: Scene, text: TextItem, time: number, value = text.text) {
  if (!canSplitCaption(scene, text, time)) return
  const ms = Math.round(time)
  const marker = scene.markers?.find(m => m.ms === ms)
  const cut = marker ? { marker: marker.id } : ms
  const id = nextId(itemKeys(scene), 'text')
  const nextText = value === text.text ? value : value.trim() || text.text
  const items = [...scene.items]
  items.splice(items.findIndex(i => i.id === text.id), 1, { ...text, to: cut }, { ...text, id, text: nextText, from: cut })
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

function boundaryRows(scene: Scene, rows: Row[], selected: Row, start: number, portraits: string[]) {
  if (start <= 0 || start > scene.ms) return []
  const original = new Map(scene.items.map(i => [i.id, i]))
  const at = rows.filter(i => (i.from === start && original.get(i.id)!.from !== undefined) ||
    (i.to === start && original.get(i.id)!.to !== undefined))
  // 합친 대화는 두 화자의 자리가 달라도 먼저 짝짓는다. 다른 글자를 끌 때도 이 짝을 빼 둔다.
  const speakers = at.filter(i => {
    const item = original.get(i.id)!
    if (isText(item) && item.speaker !== undefined) return item.speaker !== null
    const key = i.to === start ? 'to' : 'from'
    const ref = item[key]
    if (typeof ref !== 'object') return false
    return scene.effects.some(e => e.effect === '동작' && portraits.includes(e.item) &&
      (key === 'to' ? e.until?.marker === ref.marker : 'marker' in e.at && e.at.marker === ref.marker))
  })
  if (!speakers.some(i => i.to === start) || !speakers.some(i => i.from === start)) {
    return captionLine(scene, at, selected, start)
  }
  // 셋 이상이 맞닿으면 화자를 기록한 자막은 같은 줄에서만 짝을 찾는다.
  const chosen = original.get(selected.id)!
  if (speakers.length > 2 && isText(chosen) && chosen.speaker !== undefined) return captionLine(scene, at, selected, start)
  if (speakers.includes(selected)) return speakers
  return captionLine(scene, at.filter(i => !speakers.includes(i)), selected, start)
}

export function moveCaption(scene: Scene, id: string, side: Side, wanted: number, snap: number, portraits: string[]): Scene {
  const rows = captions(scene)
  const selected = rows.find(i => i.id === id)!
  const other = side === 'from' ? 'to' : 'from'
  const start = selected[side]
  const candidates = boundaryRows(scene, rows, selected, start, portraits)
  const opposite = candidates.filter(i => i[other] === start)
  // 양쪽 모두 하나로 정해져야 어느 손잡이를 잡아도 같은 짝이 된다.
  const joined = candidates.length === 2 && candidates.includes(selected) && opposite.length === 1 ? opposite : []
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
