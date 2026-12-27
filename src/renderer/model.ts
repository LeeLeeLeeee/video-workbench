// 씬 값을 계산하는 함수. 화면과 파일을 모른다.
import { resolveScene } from '../shared/time'
import type { AssetItem, At, Effect, Item, LineItem, Marker, MarkerRef, Point, ResolvedEffect, Scene, ScreenEffect, SoundClip, TextItem, Video } from '../shared/types'
import { detach, keepEnds, linkedTo } from './timing'

export const BASE_POSE = '기준그림'
export const isAsset = (item: Item): item is AssetItem => 'asset' in item
export const isText = (item: Item): item is TextItem => 'text' in item
export const isLine = (item: Item): item is LineItem => 'line' in item

export const seconds = (ms: number): string => (ms / 1000).toFixed(2)
export const decibels = (db: number): string => `${db > 0 ? '+' : db < 0 ? '−' : ''}${Math.abs(db)} dB`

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
  return keepEnds({ ...scene, items: scene.items.filter((i) => i.id !== id), effects: scene.effects.filter((e) => e.item !== id && !('follow' in e && e.follow === id)).map((e): Effect => {
    if (!('behind' in e) || e.behind !== id) return e
    const { behind: _behind, ...rest } = e
    return rest
  }), ...(allowOverlap && { allowOverlap }) })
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

/** 씬이 ms에서 끝날 때 남지 않는 마커, 이펙트, 소리를 빼고, 그것에 연결된 시각은 ms로 남긴다. */
function endAt(scene: Scene, ms: number): Scene {
  const now = resolveScene(scene)
  const items = new Set(now.items.filter((i) => (i.from ?? 0) < ms).map((i) => i.id))
  const effects = new Set(now.effects.filter((e) => e.at.ms < ms && (!e.item || items.has(e.item))).map((e) => e.id))
  const markers = new Set(scene.markers?.filter((m) => m.ms <= ms).map((m) => m.id))
  const kept = detach(scene, (ref) => ('marker' in ref ? !markers.has(ref.marker) : 'after' in ref && !effects.has(ref.after)))
  return keepEnds({
    ...kept,
    items: kept.items.filter((i) => items.has(i.id)),
    effects: kept.effects.filter((e) => effects.has(e.id)),
    ...(scene.markers && { markers: scene.markers.filter((m) => markers.has(m.id)) }),
    ...(kept.sounds && { sounds: kept.sounds.filter((_, i) => now.sounds![i]!.at.ms < ms) })
  })
}

/** 길이를 줄이면 밖으로 나간 구간을 끝에 맞춘다. */
export function setLength(scene: Scene, ms: number): Scene {
  const kept = endAt(scene, ms)
  const now = resolveScene(kept)
  const items = kept.items.map((item, i): Item => {
    const to = now.items[i]!.to
    const cut = to !== undefined && to > ms ? { ...item, to: ms } : item
    if (!isAsset(cut) || !cut.play) return cut
    const end = cut.play[1] === scene.ms ? ms : Math.min(cut.play[1], ms)
    if (cut.play[0] < end) return { ...cut, play: [cut.play[0], end] }
    const { play: _play, ...still } = cut
    return still
  })
  const effects = kept.effects.map((e, i) => shorten(e, now.effects[i]!, ms))
  return { ...kept, ms, items, effects }
}

/** 끝이 ms를 넘으면 거기까지로 줄인다. */
function shorten(e: Effect, now: { at: { ms: number }; ms: number }, ms: number): Effect {
  if (now.at.ms + now.ms <= ms) return e
  const { until: _until, ...rest } = e
  return { ...rest, ms: ms - now.at.ms } as Effect
}

/** 뒤 씬의 항목, 이펙트, 마커, 소리를 앞 씬이 끝난 시각으로 옮겨 붙인다. */
export function mergeScenes(first: Scene, b: Scene): Scene {
  const a = endAt(first, first.ms)
  const names = (used: { id: string }[] = [], added: { id: string }[] = []): Map<string, string> => {
    const ids = new Set(used.map((u) => u.id))
    return new Map(added.map(({ id }) => {
      const name = ids.has(id) ? nextId(ids, id) : id
      ids.add(name)
      return [id, name]
    }))
  }
  const itemIds = names(a.items, b.items)
  const effectIds = names(a.effects, b.effects)
  const markerIds = names(a.markers, b.markers)
  const soundIds = names(a.sounds, b.sounds)
  const ref = (r: MarkerRef): MarkerRef => ({ ...r, marker: markerIds.get(r.marker)! })
  // 마커가 통째로 옮겨지므로 마커나 히트스톱에 연결된 시각은 이름만 바꾼다.
  const at = (t: At): At => ('ms' in t ? { ms: t.ms + a.ms } : 'marker' in t ? ref(t) : { ...t, after: effectIds.get(t.after)! })
  const nowA = resolveScene(a)
  const nowB = resolveScene(b)
  const items = [
    ...a.items.map((i, n): Item => ({ ...i, to: typeof i.to === 'object' && nowA.items[n]!.to! <= a.ms ? i.to : Math.min(nowA.items[n]!.to ?? a.ms, a.ms) })),
    ...b.items.map((i, n): Item => ({
      ...i, id: itemIds.get(i.id)!, from: typeof i.from === 'object' ? ref(i.from) : (i.from ?? 0) + a.ms,
      to: typeof i.to === 'object' && nowB.items[n]!.to! <= b.ms ? ref(i.to) : Math.min(nowB.items[n]!.to ?? b.ms, b.ms) + a.ms,
      ...(isAsset(i) && i.play && { play: [i.play[0] + a.ms, i.play[1] + a.ms] as [number, number] })
    }))
  ]
  // 앞 씬의 화면 이펙트가 뒤 씬까지 이어지지 않게 한다. 히트스톱과 슬로 모션은 줄이고, 나머지는 모양이 바뀌지 않게 끝에서 자른다.
  const ended = a.effects.map((e, n): Effect => {
    if (e.item !== '' || e.effect === '카메라') return e
    if (e.effect === '히트스톱' || e.effect === '슬로 모션') return shorten(e, nowA.effects[n]!, a.ms)
    const { at: from, ms } = nowA.effects[n]!
    return from.ms + ms + (e.effect === '입자' ? e.life : 0) > a.ms ? { ...e, cut: Math.min((e as ScreenEffect).cut ?? a.ms, a.ms) } as Effect : e
  })
  const effects = [...ended, ...b.effects.map((e): Effect => ({
    ...e, id: effectIds.get(e.id)!, at: at(e.at), ...(e.until && { until: ref(e.until) }), ...(e.item && { item: itemIds.get(e.item)! }),
    ...('cut' in e && e.cut !== undefined && { cut: e.cut + a.ms }),
    ...('follow' in e && e.follow && { follow: itemIds.get(e.follow) }), ...('behind' in e && e.behind && { behind: itemIds.get(e.behind) })
  } as Effect))]
  // 앞 씬의 카메라가 뒤 씬까지 이어지지 않게 처음 구도로 되돌린다.
  if (a.effects.some((e) => e.effect === '카메라')) {
    effects.splice(a.effects.length, 0, { id: nextId(effects.map((e) => e.id), 'camera'), effect: '카메라', item: '', at: { ms: a.ms }, ms: 0, center: [160, 90], zoom: 1 })
  }
  const markers = [...a.markers ?? [], ...(b.markers ?? []).map((m): Marker => ({ ...m, id: markerIds.get(m.id)!, ms: m.ms + a.ms, ...(m.endOf && { endOf: effectIds.get(m.endOf)! }) }))]
  const sounds = [...a.sounds ?? [], ...(b.sounds ?? []).map((s): SoundClip => ({ ...s, id: soundIds.get(s.id)!, at: at(s.at) }))]
  const allowOverlap = [...a.allowOverlap ?? [], ...(b.allowOverlap ?? []).map(([x, y]): [string, string] => [itemIds.get(x) ?? x, itemIds.get(y) ?? y])]
  return { ...a, ms: a.ms + b.ms, items, effects, ...(markers.length > 0 && { markers }), ...(sounds.length > 0 && { sounds }), ...(allowOverlap.length > 0 && { allowOverlap }) }
}

export function moveScene(video: Video, from: number, to: number): Video {
  const scenes = [...video.scenes]
  scenes.splice(to, 0, ...scenes.splice(from, 1))
  return { ...video, scenes }
}

/** 변화가 시작하는 시각. 마커, 이펙트, 애니메이션, 소리, 항목이 나오고 들어가는 때다. */
export function keyframes(source: Scene): number[] {
  const scene = resolveScene(source)
  const times = [...(scene.markers ?? []).map((m) => m.ms), ...scene.effects.map((e) => e.at.ms), ...(scene.sounds ?? []).map((s) => s.at.ms),
    ...scene.items.flatMap((i) => [i.from, i.to, ...('play' in i && i.play ? i.play : [])])]
  return [...new Set(times.filter((t): t is number => t !== undefined && t > 0 && t < scene.ms))].sort((a, b) => a - b)
}

/** 코멘트의 처음 구간. 고른 항목에서 지금 시각에 걸리거나 가장 가까운 이펙트, 없으면 애니메이션, 없으면 씬 전체다. */
export function commentRange(source: Scene, id: string, ms: number): [number, number] {
  const scene = resolveScene(source)
  const gap = ([a, b]: [number, number]): number => Math.max(a - ms, ms - b, 0)
  const spans = scene.effects.filter((e) => e.item === id).map((e): [number, number] => [e.at.ms, Math.min(e.at.ms + e.ms, scene.ms)])
  const item = source.items.find((i) => i.id === id)
  if (item && isAsset(item) && item.play) spans.push([item.play[0], Math.min(item.play[1], scene.ms)])
  return spans.sort((a, b) => gap(a) - gap(b) || (a[1] - a[0]) - (b[1] - b[0]))[0] ?? [0, scene.ms]
}

export interface Change {
  item: string; text: string; label: string
  before?: [number, number]; after?: [number, number]
  /** 처음 보일 시각. 없으면 구간의 시작이다. */
  start?: number
}

type Span = [number, number]
interface Timed { id: string; at: { ms: number }; ms: number }
/** 소리 이름으로 길이(ms)를 찾는다. 앞 무음을 건너뛴 길이다. */
export type SoundLength = (sound: string) => number
const span = (e: Timed | undefined): Span | undefined => e && [e.at.ms, e.at.ms + e.ms]
/** 이펙트와 소리의 시작과 길이. */
function timed(scene: Scene, length: SoundLength): { effects: ResolvedEffect[]; sounds: (SoundClip & Timed)[]; all: Timed[] } {
  const { effects, sounds: clips = [] } = resolveScene(scene)
  const sounds = clips.map((s) => ({ ...s, ms: length(s.sound) }))
  return { effects, sounds, all: [...effects, ...sounds] }
}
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

/** 두 버전에서 다른 것. 버전 비교의 머리글과 클립에 쓴다. 마커를 옮겨 따라간 것은 마커 한 줄로 묶는다. */
export function changes(before: Scene, after: Scene, length: SoundLength): Change[] {
  const out: Change[] = []
  const [was, now] = [timed(before, length), timed(after, length)]
  const name = (id: string): string => itemName(after.items.some((i) => i.id === id) ? after : before, id)
  const each = <T extends { id: string }>(a: T[] = [], b: T[] = []): [string, T | undefined, T | undefined][] =>
    [...new Set([...a, ...b].map((v) => v.id))].map((id) => [id, a.find((v) => v.id === id), b.find((v) => v.id === id)] as [string, T | undefined, T | undefined])
      .filter(([, x, y]) => !same(x, y))
  for (const [id, a, b] of each(before.markers, after.markers)) {
    const extent = (scene: Scene, marker: Marker | undefined, rows: Timed[]): Span | undefined => {
      if (!marker) return undefined
      const linked = linkedTo(scene, id)
      const spans = rows.filter((e) => linked.effects.includes(e.id) || linked.sounds.includes(e.id)).map((e) => span(e)!)
      return [Math.min(marker.ms, ...spans.map((s) => s[0])), Math.max(marker.ms, ...spans.map((s) => s[1]))]
    }
    const label = (b ?? a)!.name
    const { effects, sounds } = linkedTo(b ? after : before, id)
    const along = [effects.length && `이펙트 ${effects.length}개`, sounds.length && `소리 ${sounds.length}개`].filter(Boolean).join(', ')
    const text = !a ? `마커 「${label}」 추가` : !b ? `마커 「${label}」 삭제` : a.ms !== b.ms ? `${label}  ${seconds(a.ms)} → ${seconds(b.ms)}초${along && ` · ${along}`}` : `마커 「${label}」 바뀜`
    out.push({ item: '', text, label, start: (b ?? a)!.ms, before: extent(before, a, was.all), after: extent(after, b, now.all) })
  }
  for (const [id, a, b] of each(before.effects, after.effects)) {
    const [x, y] = [was.effects.find((e) => e.id === id), now.effects.find((e) => e.id === id)]
    const e = (b ?? a)!
    const label = e.item ? `${name(e.item)} ${e.effect}` : e.effect
    const text = !a || !x ? `${label} 추가` : !b || !y ? `${label} 삭제` : x.at.ms !== y.at.ms ? `${label}  ${seconds(x.at.ms)} → ${seconds(y.at.ms)}초`
      : x.ms !== y.ms ? `${label} 길이  ${seconds(x.ms)} → ${seconds(y.ms)}초` : same(x, y) ? `${label} 연결 바뀜` : `${label} ${fieldChange(a, b)}`
    out.push({ item: e.item, text, label, before: span(x), after: span(y) })
  }
  for (const [id, a, b] of each(before.sounds, after.sounds)) {
    const [x, y] = [was.sounds.find((s) => s.id === id), now.sounds.find((s) => s.id === id)]
    const label = (b ?? a)!.sound
    const text = !a || !x ? `소리 「${label}」 추가` : !b || !y ? `소리 「${label}」 삭제` : a.sound !== b.sound ? `소리  ${a.sound} → ${b.sound}`
      : x.at.ms !== y.at.ms ? `${label}  ${seconds(x.at.ms)} → ${seconds(y.at.ms)}초` : a.volume !== b.volume ? `${label} 크기  ${decibels(a.volume)} → ${decibels(b.volume)}` : `${label} 연결 바뀜`
    out.push({ item: '', text, label, before: span(x), after: span(y) })
  }
  for (const [id, a, b] of each(before.items, after.items)) {
    const play = (i: Item | undefined): Span | undefined => (i && isAsset(i) ? i.play : undefined)
    const label = name(id)
    const text = !a ? `${label} 추가` : !b ? `${label} 삭제` : isAsset(a) && isAsset(b) && a.speed !== b.speed ? `${label} 재생 속도  ${a.speed} → ${b.speed}배` : `${label} 바뀜`
    out.push({ item: id, text, label, before: play(a), after: play(b) })
  }
  if (before.ms !== after.ms) out.push({ item: '', text: `씬 길이  ${seconds(before.ms)} → ${seconds(after.ms)}초`, label: '씬 길이' })
  return out
}

/** 바뀐 구간에 앞뒤 0.3초를 더한다. 소리는 끝날 때까지, 길면 씬 끝까지다. 연결되어 따라 움직인 것도 넣는다. 구간을 모르는 변화가 있으면 씬 전체다. */
export function changedRange(before: Scene, after: Scene, list: Change[], length: SoundLength): Span {
  const end = Math.max(before.ms, after.ms)
  if (list.length === 0 || list.some((c) => !c.before && !c.after)) return [0, end]
  const now = timed(after, length).all
  const moved = timed(before, length).all.flatMap((a) => { const b = now.find((e) => e.id === a.id); return b && !same(span(a), span(b)) ? [span(a)!, span(b)!] : [] })
  const spans = [...moved, ...list.flatMap((c) => [c.before, c.after]).filter((s) => s !== undefined)]
  return [Math.max(0, Math.min(...spans.map((s) => s[0])) - 300), Math.min(end, Math.max(...spans.map((s) => s[1])) + 300)]
}

export function tickStep(length: number): number {
  return [500, 1000, 2000, 5000, 10000, 30000].find((step) => length / step <= 8) ?? 60000
}
