// 씬 값을 계산하는 함수. 화면과 파일을 모른다.
import type { AssetItem, Effect, Item, ItemEffect, LineItem, Point, Scene, TextItem, Video } from '../shared/types'

export const BASE_POSE = '기준그림'
export const isAsset = (item: Item): item is AssetItem => 'asset' in item
export const isText = (item: Item): item is TextItem => 'text' in item
export const isLine = (item: Item): item is LineItem => 'line' in item

export const seconds = (ms: number): string => (ms / 1000).toFixed(2)

export function nextId(used: Iterable<string>, prefix: string): string {
  const ids = new Set(used)
  let n = 1
  while (ids.has(`${prefix}-${n}`)) n++
  return `${prefix}-${n}`
}

export function itemName(scene: Scene, id: string): string {
  const item = scene.items.find((i) => i.id === id)
  if (!item) return '씬 전체'
  if (isAsset(item)) return item.asset
  return isText(item) ? item.text : '라인'
}

export const withItem = (scene: Scene, id: string, change: (item: Item) => Item): Scene =>
  ({ ...scene, items: scene.items.map((item) => (item.id === id ? change(item) : item)) })

const shift = ([x, y]: Point, dx: number, dy: number): Point => [x + dx, y + dy]

export const moveItem = (scene: Scene, id: string, dx: number, dy: number): Scene => withItem(scene, id, (item) => {
  if (isAsset(item)) return { ...item, foot: shift(item.foot, dx, dy) }
  if (isText(item)) return { ...item, center: shift(item.center, dx, dy) }
  return { ...item, line: item.line.map((p) => shift(p, dx, dy)) }
})

export function removeItem(scene: Scene, id: string): Scene {
  const allowOverlap = scene.allowOverlap?.filter((pair) => !pair.includes(id))
  return { ...scene, items: scene.items.filter((i) => i.id !== id), effects: scene.effects.filter((e) => e.item !== id && !('follow' in e && e.follow === id)).map((e): Effect => {
    if (!('behind' in e) || e.behind !== id) return e
    const { behind: _behind, ...rest } = e
    return rest
  }), ...(allowOverlap && { allowOverlap }) }
}

/** 뒤에 있는 항목이 위에 그려진다. */
export function reorderItem(scene: Scene, id: string, by: 1 | -1): Scene {
  const items = [...scene.items]
  const at = items.findIndex((i) => i.id === id)
  const to = at + by
  if (at < 0 || to < 0 || to >= items.length) return scene
  ;[items[at], items[to]] = [items[to], items[at]]
  return { ...scene, items }
}

/** 서 있는 그림이 아니면 씬 내내 움직인다. */
export function setAnimation(scene: Scene, id: string, animation: string): Scene {
  return withItem(scene, id, (item) => {
    if (!isAsset(item)) return item
    const { play, ...rest } = item
    return animation === BASE_POSE ? { ...rest, animation } : { ...rest, animation, play: play ?? [0, scene.ms] }
  })
}

/** 길이를 줄이면 밖으로 나간 구간을 끝에 맞춘다. */
export function setLength(scene: Scene, ms: number): Scene {
  const items = scene.items.filter((i) => (i.from ?? 0) < ms).map((item): Item => {
    const to = item.to !== undefined ? Math.min(item.to, ms) : undefined
    const cut = to === undefined ? item : { ...item, to }
    if (!isAsset(cut) || !cut.play) return cut
    const end = cut.play[1] === scene.ms ? ms : Math.min(cut.play[1], ms)
    if (cut.play[0] < end) return { ...cut, play: [cut.play[0], end] }
    const { play: _play, ...still } = cut
    return still
  })
  const effects = scene.effects.filter((e) => e.at.ms < ms && (!e.item || items.some((i) => i.id === e.item))).map((e) => ({ ...e, ms: Math.min(e.ms, ms - e.at.ms) }))
  return { ...scene, ms, items, effects }
}

/** 뒤 씬의 항목과 이펙트를 앞 씬이 끝난 시각으로 옮겨 붙인다. */
export function mergeScenes(a: Scene, b: Scene): Scene {
  const ids = new Set(a.items.map((i) => i.id))
  const rename = new Map(b.items.map((i) => {
    const id = ids.has(i.id) ? nextId(ids, i.id) : i.id
    ids.add(id)
    return [i.id, id]
  }))
  const effectIds = new Set(a.effects.map((e) => e.id))
  const items = [
    ...a.items.map((i): Item => ({ ...i, to: Math.min(i.to ?? a.ms, a.ms) })),
    ...b.items.map((i): Item => ({
      ...i, id: rename.get(i.id)!, from: (i.from ?? 0) + a.ms, to: Math.min(i.to ?? b.ms, b.ms) + a.ms,
      ...(isAsset(i) && i.play && { play: [i.play[0] + a.ms, i.play[1] + a.ms] as [number, number] })
    }))
  ]
  const effects = [...a.effects, ...b.effects.map((e): Effect => {
    const id = effectIds.has(e.id) ? nextId(effectIds, e.id) : e.id
    effectIds.add(id)
    const at = { ms: e.at.ms + a.ms }
    if (e.item !== '') return { ...e as ItemEffect, id, item: rename.get(e.item)!, at }
    return { ...e, id, at, ...('follow' in e && e.follow && { follow: rename.get(e.follow) }), ...('behind' in e && e.behind && { behind: rename.get(e.behind) }) } as Effect
  })]
  // 앞 씬의 카메라가 뒤 씬까지 이어지지 않게 처음 구도로 되돌린다.
  if (a.effects.some((e) => e.effect === '카메라')) {
    effects.splice(a.effects.length, 0, { id: nextId(effects.map((e) => e.id), 'camera'), effect: '카메라', item: '', at: { ms: a.ms }, ms: 0, center: [160, 90], zoom: 1 })
  }
  const allowOverlap = [...a.allowOverlap ?? [], ...(b.allowOverlap ?? []).map(([x, y]): [string, string] => [rename.get(x) ?? x, rename.get(y) ?? y])]
  return { ...a, ms: a.ms + b.ms, items, effects, ...(allowOverlap.length > 0 && { allowOverlap }) }
}

export function moveScene(video: Video, from: number, to: number): Video {
  const scenes = [...video.scenes]
  scenes.splice(to, 0, ...scenes.splice(from, 1))
  return { ...video, scenes }
}

/** 변화가 시작하는 시각. 이펙트, 애니메이션, 항목이 나오고 들어가는 때다. */
export function keyframes(scene: Scene): number[] {
  const times = [...scene.effects.map((e) => e.at.ms), ...scene.items.flatMap((i) => [i.from, i.to, ...(isAsset(i) && i.play ? i.play : [])])]
  return [...new Set(times.filter((t): t is number => t !== undefined && t > 0 && t < scene.ms))].sort((a, b) => a - b)
}

/** 코멘트의 처음 구간. 고른 항목에서 지금 시각에 걸리거나 가장 가까운 이펙트, 없으면 애니메이션, 없으면 씬 전체다. */
export function commentRange(scene: Scene, id: string, ms: number): [number, number] {
  const gap = ([a, b]: [number, number]): number => Math.max(a - ms, ms - b, 0)
  const spans = scene.effects.filter((e) => e.item === id).map((e): [number, number] => [e.at.ms, Math.min(e.at.ms + e.ms, scene.ms)])
  const item = scene.items.find((i) => i.id === id)
  if (item && isAsset(item) && item.play) spans.push([item.play[0], Math.min(item.play[1], scene.ms)])
  return spans.sort((a, b) => gap(a) - gap(b) || (a[1] - a[0]) - (b[1] - b[0]))[0] ?? [0, scene.ms]
}

export interface Change { item: string; text: string; before?: [number, number]; after?: [number, number]; label: string }

const span = (e: Effect | undefined): [number, number] | undefined => e && [e.at.ms, e.at.ms + e.ms]
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

const FIELDS: Record<string, string> = {
  power: '세기', amount: '양', count: '개수', zoom: '배율', rate: '빠르기', radius: '반지름', width: '두께', length: '길이', angle: '각도', turn: '각도', gap: '간격', life: '남는 시간', color: '색'
}
/** 값이 하나 바뀌었으면 앞뒤 값을, 여럿이면 바뀌었다고만 적는다. */
function fieldChange(a: Effect, b: Effect): string {
  const [was, now] = [a, b].map((e) => new Map<string, unknown>(Object.entries(e)))
  const keys = [...new Set([...was!.keys(), ...now!.keys()])].filter((key) => !same(was!.get(key), now!.get(key)))
  const [key] = keys
  if (keys.length !== 1 || !key || !FIELDS[key]) return '값 바뀜'
  return `${FIELDS[key]}  ${String(was!.get(key) ?? '없음')} → ${String(now!.get(key) ?? '없음')}`
}

/** 두 버전에서 다른 것. 버전 비교의 머리글과 클립에 쓴다. */
export function changes(before: Scene, after: Scene): Change[] {
  const out: Change[] = []
  const name = (id: string): string => itemName(after.items.some((i) => i.id === id) ? after : before, id)
  for (const id of new Set([...before.effects, ...after.effects].map((e) => e.id))) {
    const a = before.effects.find((e) => e.id === id)
    const b = after.effects.find((e) => e.id === id)
    if (same(a, b)) continue
    const e = (b ?? a)!
    const label = e.item ? `${name(e.item)} ${e.effect}` : e.effect
    const text = !a ? `${label} 추가` : !b ? `${label} 삭제` : a.at.ms !== b.at.ms ? `${label}  ${seconds(a.at.ms)} → ${seconds(b.at.ms)}초`
      : a.ms !== b.ms ? `${label} 길이  ${seconds(a.ms)} → ${seconds(b.ms)}초` : `${label} ${fieldChange(a, b)}`
    out.push({ item: e.item, text, label, before: span(a), after: span(b) })
  }
  for (const id of new Set([...before.items, ...after.items].map((i) => i.id))) {
    const a = before.items.find((i) => i.id === id)
    const b = after.items.find((i) => i.id === id)
    if (same(a, b)) continue
    const play = (i: Item | undefined): [number, number] | undefined => (i && isAsset(i) ? i.play : undefined)
    const label = name(id)
    const text = !a ? `${label} 추가` : !b ? `${label} 삭제` : isAsset(a) && isAsset(b) && a.speed !== b.speed ? `${label} 재생 속도  ${a.speed} → ${b.speed}배` : `${label} 바뀜`
    out.push({ item: id, text, label, before: play(a), after: play(b) })
  }
  if (before.ms !== after.ms) out.push({ item: '', text: `씬 길이  ${seconds(before.ms)} → ${seconds(after.ms)}초`, label: '씬 길이' })
  return out
}

/** 바뀐 구간에 앞뒤 0.3초를 더한다. 구간을 모르는 변화가 있으면 씬 전체다. */
export function changedRange(before: Scene, after: Scene, list: Change[]): [number, number] {
  const end = Math.max(before.ms, after.ms)
  const spans = list.flatMap((c) => [c.before, c.after]).filter((s) => s !== undefined)
  if (spans.length === 0 || list.some((c) => !c.before && !c.after)) return [0, end]
  return [Math.max(0, Math.min(...spans.map((s) => s[0])) - 300), Math.min(end, Math.max(...spans.map((s) => s[1])) + 300)]
}

export function tickStep(length: number): number {
  return [500, 1000, 2000, 5000, 10000, 30000].find((step) => length / step <= 8) ?? 60000
}
