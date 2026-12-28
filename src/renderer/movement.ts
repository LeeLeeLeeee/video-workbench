import { corner, elapsed, moveTiming, shift, viewAt } from '../core/motion'
import { playbackScene, resolveScene } from '../shared/time'
import type { Assets, AssetItem, Effect, Point, ResolvedEffect, Scene } from '../shared/types'
import { nextId } from './model'
import { FRAME, moveMarkers, shiftAt } from './timing'

export type Move = Extract<ResolvedEffect, { effect: '이동' }>

export function movesFor(scene: Scene, item: string) {
  return resolveScene(scene).effects.filter((e): e is Move => e.effect === '이동' && e.item === item)
    .sort((a, b) => a.at.ms - b.at.ms)
}

// 새 이동은 첫 드래그를 마칠 때만 저장한다.
export function newMove(scene: Scene, item: AssetItem, notice?: (message: string) => void): Move | undefined {
  const shown = resolveScene(scene).items.find(i => i.id === item.id)!
  const from = Math.max(0, shown.from ?? 0)
  const to = Math.min(scene.ms, shown.to ?? scene.ms)
  const start = Math.max(from, item.play?.[0] ?? from)
  const end = Math.min(to, item.play?.[1] ?? to)
  if (end - start < FRAME) {
    notice?.(`이동할 시간이 ${Math.max(0, end - start)}ms 남았습니다. 씬을 늘리거나 재생 구간을 조정하세요.`)
    return
  }
  return { id: nextId(scene.effects.map(e => e.id), 'move'), item: item.id, effect: '이동',
    at: { ms: start }, ms: end - start, by: [0, 0] }
}

// 다음 이동이나 표시·재생 구간을 넘지 않도록 실제로 흐르는 시간만 쓴다.
export function chainMove(scene: Scene, item: AssetItem, move: Move, cursor: number, notice: (message: string) => void): Move | undefined {
  const draft = newMove(scene, item, notice)
  if (!draft) return
  const moves = movesFor(scene, item.id)
  const index = moves.findIndex(m => m.id === move.id)
  const next = moves[index + 1]
  const now = playbackScene(scene)
  const start = Math.max(draft.at.ms, moveTiming(now, move).ms, Math.round(cursor))
  if (moves.slice(0, index).some(m => moveTiming(now, m).ms > start)) {
    notice('앞 이동이 아직 끝나지 않았습니다. 이동이 모두 끝난 시각에서 이으세요.')
    return
  }
  const end = Math.min(draft.at.ms + draft.ms, next?.at.ms ?? scene.ms)
  const ms = Math.max(0, Math.floor(elapsed(now, start, end)))
  if (ms < FRAME) {
    const how = end === next?.at.ms ? '다음 이동의 시작을 늦추세요.' : '앞 이동을 줄이거나 씬과 재생 구간을 늘리세요.'
    notice(`이을 시간이 ${ms}ms 남았습니다. ${how}`)
    return
  }
  return { ...draft, at: { ms: start }, ms }
}

// 이동은 상대 거리다. 모서리만 옮길 때는 다음 구간에서 같은 거리를 빼 목적지를 고정한다.
export function dragEnd(scene: Scene, move: Move, by: Point): Scene {
  const edited = setPath(scene, { ...move, by })
  const moves = movesFor(scene, move.item)
  const index = moves.findIndex(m => m.id === move.id)
  const next = moves[index + 1]
  if (index < 0 || !next || moveTiming(playbackScene(scene), move).ms > next.at.ms) return edited
  return setPath(edited, { ...next, by: [next.by[0] + move.by[0] - by[0], next.by[1] + move.by[1] - by[1]] })
}

// 겹친 다른 이동과 히트스톱까지 더해, 이 이동이 실제로 끝나는 시각과 그때까지 움직인 거리.
export function arrival(source: Scene, move: Move): { ms: number; by: Point; ghost: Point; message?: string } {
  const scene = playbackScene(source), start = move.at.ms
  const timing = moveTiming(scene, move)
  const paths = timing.message ? scene : resolveScene(source)
  const others = { ...paths, effects: paths.effects.filter(e => e.id !== move.id) }
  const a = shift(others, move.item, start), b = shift(others, move.item, timing.ms)
  const by: Point = [move.by[0] + b[0] - a[0], move.by[1] + b[1] - a[1]]
  if (!timing.message || (!move.by[0] && !move.by[1])) return { ms: timing.ms, by, ghost: by }
  const last = shift(scene, move.item, scene.ms)
  const ghost: Point = [last[0] - a[0], last[1] - a[1]]
  return { ...timing, by, ghost }
}

// 기존 이동의 마커와 after 연결은 숫자로 덮어쓰지 않는다.
export function setPath(scene: Scene, move: Move): Scene {
  const { id, by, ease } = move
  if (!scene.effects.some(e => e.id === id)) return { ...scene, effects: [...scene.effects, move] }
  return { ...scene, effects: scene.effects.map(e => e.id === id && e.effect === '이동' ? { ...e, by, ease } : e) }
}

export function setFacing(scene: Scene, id: string, reverse?: boolean): Scene {
  return { ...scene, effects: scene.effects.map(e => {
    if (e.id !== id || e.effect !== '이동') return e
    const { reverse: _old, ...move } = e
    return reverse === undefined ? move : { ...move, reverse }
  }) }
}

export function retimeMove(scene: Scene, move: Move, side: 'from' | 'to', time: number): Scene {
  const start = move.at.ms, end = start + move.ms
  const t = Math.max(0, Math.min(scene.ms, Math.round(time / 10) * 10))
  const a = side === 'from' ? Math.max(0, Math.min(end - FRAME, t)) : start
  const b = side === 'to' ? Math.max(a + FRAME, t) : end
  if (a === start && b === end) return scene
  // 도착 마커는 이동의 끝을 따라간다. 거기에 붙은 소리와 효과도 함께 옮겨진다.
  const ends = new Set(scene.markers?.filter(m => m.endOf === move.id).map(m => m.id))
  const next = { ...scene, effects: scene.effects.map((e): Effect => {
    if (e.id !== move.id || e.effect !== '이동') return e
    const at = shiftAt(e.at, a - start)
    if (!e.until) return { ...e, at, ms: b - a }
    if (ends.has(e.until.marker)) return { ...e, at }
    return { ...e, at, until: { ...e.until, plus: (e.until.plus ?? 0) + b - end } }
  }) }
  return ends.size && b !== end ? moveMarkers(next, ends, b - end) : next
}

// 처음 구도를 유지한다. 이미 있는 확대나 다른 시점의 카메라는 그대로 둔다.
export function toggleFollow(scene: Scene, item: AssetItem): Scene {
  const off = scene.effects.some(e => e.effect === '카메라' && e.follow === item.id)
  const effects = scene.effects.flatMap((e): Effect[] => {
    if (e.effect !== '카메라' || !e.follow || (off && e.follow !== item.id)) return [e]
    if (!off && (!('ms' in e.at) || e.at.ms !== 0 || e.ms !== 0)) return [e]
    const target = scene.items.find(i => i.id === e.follow)
    if (!target || !('asset' in target)) return [e]
    const { follow: _follow, ...fixed } = e
    // 카메라가 닿은 때 인물이 있던 자리의 구도를 남긴다.
    const now = resolveScene(scene).effects.find(r => r.id === e.id)!
    const [dx, dy] = shift(scene, target.id, now.at.ms + now.ms)
    const x = target.foot[0] + dx + (e.center?.[0] ?? 0), y = target.foot[1] + dy + (e.center?.[1] ?? 0)
    if (!off) return [{ ...e, follow: item.id, center: [x - item.foot[0], y - item.foot[1]] }]
    if ('ms' in e.at && !e.at.ms && !e.ms && !e.zoom && !e.cut) {
      const rest = viewAt({ ...scene, effects: scene.effects.filter(o => o !== e && o.effect !== '흔들림') }, 0)
      if (x === Math.round(rest.x) && y === Math.round(rest.y)) return []
    }
    return [{ ...fixed, center: [x, y] }]
  })
  if (off || effects.some(e => e.effect === '카메라' && e.follow === item.id)) return { ...scene, effects }
  const view = viewAt({ ...scene, effects: effects.filter(e => e.effect !== '흔들림') }, 0)
  const center: Point = [Math.round(view.x) - item.foot[0], Math.round(view.y) - item.foot[1]]
  return { ...scene, effects: [...effects, { id: nextId(effects.map(e => e.id), 'camera'),
    item: '', effect: '카메라', follow: item.id, center, at: { ms: 0 }, ms: 0 }] }
}

// aixel이 보폭을 보낸 동작에만 한 주기 평균 속도를 제시한다.
export function strideDistance(scene: Scene, item: AssetItem, move: Move, assets: Assets) {
  const motion = assets[item.asset]?.motions[item.animation]
  if (!motion?.strides || !motion.loop || move.ease || move.by[1]) return
  const start = move.at.ms, end = start + move.ms
  if (item.play && (item.play[0] > start || item.play[1] < end)) return
  if (resolveScene(scene).effects.some(e => e.item === item.id && e.id !== move.id &&
    (e.effect === '동작' || e.effect === '이동') && e.at.ms < end && e.at.ms + e.ms > start)) return
  const total = (ns: number[]) => ns.reduce((a, b) => a + b, 0)
  return Math.round(total(motion.strides) * item.scale * item.speed * move.ms / total(motion.durations))
}

// 가로 반복 겹은 세로만 검사한다. 겹의 투명한 부분은 빈 가장자리가 아니다.
export function* cameraGapSteps(source: Scene, assets: Assets): Generator<void, string> {
  if (!source.effects.some(e => e.effect === '카메라')) return ''
  const scene = resolveScene(source)
  const layers = scene.items.filter(i => 'asset' in i).filter(i => i.background !== undefined)
  const flat = scene.background && assets[scene.background]?.motions.기준그림
  if (!layers.length && !flat) return ''
  let worst = 0, message = ''
  for (let frame = 0; frame < Math.round(scene.ms * 60 / 1000); frame++) {
    yield
    const ms = frame * 1000 / 60
    const view = viewAt(scene, ms)
    if (flat) {
      const [x, y] = corner(view)
      const gap = Math.max(-x, x + view.w - 320, -y, y + view.h - 180)
      if (gap > worst) {
        worst = gap
        message = `${scene.background} 배경이 ${gap}px 부족`
      }
    }
    for (const i of layers) {
      if (ms < (i.from ?? 0) || ms >= (i.to ?? Infinity)) continue
      const m = assets[i.asset]?.motions[i.animation]
      if (!m) continue
      const [x, y] = corner(view, i.depth), [dx, dy] = shift(scene, i.id, ms)
      const left = i.foot[0] + dx - Math.round(m.foot[0] * i.scale) - x
      const top = i.foot[1] + dy - Math.round(m.foot[1] * i.scale) - y
      const gaps = [top, view.h - top - Math.round(m.height * i.scale)]
      if (!i.tile) gaps.push(left, view.w - left - Math.round(m.width * i.scale))
      const gap = Math.max(...gaps)
      if (gap <= worst) continue
      worst = gap
      const label = assets[i.asset]?.room?.room ?? `${i.asset} · ${i.animation} 겹`
      message = `${label} ${['위', '아래', '왼쪽', '오른쪽'][gaps.indexOf(gap)]}에 ${gap}px 부족`
    }
  }
  return message
}
