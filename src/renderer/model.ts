// 씬 값을 계산하는 함수. 화면과 파일을 모른다.
import { drawOrder, isLayer, layersOf } from '../shared/background'
import { afterTimingEdit, lastFrameMs, originalItem, resolveScene, transitionMs } from '../shared/time'
import { corner, elapsed, shift as offsetAt, viewAt } from '../core/motion'
import type { Asset, Assets, AssetItem, At, Effect, Item, LineItem, Marker, MarkerRef, Motion, Point, ResolvedEffect, Scene, ScreenEffect, SoundClip, TextItem, Transition, Video } from '../shared/types'
import { detach, FRAME, keepEnds, linkedTo } from './timing'

export const BASE_POSE = '기준그림'
export const isAsset = (item: Item): item is AssetItem => 'asset' in item
export const isText = (item: Item): item is TextItem => 'text' in item
export const isLine = (item: Item): item is LineItem => 'line' in item

export const seconds = (ms: number): string => (ms / 1000).toFixed(2)
export const panText = (pan: SoundClip['pan']): string => pan === 'left' ? '왼쪽' : pan === 'right' ? '오른쪽' : '가운데'
export const decibels = (db: number): string => `${db > 0 ? '+' : db < 0 ? '−' : ''}${Math.abs(db)} dB`

export function nextId(used: Iterable<string>, prefix: string): string {
  const ids = new Set(used)
  let n = 1
  while (ids.has(`${prefix}-${n}`)) n++
  return `${prefix}-${n}`
}

export function lineTiming(scene: Scene, ms: number) {
  const start = Math.round(ms)
  // 내보내는 마지막 프레임은 씬 끝보다 이르다. 효과 길이는 정수 ms로 저장한다.
  const last = lastFrameMs(scene.ms)
  const duration = Math.floor(elapsed(scene, start, last))
  if (duration >= FRAME) return { start, duration: Math.min(350, duration), notice: '' }
  const notice = start > last
    ? '마지막 프레임 뒤에 완성된 선을 놓았습니다. 씬을 늘리면 보입니다.'
    : '그릴 시간이 한 프레임보다 짧아 완성된 선을 놓았습니다.'
  return { start, duration: 0, notice }
}

export function itemName(scene: Scene, id: string): string {
  const item = scene.items.find((i) => i.id === id)
  const layers = layersOf(scene, id)
  if (layers.length) {
    const name = layers[0].asset
    return name.match(/^(.+) · [a-f0-9-]{36}$/)?.[1] ?? `${name} · 겹 ${layers.length}장`
  }
  if (!item) return '씬 전체'
  if (isAsset(item)) return item.asset
  return isText(item) ? item.text : '라인'
}

export const withItem = (scene: Scene, id: string, change: (item: Item) => Item): Scene =>
  ({ ...scene, items: scene.items.map((item) => (item.id === id ? change(item) : item)) })

const shift = ([x, y]: Point, dx: number, dy: number): Point => [x + dx, y + dy]

export const itemKeys = (scene: Scene) => new Set(scene.items.flatMap(i => isLayer(i) ? [i.id, i.background] : [i.id]))

function backgroundSize(motion: Motion, fit: boolean) {
  // 화면을 채우되, 옆으로 긴 그림은 카메라가 이동할 여백을 남긴다.
  const scale = fit ? Math.min(1, Math.max(320 / motion.width, 180 / motion.height)) : 1
  const foot: Point = [Math.round(motion.foot[0] * scale), 180 - Math.round((motion.height - motion.foot[1]) * scale)]
  return { scale, foot }
}

export function resizeBackground(scene: Scene, id: string, assets: Assets, fit: boolean): Scene {
  const layers = layersOf(scene, id)
  return { ...scene, items: scene.items.map(i => {
    if (!isLayer(i) || !layers.includes(i)) return i
    const motion = assets[i.asset]?.motions[i.animation]
    return motion ? { ...i, ...backgroundSize(motion, fit) } : i
  }) }
}

export function placeBackground(scene: Scene, asset: Asset, id: string, assets: Assets = {}, replace?: string): Scene {
  if (asset.room) {
    const [x, y] = asset.room.first
    const room: AssetItem = { id, asset: asset.name, animation: BASE_POSE, background: id, depth: 1,
      scale: 1, speed: 1, flip: false, foot: [-x, -y] }
    if (replace) return withItem(scene, replace, i => ({ ...i, asset: room.asset, foot: room.foot }))
    return { ...scene, items: drawOrder([...scene.items, room], assets) }
  }
  const layers = asset.layers ?? [{ id: BASE_POSE, speed: 0 }]
  const used = itemKeys(scene)
  const items = [...scene.items]
  for (const layer of layers) {
    const motion = asset.motions[layer.id]
    const key = used.has(id) ? nextId(used, 'bg') : id
    used.add(key)
    const { scale, foot } = backgroundSize(motion, true)
    items.push({ id: key, asset: asset.name, background: id, animation: layer.id, scale, flip: false, speed: 1,
      depth: layer.speed, tile: layer.repeat === 'x', foot })
  }
  return { ...scene, items: drawOrder(items, { ...assets, [asset.name]: asset }) }
}

// 현재 보이는 배경만 이어 받는다. 새 씬에 원래 씬의 마커나 카메라 이동을 남기지 않는다.
export function withBackground(source: Scene, ms: number, next: Scene, assets: Assets): Scene {
  const at = Math.min(ms, source.ms - 1)
  const current = resolveScene(source)
  const layers = current.items.filter(i => isLayer(i) && (i.from ?? 0) <= at && (i.to ?? Infinity) > at)
  if (!layers.length) return next
  const view = viewAt(current, at)
  const effects = [...next.effects]
  if (view.k !== 6) effects.push({ id: nextId(effects.map(e => e.id), 'camera'), effect: '카메라', item: '', at: { ms: 0 }, ms: 0, zoom: view.k / 6 })
  const origin = corner({ ...view, x: 160, y: 90 })
  const copies = layers.filter(i => 'asset' in i).map(({ from, to, play, ...i }): AssetItem => {
    const [x, y] = corner(view, i.depth), [dx, dy] = offsetAt(current, i.id, at)
    return { ...i, foot: shift(i.foot, dx + origin[0] - x, dy + origin[1] - y) }
  })
  return { ...next, items: drawOrder([...copies, ...next.items], assets), effects }
}

export function moveItem(scene: Scene, id: string, dx: number, dy: number, assets?: Assets, ms = 0): Scene {
  const layers = layersOf(scene, id)
  const sky = layers[0]
  if (!sky) {
    // 따라가는 인물을 다시 놓아도 배경 구도가 함께 밀리지 않는다.
    const moved = moveOne(scene, id, dx, dy)
    if (!scene.effects.some(e => e.effect === '카메라' && e.follow === id)) return moved
    return { ...moved, effects: moved.effects.map(e => e.effect === '카메라' && e.follow === id
      ? { ...e, center: shift(e.center ?? [0, 0], -dx, -dy) } : e) }
  }
  const motion = assets?.[sky.asset]?.motions[sky.animation]
  if (motion) {
    const v = viewAt(scene, ms)
    const [x, y] = corner(v, sky.depth)
    const width = Math.round(motion.width * sky.scale), height = Math.round(motion.height * sky.scale)
    const left = x + Math.round(motion.foot[0] * sky.scale) - sky.foot[0]
    const top = y + Math.round(motion.foot[1] * sky.scale) - sky.foot[1]
    if (!sky.tile && width >= v.w) dx = Math.max(left + v.w - width, Math.min(left, dx))
    if (height >= v.h) dy = Math.max(top + v.h - height, Math.min(top, dy))
  }
  return { ...scene, items: scene.items.map(i => isLayer(i) && layers.includes(i) ? { ...i, foot: shift(i.foot, dx, dy) } : i) }
}

const moveOne = (scene: Scene, id: string, dx: number, dy: number): Scene => withItem(scene, id, (item) => {
  if (isAsset(item)) return { ...item, foot: shift(item.foot, dx, dy) }
  if (isText(item)) return { ...item, center: shift(item.center, dx, dy) }
  return { ...item, line: item.line.map((p) => shift(p, dx, dy)) }
})

export function removeItem(scene: Scene, id: string): Scene {
  const layers = layersOf(scene, id)
  return layers.length ? layers.reduce((s, i) => removeOne(s, i.id), scene) : removeOne(scene, id)
}

function clearSpeakers(items: Item[], missing: (id: string) => boolean): Item[] {
  return items.map(i => isText(i) && i.speaker && missing(i.speaker) ? { ...i, speaker: null } : i)
}

function removeOne(scene: Scene, id: string): Scene {
  const allowOverlap = scene.allowOverlap?.filter((pair) => !pair.includes(id))
  const items = clearSpeakers(scene.items.filter(i => i.id !== id), speaker => speaker === id)
  return keepEnds({ ...scene, items, effects: scene.effects.filter((e) => e.item !== id && !('follow' in e && e.follow === id)).map((e): Effect => {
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
  if (isLayer(items[at]) || isLayer(items[to])) return scene
  if (items.some(isLayer) && isText(items[at]) !== isText(items[to])) return scene
  ;[items[at], items[to]] = [items[to], items[at]]
  return { ...scene, items }
}

/** 서 있는 그림이 아니면 씬 내내 움직인다. */
export function setAnimation(scene: Scene, id: string, animation: string): Scene {
  return withItem(scene, id, (item) => {
    if (!isAsset(item)) return item
    if (animation === item.animation) return item
    const { play, startCut, ...rest } = item
    return animation === BASE_POSE ? { ...rest, animation } : { ...rest, animation, play: play ?? [0, scene.fullMs ?? scene.ms] }
  })
}

export function setStartCut(scene: Scene, id: string, cut: number): Scene {
  return withItem(scene, id, item => {
    if (!isAsset(item)) return item
    const { startCut, ...rest } = item
    return cut === 1 ? rest : { ...rest, startCut: cut }
  })
}

/** 씬의 끝은 재생 범위다. 끝을 넘긴 동작과 연결도 원래 시각대로 저장한다. */
export function setLength(scene: Scene, ms: number): Scene {
  return afterTimingEdit(scene, { ...scene, ms })
}

/** 값은 가려진 작업이 전부 보이는 최소 길이다. */
export function hiddenWork(source: Scene): Map<string, number> {
  const { items, effects, markers, sounds, ms } = resolveScene(source)
  const hidden = new Map<string, number>()
  const add = (name: string, start: number, end: number): void => {
    if (start >= ms) hidden.set(name, Math.max(start + FRAME, end))
    else if (end > ms) hidden.set(name + ' 일부', end)
  }
  for (const i of items) add('항목 ' + i.id, i.from ?? 0, Math.max(i.to ?? 0, 'play' in i ? i.play?.[1] ?? 0 : 0))
  for (const e of effects) add('이펙트 ' + e.id, e.at.ms, Math.min(e.at.ms + e.ms, 'cut' in e ? e.cut ?? Infinity : Infinity))
  for (const m of markers ?? []) if (m.ms > ms) hidden.set('마커 ' + m.id, m.ms)
  for (const s of sounds ?? []) if (s.hidden) add('소리 ' + s.id, s.at.ms, 0)
  return hidden
}

export const hiddenCount = (scene: Scene): number => hiddenWork(scene).size

/** 지우고 합치기를 고른 경우만 실행한다. 지울 마커를 앞당겨 쓰던 연결은 원래 시각에 고정한다. */
export function trimForMerge(source: Scene): Scene {
  const now = resolveScene(source)
  const { ms } = now
  const markers = source.markers?.filter(m => m.ms <= ms)
  const ends = new Set(now.effects.filter(e => e.at.ms + e.ms <= ms).map(e => e.id))
  const scene = detach(source, r => 'marker' in r ? !markers?.some(m => m.id === r.marker) : 'after' in r && !ends.has(r.after))
  const targets = new Set<string>()
  for (const e of now.effects) {
    if (e.at.ms >= ms) continue
    if ('follow' in e && e.follow) targets.add(e.follow)
    if ('behind' in e && e.behind) targets.add(e.behind)
  }
  const items = scene.items.flatMap((item, n): Item[] => {
    const { from, to } = now.items[n]
    // 앞 씬의 카메라와 그리기 순서에 필요한 기준점은 화면에 나오지 않게 남긴다.
    if ((from ?? 0) >= ms && !targets.has(item.id)) return []
    if ((from ?? 0) >= ms) return [{ ...originalItem(item), from: 0, to: 0, ...(isAsset(item) && { play: undefined }) }]
    const i = (to ?? 0) > ms ? { ...item, to: ms } : item
    if (!isAsset(i) || !i.play || i.play[1] <= ms) return [i]
    return [{ ...i, play: i.play[0] < ms ? [i.play[0], ms] : undefined }]
  })
  const ids = new Set(items.map(i => i.id))
  const effects = scene.effects.flatMap((e, n): Effect[] => {
    const start = now.effects[n].at.ms
    if (start >= ms || (e.item && !ids.has(e.item))) return []
    // 다른 효과는 길이를 바꾸면 앞부분의 모양도 바뀐다. 화면 효과는 mergeScenes에서 cut으로 자른다.
    if (ends.has(e.id) || (e.effect !== '히트스톱' && e.effect !== '슬로 모션')) return [e]
    return [{ ...e, until: undefined, ms: ms - start }]
  })
  return keepEnds({ ...scene, items: clearSpeakers(items, id => !ids.has(id)), effects, markers, sounds: scene.sounds?.filter(s => !s.hidden),
    allowOverlap: scene.allowOverlap?.filter(([a, b]) => ids.has(a) && ids.has(b)) })
}

/** 앞 씬에서 가린 작업이 뒤 씬에 나타나거나 합칠 때 없어지는 경우만 막는다. */
export function mergeConflict(source: Scene): boolean {
  const { items, effects, markers, sounds, ms } = resolveScene(source)
  return items.some(i => (i.from ?? 0) >= ms || (i.to ?? 0) > ms)
    || effects.some(e => e.at.ms >= ms || ((e.effect === '히트스톱' || e.effect === '슬로 모션') && e.at.ms + e.ms > ms))
    || !!markers?.some(m => m.ms > ms) || !!sounds?.some(s => s.hidden && s.at.ms >= ms)
}

export function mergeNotice(first: Scene, next: Scene, transition: Transition): string {
  const lost: string[] = []
  if (transition !== '컷') lost.push(`${transition} ${transitionMs(first.ms) / 1000}초`)
  if (next.title !== first.title && next.title !== '첫 씬' && next.title !== '새 씬') lost.push('뒤 씬 이름')
  return lost.length ? ` · ${lost.join(', ')} 없어짐` : ''
}

/** 뒤 씬의 항목, 이펙트, 마커, 소리를 앞 씬이 끝난 시각으로 옮겨 붙인다. */
export function mergeScenes(a: Scene, b: Scene): Scene {
  if (mergeConflict(a)) throw new Error('앞 씬의 가려진 부분까지 길이를 늘린 뒤 합쳐 주세요.')
  const names = (used: { id: string }[] = [], added: { id: string }[] = []): Map<string, string> => {
    const ids = new Set(used.map((u) => u.id))
    return new Map(added.map(({ id }) => {
      const name = ids.has(id) ? nextId(ids, id) : id
      ids.add(name)
      return [id, name]
    }))
  }
  const keys = (s: Scene) => Array.from(itemKeys(s), id => ({ id }))
  const itemIds = names(keys(a), keys(b))
  const effectIds = names(a.effects, b.effects)
  const markerIds = names(a.markers, b.markers)
  const soundIds = names(a.sounds, b.sounds)
  const ref = (r: MarkerRef): MarkerRef => ({ ...r, marker: markerIds.get(r.marker)! })
  // 마커가 통째로 옮겨지므로 마커나 히트스톱에 연결된 시각은 이름만 바꾼다.
  const at = (t: At): At => ('ms' in t ? { ms: t.ms + a.ms } : 'marker' in t ? ref(t) : { ...t, after: effectIds.get(t.after)! })
  const edges = (i: Pick<Item, 'from' | 'to'>) => ({
    from: typeof i.from === 'object' ? ref(i.from) : (i.from ?? 0) + a.ms,
    to: typeof i.to === 'object' ? ref(i.to) : i.to === undefined ? undefined : i.to + a.ms
  })
  const nowA = resolveScene(a)
  const items = [
    ...a.items.map((i, n): Item => {
      // 끝에 한 프레임도 안 남은 시작은 마커 대신 같은 절대 시각으로 고정한다.
      const from = nowA.items[n].from ?? 0
      if (typeof i.from === 'object' && a.ms - from < FRAME) return { ...i, from, to: a.ms }
      return { ...i, to: i.to ?? a.ms }
    }),
    ...b.items.map((i): Item => ({
      ...i, id: itemIds.get(i.id)!,
      ...(isText(i) && i.speaker && { speaker: itemIds.get(i.speaker)! }),
      ...(isAsset(i) && i.background && { background: itemIds.get(i.background) }),
      ...edges(i), ...('beforeTrim' in i && i.beforeTrim && { beforeTrim: edges(i.beforeTrim) }),
      ...(isAsset(i) && i.play && { play: [i.play[0] + a.ms, i.play[1] + a.ms] as [number, number] })
    }))
  ]
  // 앞 씬의 화면 이펙트가 뒤 씬까지 이어지지 않게 한다. 모양이 바뀌지 않게 끝에서 자른다.
  const ended = a.effects.map((e, n): Effect => {
    if (e.item !== '' || e.effect === '카메라' || e.effect === '히트스톱' || e.effect === '슬로 모션') return e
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
  const { fullMs, ...first } = a
  return { ...first, ms: a.ms + b.ms, ...(b.fullMs && { fullMs: a.ms + b.fullMs }), items, effects, ...(markers.length > 0 && { markers }), ...(sounds.length > 0 && { sounds }), ...(allowOverlap.length > 0 && { allowOverlap }) }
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

/** 자막과 배경은 표시 구간, 그 밖에는 가까운 이펙트, 애니메이션, 씬 전체 순서로 고른다. */
export function commentRange(source: Scene, id: string, ms: number): [number, number] {
  const scene = resolveScene(source)
  const group = layersOf(scene, id)[0]
  const target = scene.items.find(i => i.id === (group?.id ?? id))
  if (target && (group || isText(target)) && (target.from ?? 0) < scene.ms) {
    return [target.from ?? 0, Math.min(target.to ?? scene.ms, scene.ms)]
  }
  const gap = ([a, b]: [number, number]): number => Math.max(a - ms, ms - b, 0)
  const spans = scene.effects.filter((e) => e.item === id).map((e): [number, number] => [e.at.ms, Math.min(e.at.ms + e.ms, scene.ms)])
  const item = source.items.find((i) => i.id === id)
  if (item && isAsset(item) && item.play) spans.push([item.play[0], Math.min(item.play[1], scene.ms)])
  return spans.filter(([a, b]) => a < b).sort((a, b) => gap(a) - gap(b) || (a[1] - a[0]) - (b[1] - b[0]))[0] ?? [0, scene.ms]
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
  if (keys.length === 1 && key === 'reverse' && a.effect === '이동' && b.effect === '이동') {
    const direction = (reverse?: boolean) => reverse === undefined ? '이어받기' : reverse ? '기본과 반대' : '기본과 같게'
    return `보는 쪽  ${direction(a.reverse)} → ${direction(b.reverse)}`
  }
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
      : x.at.ms !== y.at.ms ? `${label}  ${seconds(x.at.ms)} → ${seconds(y.at.ms)}초` : a.volume !== b.volume ? `${label} 크기  ${decibels(a.volume)} → ${decibels(b.volume)}`
      : a.pan !== b.pan ? `${label} 방향  ${panText(a.pan)} → ${panText(b.pan)}`
      : a.fadeOut !== b.fadeOut ? `${label} 여운  ${a.fadeOut ?? 0} → ${b.fadeOut ?? 0}ms` : `${label} 연결 바뀜`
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
  const start = Math.max(0, Math.min(...spans.map((s) => s[0])) - 300)
  return start >= end ? [0, end] : [start, Math.min(end, Math.max(...spans.map((s) => s[1])) + 300)]
}

export function tickStep(length: number): number {
  return [500, 1000, 2000, 5000, 10000, 30000].find((step) => length / step <= 8) ?? 60000
}
