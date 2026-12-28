import { appearanceStarts, playbackScene, resolveScene } from '../shared/time'
// Where things are at a given time. Pure numbers, no canvas. The same scene and time always give the same answer.
import type { AssetItem, Ease, Issue, ResolvedEffect as Effect, Item, Point, ResolvedScene as Scene, Scene as Source, ResolvedScreenEffect as ScreenEffect } from '../shared/types'

// 방향은 이동 시작에 바뀌고 다음 지정까지 이어진다. 전체 반전을 바꿔도 구간 사이의 관계는 같다.
export function flipAt(source: Source, item: Pick<AssetItem, 'id' | 'flip'>, ms: number) {
  let at = -Infinity, reverse = false
  for (const e of effectsFor(resolveScene(source), item.id)) {
    if (e.effect !== '이동' || e.reverse === undefined || e.at.ms > ms || e.at.ms < at) continue
    at = e.at.ms
    reverse = e.reverse
  }
  return item.flip !== reverse
}

export const clamp = (v: number) => Math.max(0, Math.min(1, v))
export const smooth = (v: number) => v * v * (3 - 2 * v)
export const rad = (deg: number) => deg * Math.PI / 180

export function curve(t: number, ease?: Ease) {
  if (ease === '가속') return t * t * t
  if (ease === '감속') return 1 - (1 - t) ** 3
  return ease === '부드럽게' ? smooth(t) : t
}

// Fixed noise in 0..1 for a seed and two counters.
export function noise(seed: number, a: number, b = 0) {
  let h = Math.imul(seed + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(a + 1, 0xc2b2ae35) ^ Math.imul(b + 1, 0x27d4eb2f)
  h = Math.imul(h ^ h >>> 15, 0x2c1b3c6d)
  h = Math.imul(h ^ h >>> 12, 0x297a2d39)
  return ((h ^ h >>> 15) >>> 0) / 2 ** 32
}

export function screen<K extends ScreenEffect['effect']>(scene: Scene, kind: K, ms?: number) {
  return scene.effects.filter((e): e is Extract<ScreenEffect, { effect: K }> => e.effect === kind && (ms === undefined || !('cut' in e) || e.cut === undefined || ms < e.cut))
}

// 시간 연결을 푼 씬 안에서는 프레임마다 같은 이펙트를 다시 찾지 않는다.
const indexed = new WeakMap<Scene, Map<string, Effect[]>>()
export function effectsFor(scene: Scene, item: string) {
  let byItem = indexed.get(scene)
  if (!byItem) {
    byItem = new Map()
    for (const e of scene.effects) {
      const group = byItem.get(e.item)
      if (group) group.push(e)
      else byItem.set(e.item, [e])
    }
    indexed.set(scene, byItem)
  }
  return byItem.get(item) ?? []
}

// Playback time that passed for items since `from`, with 히트스톱 and 슬로 모션 taken out.
// Items that start later are not pushed back. Only what is already under way takes longer.
export function elapsed(source: Source, from: number, ms: number) {
  const scene = resolveScene(source)
  if (ms <= from) return ms - from
  const slow = effectsFor(scene, '').filter(e => (e.effect === '히트스톱' || e.effect === '슬로 모션') && e.at.ms < ms && e.at.ms + e.ms > from)
  if (!slow.length) return ms - from
  const cuts = [from, ms, ...slow.flatMap(e => [e.at.ms, e.at.ms + e.ms])].filter(t => t >= from && t <= ms).sort((a, b) => a - b)
  let sum = 0
  for (let i = 1; i < cuts.length; i++) {
    const rates = slow.filter(e => e.at.ms <= cuts[i - 1] && e.at.ms + e.ms >= cuts[i]).map(e => e.effect === '슬로 모션' ? e.rate : 0)
    sum += (cuts[i] - cuts[i - 1]) * Math.min(1, ...rates)
  }
  return sum
}

// 재생 시간이 이동 길이에 처음 닿는 밀리초. 멈춤 구간에서도 elapsed는 줄지 않는다.
export function moveTiming(scene: Scene, e: Effect) {
  const start = e.at.ms
  let lo = start + e.ms
  if (elapsed(scene, start, lo) >= e.ms) return { ms: lo }
  let hi = lo
  for (const p of effectsFor(scene, '')) {
    if (p.effect === '히트스톱' || p.effect === '슬로 모션') hi += p.ms
  }
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    if (elapsed(scene, start, mid) >= e.ms) hi = mid
    else lo = mid
  }
  if (hi <= scene.ms) return { ms: hi }
  const seconds = (ms: number) => (ms / 1000).toFixed(ms % 10 ? 3 : 2)
  return { ms: hi, message: `도착 ${seconds(hi)}초 · 씬보다 ${seconds(hi - scene.ms)}초 늦음` }
}

export interface IssueNames {
  items: Map<string, string>
  effects: Map<string, string>
  markers: Map<string, string>
}

export function checkTiming(source: Source, scene = playbackScene(source), names?: IssueNames, seen?: Map<string, number>): Issue[] {
  const label = (id: string) => names?.effects.get(id) ?? id
  const issues: Issue[] = []
  function warn(id: string, ms: number, message: string) {
    issues.push({ scene: scene.id, ms, kind: '시각', items: [id], boxes: [], message: label(id) + ' · ' + message })
  }
  const starts = appearanceStarts(resolveScene(source))
  for (const item of scene.items) {
    const start = starts.get(item.id)
    if (start === undefined || start < scene.ms) continue
    const from = 'asset' in item && seen ? seen.get(item.id) : Math.max(0, item.from ?? 0)
    if (from === undefined || from >= Math.min(scene.ms, item.to ?? Infinity)) continue
    const what = 'line' in item ? '잘린 뒤에 시작하는 선이' : '리빌이 잘려 그림이'
    const when = from ? from + 'ms부터' : '처음부터'
    issues.push({ scene: scene.id, ms: from, kind: '시각', items: [item.id], boxes: [],
      message: (names?.items.get(item.id) ?? item.id) + ` · ${what} ${when} 보입니다. 씬을 늘렸다 다시 줄이세요.` })
  }
  const pauses = scene.effects.filter(e => e.effect === '히트스톱' || e.effect === '슬로 모션')
  pauses.sort((a, b) => a.at.ms - b.at.ms)
  let latest: Effect | undefined
  for (const e of pauses) {
    if (latest && e.at.ms < latest.at.ms + latest.ms) warn(e.id, e.at.ms, label(latest.id) + '와 시간 조절 구간이 겹칩니다.')
    if (!latest || e.at.ms + e.ms > latest.at.ms + latest.ms) latest = e
  }
  const late = new Set<string>()
  for (const e of scene.effects) {
    if (e.effect !== '이동' || (!e.by[0] && !e.by[1])) continue
    if (!pauses.length || elapsed(scene, e.at.ms, scene.ms) >= e.ms) continue
    const { ms, message } = moveTiming(scene, e)
    if (!message) continue
    const item = scene.items.find(i => i.id === e.item)
    if (!item || !('asset' in item) || item.background || item.depth !== undefined || item.tile || (item.to ?? scene.ms) < scene.ms) continue
    // 화면을 지나 나가는 목표는 제외한다. 따라가는 카메라는 도착 때의 구도를 쓴다.
    const view = viewAt(scene, ms), [ox, oy] = corner(view)
    const [dx, dy] = shift(scene, item.id, ms)
    const x = item.foot[0] + dx - ox, y = item.foot[1] + dy - oy
    if (x < 0 || x >= view.w || y < 0 || y >= view.h) continue
    warn(e.id, e.at.ms, message)
    late.add(e.id)
  }
  function checkEnd(e: Effect, expected: number, marker: string) {
    if (late.has(e.id)) return
    const { ms } = moveTiming(scene, e)
    if (Math.abs(ms - expected) < 1000 / 60) return
    warn(e.id, expected, marker + ' 기준 ' + expected + 'ms와 이동 끝 ' + ms + 'ms가 다릅니다.')
  }
  for (const m of scene.markers ?? []) {
    if (!m.endOf) continue
    const movement = scene.effects.find(e => e.id === m.endOf)
    if (movement) checkEnd(movement, m.ms, names?.markers.get(m.id) ?? m.name)
  }
  const ends = new Map(source.effects.map(e => [e.id, e.until]))
  for (const e of scene.effects) {
    if (e.at.ms < 0) warn(e.id, e.at.ms, '씬 밖에서 시작합니다.')
    const until = ends.get(e.id)
    if (e.effect === '이동' && until && e.at.ms + e.ms <= scene.ms) checkEnd(e, e.at.ms + e.ms, names?.markers.get(until.marker) ?? until.marker)
  }
  return issues
}

export const progress = (scene: Scene, e: Effect, ms: number) => clamp(elapsed(scene, e.at.ms, ms) / e.ms)

export function shift(source: Source, id: string, ms: number): Point {
  const scene = resolveScene(source)
  let dx = 0, dy = 0
  for (const e of effectsFor(scene, id)) {
    if (e.effect !== '이동') continue
    const t = curve(progress(scene, e, ms), e.ease)
    dx += Math.round(t * e.by[0])
    dy += Math.round(t * e.by[1])
  }
  return [dx, dy]
}

function home(item: Item): Point {
  if ('asset' in item) return item.foot
  return 'text' in item ? item.center : item.line[0]
}

export interface View { x: number; y: number; k: number; w: number; h: number }
// The part of the scene on screen. One scene pixel covers k output pixels and k is whole, so pixels never blur or vary in size.
export function viewAt(source: Source, ms: number): View {
  const scene = resolveScene(source)
  let x = 160, y = 90, zoom = 1
  for (const e of screen(scene, '카메라').sort((a, b) => a.at.ms - b.at.ms)) {
    if (ms < e.at.ms) break
    const t = e.ms ? curve(clamp((ms - e.at.ms) / e.ms), e.ease) : 1
    const item = scene.items.find(i => i.id === e.follow)
    let [cx, cy] = e.center ?? (item ? [0, 0] : [x, y])
    if (item) {
      const [hx, hy] = home(item), [dx, dy] = shift(scene, item.id, ms)
      cx += hx + dx
      cy += hy + dy
    }
    x += (cx - x) * t
    y += (cy - y) * t
    zoom *= ((e.zoom ?? zoom) / zoom) ** t
  }
  for (const e of screen(scene, '흔들림', ms)) {
    const t = (ms - e.at.ms) / e.ms
    if (t < 0 || t >= 1) continue
    // A new direction every two frames, dying away.
    const n = Math.floor((ms - e.at.ms) * 60 / 1000 / 2 + 1e-6)
    const power = e.power * (1 - t) ** 2, seed = e.seed ?? 1
    const a = Math.PI * 2 * noise(seed, n)
    x += Math.cos(a) * power
    y += Math.sin(a) * power
  }
  const k = Math.max(1, Math.round(6 * zoom))
  return { x, y, k, w: Math.ceil(1920 / k), h: Math.ceil(1080 / k) }
}

// Scene coordinates of the view's top left corner for a layer at this depth.
export const corner = (v: View, depth = 1): Point =>
  [Math.round((v.x - 160) * depth + 160 - v.w / 2), Math.round((v.y - 90) * depth + 90 - v.h / 2)]

// Screen point (320x180) to scene coordinates and back.
export function toScene(scene: Source, ms: number, [x, y]: Point): Point {
  const v = viewAt(scene, ms), [ox, oy] = corner(v)
  return [Math.round(x * 6 / v.k) + ox, Math.round(y * 6 / v.k) + oy]
}

export function levelAt(e: { at: { ms: number }; ms: number; amount: number; fade?: [number, number] }, ms: number) {
  const t = ms - e.at.ms
  if (t < 0 || t >= e.ms) return 0
  const [rise, fall] = e.fade ?? [0, 0]
  return e.amount * smooth(Math.min(1, rise ? t / rise : 1, fall ? (e.ms - t) / fall : 1))
}
