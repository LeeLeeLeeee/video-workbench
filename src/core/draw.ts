import { drawOrder } from '../shared/background'
import { playbackScene, transitionMs } from '../shared/time'
import type { ResolvedItem, Assets, Box, Issue, LineItem, Motion, Particles, Point, ResolvedScene as Scene, Scene as Source, ResolvedScreenEffect as ScreenEffect, Transition } from '../shared/types'
import { checkTiming, clamp, corner, curve, effectsFor, elapsed, flipAt, noise, progress, rad, screen, shift, smooth as ease, viewAt, type IssueNames, type View } from './motion'
import { INK as ink, hiddenPair, lowContrast, PAD_ALPHA } from './contrast'
import { shade } from './shader'
type AssetItem = Extract<ResolvedItem, { asset: string }>

const S = 6
const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
const ctx2d = (canvas = document.createElement('canvas')) => canvas.getContext('2d', { willReadFrequently: true })!

interface Cut { pixels: ImageData; image: HTMLCanvasElement; left: number; right: number; top: number; bottom: number }
export interface DrawAssets {
  assets: Assets
  images: Map<string, HTMLImageElement>
  cuts: Map<Motion, Cut[]>
  scratch: CanvasRenderingContext2D
  // The scene before it is enlarged, one canvas pixel per scene pixel.
  small: CanvasRenderingContext2D
}

// Measure painted pixels once. Transparent margins must not trigger a clipping warning.
function measure(pixels: ImageData): Cut {
  const { width, height, data } = pixels
  let left = width, top = height, right = 0, bottom = 0
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!data[(y * width + x) * 4 + 3]) continue
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x + 1)
    bottom = Math.max(bottom, y + 1)
  }
  const image = ctx2d()
  image.canvas.width = width
  image.canvas.height = height
  image.putImageData(pixels, 0, 0)
  return { pixels, image: image.canvas, left, top, right, bottom }
}

export async function prepareAssets(assets: Assets): Promise<DrawAssets> {
  const images = new Map<string, HTMLImageElement>()
  const cuts = new Map<Motion, Cut[]>()
  const scratch = ctx2d()
  for (const asset of Object.values(assets)) for (const m of Object.values(asset.motions)) {
    const img = new Image()
    img.src = m.src
    await img.decode()
    images.set(m.src, img)
    scratch.canvas.width = img.width
    scratch.canvas.height = img.height
    scratch.drawImage(img, 0, 0)
    cuts.set(m, m.durations.map((_, i) => measure(scratch.getImageData(i * m.width, 0, m.width, m.height))))
  }
  return { assets, images, cuts, scratch, small: ctx2d() }
}

export function firstCut(m: Motion, cut = 1) {
  return m.loop && cut <= m.durations.length ? cut : 1
}

export function frameAt(m: Motion, ms: number, span = 0, startCut?: number) {
  const total = m.durations.reduce((a, b) => a + b, 0)
  if (m.hold !== undefined && span > total) {
    let left = Math.max(0, Math.min(ms, span - 0.001))
    return m.durations.findIndex((d, i) => (left -= d + (i === m.hold ? span - total : 0)) < 0)
  }
  // 배속과 슬로 모션을 거친 재생 시간에 현재 원본의 앞 컷 길이를 더한다.
  const first = firstCut(m, startCut)
  for (let i = 0; i < first - 1; i++) ms += m.durations[i]
  let time = m.loop ? ms % total : Math.min(ms, total - 1)
  return m.durations.findIndex(d => (time -= d) < 0)
}

interface Style { dx: number; dy: number; reveal: number; show: number; dim: number; line: number; turn: number; tint?: string }
function styleAt(scene: Scene, id: string, ms: number): Style {
  const [dx, dy] = shift(scene, id, ms)
  const s: Style = { dx, dy, reveal: 1, show: 1, dim: 0, line: 1, turn: 0 }
  for (const e of effectsFor(scene, id)) {
    const t = progress(scene, e, ms)
    switch (e.effect) {
      case '리빌':
        s.show = clamp(t * 2.2)
        s.reveal = clamp((t - 0.52) / 0.48)
        break
      case '디더 디졸브': s.show = Math.min(s.show, 1 - ease(t)); break
      case '딤': s.dim = ease(t) * e.amount; break
      case '라인 드로잉': s.line = t; break
      case '회전': s.turn += e.turn * (e.swing ? Math.sin(t * e.swing * 2 * Math.PI) * (1 - t) : curve(t, e.ease))
    }
  }
  return s
}

// Which cut an asset item shows, and where its foot stands.
export function pose(scene: Scene, item: AssetItem, ms: number, a: DrawAssets) {
  const start = item.play?.[0] ?? item.from ?? 0
  const idle = item.play && (ms < start || ms >= item.play[1])
  const asset = a.assets[item.asset]
  let span = 0
  let startCut = idle ? undefined : item.startCut
  let animation = idle ? '기준그림' : item.animation
  let time = idle ? 0 : elapsed(scene, start, ms) * item.speed
  for (const e of effectsFor(scene, item.id)) {
    if (e.effect !== '동작' || ms < e.at.ms) continue
    const passed = asset?.portrait ? ms - e.at.ms : elapsed(scene, e.at.ms, ms)
    if (passed >= e.ms) continue
    span = asset?.portrait ? e.ms * (e.speed ?? 1) : 0
    startCut = undefined
    animation = e.animation
    time = passed * (e.speed ?? 1)
  }
  const motion = a.assets[item.asset]?.motions[animation]
  if (!motion) return
  return { motion, cut: a.cuts.get(motion)![frameAt(motion, time, span, startCut)] }
}

// Paints one cut with its foot point at x, y. Dithering, tint and rotation all keep whole pixels.
function sprite(ctx: CanvasRenderingContext2D, scratch: CanvasRenderingContext2D, cut: Cut, foot: Point,
  x: number, y: number, flip: boolean, scale: number, s: Pick<Style, 'show' | 'reveal' | 'dim' | 'turn' | 'tint'>) {
  const { width, height, data } = cut.pixels
  let image = cut.image, w = width, h = height, [px, py] = foot
  if (s.show !== 1 || s.reveal !== 1 || s.dim || s.turn || s.tint) {
    const copy = new ImageData(new Uint8ClampedArray(data), width)
    const pixels = copy.data
    const tint = s.tint && [1, 3, 5].map(i => parseInt(s.tint!.slice(i, i + 2), 16))
    for (let i = 0; i < width * height; i++) {
      const j = i * 4
      if (!pixels[j + 3]) continue
      const dot = bayer[(i % width & 3) + 4 * (Math.floor(i / width) & 3)] / 16
      if (dot >= s.show) pixels[j + 3] = 0
      if (tint) pixels.set(tint, j)
      if (dot >= s.reveal) pixels.set([35, 43, 68], j)
      if (!s.dim) continue
      pixels[j] += (235 - pixels[j]) * s.dim
      pixels[j + 1] += (219 - pixels[j + 1]) * s.dim
      pixels[j + 2] += (189 - pixels[j + 2]) * s.dim
    }
    let out = copy
    if (s.turn) {
      const reach = Math.ceil(Math.max(...[[0, 0], [w, 0], [0, h], [w, h]].map(([cx, cy]) => Math.hypot(cx - px, cy - py))))
      out = new ImageData(reach * 2, reach * 2)
      const from = new Uint32Array(pixels.buffer), to = new Uint32Array(out.data.buffer)
      const cos = Math.cos(rad(s.turn)), sin = Math.sin(rad(s.turn))
      for (let v = 0; v < reach * 2; v++) for (let u = 0; u < reach * 2; u++) {
        const dx = u + 0.5 - reach, dy = v + 0.5 - reach
        const sx = Math.floor(px + dx * cos + dy * sin), sy = Math.floor(py - dx * sin + dy * cos)
        if (sx >= 0 && sy >= 0 && sx < w && sy < h) to[v * reach * 2 + u] = from[sy * w + sx]
      }
      w = h = reach * 2
      px = py = reach
    }
    image = scratch.canvas
    if (image.width < w) image.width = w
    if (image.height < h) image.height = h
    scratch.putImageData(out, 0, 0)
  }
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(flip ? -scale : scale, scale)
  ctx.drawImage(image, 0, 0, w, h, -px, -py, w, h)
  ctx.restore()
}

type Plot = (x: number, y: number) => void

function dots(plot: Plot, [x, y]: Point, [ex, ey]: Point, share = 1) {
  const steps = Math.max(1, Math.abs(ex - x), Math.abs(ey - y))
  const end = Math.round(steps * share)
  for (let j = 0; j <= end; j++) plot(x + Math.round((ex - x) * j / steps), y + Math.round((ey - y) * j / steps))
}

function drawLine(plot: Plot, points: Point[], share: number) {
  const lengths = points.slice(1).map(([x, y], i) => Math.hypot(x - points[i][0], y - points[i][1]))
  let remain = lengths.reduce((a, b) => a + b, 0) * share
  for (let i = 0; i < lengths.length && remain > 0; i++) {
    dots(plot, points[i], points[i + 1], Math.min(1, remain / (lengths[i] || 1)))
    remain -= lengths[i]
  }
}

function screenLine(points: Point[], s: Style, v: View) {
  const [ox, oy] = corner(v)
  return points.map(([x, y]): Point => [x + s.dx - ox, y + s.dy - oy])
}

export function lineHandles(source: Source, time: number, item: LineItem): Point[] {
  const scene = playbackScene(source), ms = Math.min(time, scene.ms - 1)
  const view = viewAt(scene, ms), zoom = view.k / S
  const points = screenLine(item.line, styleAt(scene, item.id, ms), view)
    .map(([x, y]): Point => [(x + 0.5) * zoom, (y + 0.5) * zoom])
  if (points.length !== 2) return points

  // 반지름 2인 손잡이 사이에 가운데를 잡을 5칸을 남긴다. 실제 선은 그대로 둔다.
  const [[ax, ay], [bx, by]] = points
  const length = Math.hypot(bx - ax, by - ay)
  if (length >= 9) return points
  const extra = (9 - length) / 2
  const dx = length ? (bx - ax) * extra / length : extra
  const dy = length ? (by - ay) * extra / length : 0
  return [[ax - dx, ay - dy], [bx + dx, by + dy]]
}

export const inside = (b: Box, [x, y]: Point): boolean => x >= b.x - 1 && x <= b.x + b.w + 1 && y >= b.y - 1 && y <= b.y + b.h + 1

export function hitItem(source: Source, time: number, boxes: Box[], [x, y]: Point, selected: string, comment = false): string {
  const scene = playbackScene(source), ms = Math.min(time, scene.ms - 1)
  const v = viewAt(scene, ms), k = v.k / S
  const items = new Map(scene.items.map(i => [i.id, i]))
  const point: Point = [Math.round(x), Math.round(y)]
  // 확대해도 그린 칸의 가장자리부터 화면 두 칸까지 잡는다.
  const radius = 2
  const distance = (item: Extract<ResolvedItem, { line: Point[] }>) => {
    const s = styleAt(scene, item.id, ms)
    if (item.id !== selected && s.dim === 1) return Infinity
    const points = screenLine(item.line, s, v)
    let nearest = Infinity
    const measure = (px: number, py: number) => {
      if (px < 0 || py < 0 || px >= v.w || py >= v.h) return
      const dx = Math.max(px * k - x, x - (px + 1) * k, 0)
      const dy = Math.max(py * k - y, y - (py + 1) * k, 0)
      nearest = Math.min(nearest, Math.hypot(dx, dy))
    }
    // 선택한 직선은 양끝을 포개 길이가 0이 돼도 그 한 칸을 잡을 수 있다.
    if (item.id === selected && points.length === 2) dots(measure, points[0], points[1])
    else drawLine(measure, points, item.id === selected ? 1 : s.line)
    return nearest
  }

  // 고른 선은 나타나기 전에도 옮길 수 있다. 나머지는 현재 그린 항목만 앞에서부터 본다.
  const current = items.get(selected)
  if (current && 'line' in current && distance(current) <= radius) return selected
  let line = '', best = Infinity, layer = ''
  for (let i = boxes.length - 1; i >= 0; i--) {
    const box = boxes[i], item = items.get(box.id)
    if (!item) continue
    if ('line' in item) {
      if (item === current) continue
      const d = distance(item)
      if (d > radius || d >= best) continue
      line = item.id
      best = d
      continue
    }
    if (!inside(box, point)) continue
    if (!('asset' in item) || item.depth === undefined) return line || item.id
    // 코멘트는 배경 겹 대신 씬 전체에 붙는다.
    if (!comment && !layer) layer = item.id
  }
  return line || layer
}

function drawParticles(ctx: CanvasRenderingContext2D, scene: Scene, e: Particles & ScreenEffect, ms: number, a: DrawAssets, v: View) {
  const seed = e.seed ?? 1, [ox, oy] = corner(v, e.depth)
  const motion = e.asset ? a.assets[e.asset]?.motions.기준그림 : undefined
  const size = e.size ?? 1
  for (let i = 0; i < e.count; i++) {
    const r = (n: number) => noise(seed, i, n)
    // `full` spreads the births over one lifetime before the start, so the air is already full.
    const born = e.at.ms - (e.full ? e.life : 0) + r(0) * (e.ms + (e.full ? e.life : 0))
    const age = elapsed(scene, born, ms)
    if (ms < e.at.ms || age < 0 || age >= e.life) continue
    const t = age / e.life, sec = age / 1000
    let x = e.area[0] + r(1) * e.area[2], y = e.area[1] + r(2) * e.area[3]
    const heading = rad(e.angle + (r(3) - 0.5) * e.spread), speed = e.speed[0] + r(4) * (e.speed[1] - e.speed[0])
    if (e.to) {
      // Drifts first, then is pulled in.
      const pull = t * t * t
      x += Math.cos(heading) * speed * sec
      y += Math.sin(heading) * speed * sec
      x += (e.to[0] - x) * pull
      y += (e.to[1] - y) * pull
    } else {
      const fall = Math.sin(heading) * speed, g = e.gravity ?? 0
      let time = sec
      if (e.floor !== undefined && g > 0) {
        // Stops where it lands.
        const land = (-fall + Math.sqrt(Math.max(0, fall * fall + 2 * g * (e.floor - y)))) / g
        time = Math.min(sec, land)
      }
      x += Math.cos(heading) * speed * time
      y += fall * time + g * time * time / 2
      if (motion) {
        const cuts = a.cuts.get(motion)!
        const turn = Math.round((r(6) - 0.5) * 2 * (e.spin ?? 0) * time / 15) * 15
        sprite(ctx, a.scratch, cuts[Math.floor(r(5) * cuts.length)], motion.foot, Math.round(x) - ox, Math.round(y) - oy, false, size,
          { show: t > 0.8 ? (1 - t) * 5 : 1, reveal: 1, dim: 0, turn })
        continue
      }
    }
    ctx.fillStyle = e.colors[Math.floor(r(5) * e.colors.length)]
    const side = t > 0.7 ? Math.max(1, size - 1) : size
    ctx.fillRect(Math.round(x) - ox, Math.round(y) - oy, side, side)
  }
}

function drawSpeedLines(ctx: CanvasRenderingContext2D, e: Extract<ScreenEffect, { effect: '스피드 라인' }>, ms: number, v: View) {
  const plot: Plot = (x, y) => ctx.fillRect(x, y, 1, 1)
  const seed = e.seed ?? 1, passed = ms - e.at.ms
  ctx.fillStyle = e.color
  // Lines burst from a point and jump every two frames, or stream along one angle.
  if (e.center) {
    const [ox, oy] = corner(v), x = e.center[0] - ox, y = e.center[1] - oy
    const n = Math.floor(passed * 60 / 1000 / 2 + 1e-6), far = Math.hypot(v.w, v.h)
    for (let i = 0; i < e.count; i++) {
      const angle = 2 * Math.PI * (i + noise(seed, i, n)) / e.count, from = (e.inner ?? 50) * (1 + 0.5 * noise(seed + 1, i, n))
      const wide = 0.012 * (0.4 + noise(seed + 2, i, n))
      const end = Math.min(far, from + e.length * (0.5 + noise(seed + 3, i, n)))
      const reach = Math.ceil(end * wide)
      // A wedge that widens outward.
      for (let k = -reach; k <= reach; k++) {
        const a = angle + k * wide / Math.max(1, reach), near = from + (end - from) * Math.abs(k) / (reach + 1)
        dots(plot, [Math.round(x + Math.cos(a) * near), Math.round(y + Math.sin(a) * near)], [Math.round(x + Math.cos(a) * end), Math.round(y + Math.sin(a) * end)])
      }
    }
    return
  }
  const dir = rad(e.angle ?? 0), cos = Math.cos(dir), sin = Math.sin(dir)
  const span = Math.hypot(v.w, v.h) + e.length * 1.5
  for (let i = 0; i < e.count; i++) {
    const length = e.length * (0.5 + noise(seed, i, 1)), speed = 0.9 + noise(seed, i, 2) * 0.9
    const u = (noise(seed, i, 3) * span + passed * speed) % span - span / 2, side = (noise(seed, i, 4) - 0.5) * (Math.abs(cos) * v.h + Math.abs(sin) * v.w)
    const x = v.w / 2 + cos * u - sin * side, y = v.h / 2 + sin * u + cos * side
    const thick = noise(seed, i, 5) > 0.75 ? 2 : 1
    for (let k = 0; k < thick; k++) {
      const kx = Math.round(-sin * k), ky = Math.round(cos * k)
      dots(plot, [Math.round(x) + kx, Math.round(y) + ky], [Math.round(x + cos * length) + kx, Math.round(y + sin * length) + ky])
    }
  }
}

// Preview and inspection share positioning, including the moving foot and per-cut bounds.
// Boxes are in 320x180 screen units whatever the camera does. Without `ctx` nothing is painted.
export function wrapText(text: string, measure: (s: string) => number, width: number): string[] {
  const rows: string[] = []
  for (const paragraph of text.split('\n')) {
    let row = ''
    for (const char of paragraph) {
      if (row && measure(row + char) > width) {
        rows.push(row.trimEnd())
        row = ''
      }
      if (row || char.trim()) row += char
    }
    rows.push(row)
  }
  return rows
}

// 방은 선택과 저장에는 한 항목이다. 그릴 때만 담과 소품 사이에 인물을 끼운다.
export function roomOrder(items: ResolvedItem[], scene: Scene, assets: Assets, v: View, ms: number) {
  if (!items.some(i => 'asset' in i && i.background && assets[i.asset]?.room && ms >= (i.from ?? 0) && ms < (i.to ?? Infinity))) return items
  const back: ResolvedItem[] = [], front: ResolvedItem[] = [], overlay: ResolvedItem[] = []
  const middle: { item: ResolvedItem; y: number }[] = []
  // 겹 빠르기는 화면 가운데를 따른다. 왼쪽 위를 쓰면 제자리에서 확대해도 먼 겹이 옆으로 밀린다.
  const origin = corner({ ...v, w: 320, h: 180 })
  let sorted = false
  for (const item of items) {
    if (!('asset' in item)) { overlay.push(item); continue }
    const asset = assets[item.asset]
    if (!item.background) {
      if (asset?.portrait) overlay.push(item)
      else middle.push({ item, y: item.foot[1] + shift(scene, item.id, ms)[1] })
      continue
    }
    if (!asset?.room) {
      const group = asset?.layers?.find(l => l.id === item.animation)?.front ? front : back
      group.push(item)
      continue
    }
    back.push(item)
    if (ms < (item.from ?? 0) || ms >= (item.to ?? Infinity)) continue
    const delta = shift(scene, item.id, ms)
    for (const { file, at, speed, repeat, plane } of asset.room.layers) {
      const position = (i: number) => {
        const x = at[i] + (1 - speed) * (origin[i] - item.foot[i] - delta[i])
        return item.foot[i] + Math.sign(x) * Math.round(Math.abs(x))
      }
      const layer: AssetItem = { ...item, animation: file, foot: [position(0), position(1)], tile: repeat === 'x' }
      if (plane === 'back') back.push(layer)
      else if (plane === 'front') front.push(layer)
      else {
        sorted = true
        middle.push({ item: layer, y: plane + item.foot[1] + delta[1] })
      }
    }
  }
  if (sorted) middle.sort((a, b) => a.y - b.y)
  return [...back, ...middle.map(m => m.item), ...front, ...overlay]
}

interface Stroke { points: Point[]; share: number; k: number }
interface ContrastSample { id: string; dim: number; lines: Box[]; stroke?: Stroke }

function layout(scene: Scene, ms: number, a: DrawAssets, v: View, measureText: CanvasRenderingContext2D,
  paint?: { sample?: ContrastSample; small: CanvasRenderingContext2D; text(draw: (ctx: CanvasRenderingContext2D) => void): void }) {
  const boxes: Box[] = [], small = paint?.small
  const push = (id: string, x: number, y: number, w: number, h: number) => {
    const k = v.k / 6
    boxes.push({ id, x: x * k, y: y * k, w: w * k, h: h * k })
  }
  const extras = small ? scene.effects.filter((e): e is Extract<ScreenEffect, { effect: '입자' | '스피드 라인' }> =>
    ms >= e.at.ms && (!('cut' in e) || e.cut === undefined || ms < e.cut) && (e.effect === '입자' || (e.effect === '스피드 라인' && ms < e.at.ms + e.ms))) : []
  const drawExtras = (behind?: string) => {
    for (const e of extras) {
      if (e.behind !== behind) continue
      if (e.effect === '입자') drawParticles(small!, scene, e, ms, a, v)
      else drawSpeedLines(small!, e, ms, v)
    }
  }
  const items = drawOrder(scene.items, a.assets)
  for (const item of small ? roomOrder(items, scene, a.assets, v, ms) : items) {
    const { id } = item
    const room = 'asset' in item && item.background && a.assets[item.asset]?.room
    const part = room && item.animation !== '기준그림'
    if (!part) drawExtras(id)
    if (ms < (item.from ?? 0) || ms >= (item.to ?? Infinity)) continue
    const s = styleAt(scene, id, ms)
    if (!s.show || !s.line) continue
    if ('asset' in item) {
      const [ox, oy] = corner(v, item.depth)
      if (room && !part) {
        push(id, item.foot[0] + s.dx - ox, item.foot[1] + s.dy - oy, ...room.size)
        continue
      }
      if (small && !part) drawGhosts(small, scene, item, ms, a, ox, oy)
      const now = pose(scene, item, ms, a)
      if (!now?.cut.right) continue
      const { motion: { foot, width }, cut } = now
      const k = item.scale, x = item.foot[0] + s.dx - ox, y = item.foot[1] + s.dy - oy
      // 선택 테두리에는 그림 전체, 검수에는 표정에 필요한 부분만 쓴다.
      const face = !paint && a.assets[item.asset]?.portrait?.face
      const [l, t, r, b] = face ? [face[0], face[1], face[0] + face[2], face[1] + face[3]] : [cut.left, cut.top, cut.right, cut.bottom]
      const flip = flipAt(scene, item, ms)
      const xs = flip ? [foot[0] - r, foot[0] - l] : [l - foot[0], r - foot[0]]
      const ys = [t - foot[1], b - foot[1]]
      if (part && (y >= v.h || y + cut.bottom <= 0 || !item.tile && (x >= v.w || x + width <= 0))) continue
      if (!part && item.tile) push(id, 0, y + ys[0] * k, v.w, (ys[1] - ys[0]) * k)
      else if (!part && s.turn) {
        const cos = Math.cos(rad(s.turn)) * k, sin = Math.sin(rad(s.turn)) * k * (flip ? -1 : 1)
        const cx = xs.flatMap(u => ys.map(w => u * cos - w * sin)), cy = xs.flatMap(u => ys.map(w => u * sin + w * cos))
        const left = Math.floor(Math.min(...cx)), top = Math.floor(Math.min(...cy))
        push(id, x + left, y + top, Math.ceil(Math.max(...cx)) - left, Math.ceil(Math.max(...cy)) - top)
      } else if (!part) push(id, x + xs[0] * k, y + ys[0] * k, (xs[1] - xs[0]) * k, (ys[1] - ys[0]) * k)
      if (!small) continue
      const step = Math.max(1, Math.round(width * k))
      const first = item.tile ? x - Math.ceil((x + step) / step) * step : x
      for (let at = first; at === first || (item.tile && at < v.w + step); at += step) {
        sprite(small, a.scratch, cut, foot, at, y, flip, k, s)
      }
      continue
    }
    const color = item.color ?? ink
    if ('text' in item) {
      // Text stays sharp on top of the pixels and does not follow the camera.
      measureText.font = '700 ' + item.size * S + 'px "Apple SD Gothic Neo", sans-serif'
      const cx = item.center[0] + s.dx, cy = item.center[1] + s.dy
      const lines = item.wrap ? wrapText(item.text, s => measureText.measureText(s).width, item.wrap * S) : item.text.split('\n')
      const metrics = lines.map(s => measureText.measureText(s))
      const step = Math.round(item.size * 1.5)
      const w = Math.ceil(Math.max(...metrics.map(t => t.width)) / S)
      const h = (lines.length - 1) * step + Math.ceil(Math.max(...metrics.map(t => t.actualBoundingBoxAscent + t.actualBoundingBoxDescent)) / S)
      // 겹침과 화면 밖 검수는 받침과 테두리까지 포함한다. 대비는 글자 자리만 잰다.
      const border = item.edge?.kind === '테두리' ? Math.ceil(item.size * .12) : 0
      const px = item.edge?.kind === '받침' ? 5 : border, py = item.edge?.kind === '받침' ? 4 : border
      const box = { id, x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h }
      boxes.push(!paint && item.edge ? { id, x: box.x - px, y: box.y - py, w: w + px * 2, h: h + py * 2 } : box)
      if (paint?.sample?.id === id) {
        paint.sample.dim = s.dim
        paint.sample.lines = metrics.map((t, i) => {
          const y = cy + (i - (lines.length - 1) / 2) * step
          const h = Math.ceil((t.actualBoundingBoxAscent + t.actualBoundingBoxDescent) / S)
          return { id, x: Math.round(cx - t.width / S / 2), y: Math.round(y - h / 2), w: Math.ceil(t.width / S), h }
        })
        continue
      }
      paint?.text(ctx => {
        ctx.font = '700 ' + item.size * S + 'px "Apple SD Gothic Neo", sans-serif'
        const edge = item.edge
        if (edge?.kind === '받침') {
          ctx.fillStyle = edge.color
          ctx.globalAlpha = PAD_ALPHA * (1 - s.dim)
          ctx.fillRect(Math.round((cx - w / 2 - px) * S), Math.round((cy - h / 2 - py) * S), (w + 2 * px) * S, (h + 2 * py) * S)
        }
        if (edge?.kind === '테두리') {
          ctx.strokeStyle = edge.color
          ctx.lineJoin = 'round'
          ctx.lineWidth = item.size * S * .24
        }
        ctx.fillStyle = color
        ctx.globalAlpha = 1 - s.dim
        metrics.forEach((t, i) => {
          const y = cy + (i - (lines.length - 1) / 2) * step
          const left = Math.round(cx * S - t.width / 2)
          const base = Math.round(y * S + (t.actualBoundingBoxAscent - t.actualBoundingBoxDescent) / 2)
          if (edge?.kind === '테두리') ctx.strokeText(lines[i]!, left, base)
          ctx.fillText(lines[i]!, left, base)
        })
        ctx.globalAlpha = 1
      })
    } else {
      const line = screenLine(item.line, s, v)
      const xs = line.map(p => p[0]), ys = line.map(p => p[1])
      push(id, Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs) + 1, Math.max(...ys) - Math.min(...ys) + 1)
      if (!small) continue
      if (paint?.sample?.id === id) {
        paint.sample.dim = s.dim
        paint.sample.stroke = { points: line, share: s.line, k: v.k }
        continue
      }
      small.fillStyle = color
      small.globalAlpha = 1 - s.dim
      drawLine((x, y) => small.fillRect(x, y, 1, 1), line, s.line)
      small.globalAlpha = 1
    }
  }
  drawExtras()
  return boxes
}

function drawGhosts(ctx: CanvasRenderingContext2D, scene: Scene, item: AssetItem, ms: number, a: DrawAssets, ox: number, oy: number) {
  for (const e of effectsFor(scene, item.id)) {
    if (e.effect !== '잔상' || ms < e.at.ms || ms >= e.at.ms + e.ms) continue
    for (let i = e.count; i > 0; i--) {
      const then = ms - i * e.gap
      if (then < e.at.ms) continue
      const past = pose(scene, item, then, a)
      if (!past) continue
      const s = styleAt(scene, item.id, then)
      sprite(ctx, a.scratch, past.cut, past.motion.foot, item.foot[0] + s.dx - ox, item.foot[1] + s.dy - oy, flipAt(scene, item, then), item.scale,
        { show: 1 - i / (e.count + 1), reveal: 1, dim: 0, turn: s.turn, tint: e.color })
    }
  }
}

export function drawFrame(canvas: HTMLCanvasElement, source: Source, ms: number,
  a: DrawAssets, transition: Transition = '컷', sample?: ContrastSample): Box[] {
  const scene = playbackScene(source)
  if (canvas.width !== 1920) canvas.width = 1920
  if (canvas.height !== 1080) canvas.height = 1080
  const ctx = ctx2d(canvas)
  ctx.imageSmoothingEnabled = false
  const v = viewAt(scene, ms), { small } = a
  // Setting the size also clears it.
  small.canvas.width = v.w
  small.canvas.height = v.h
  small.imageSmoothingEnabled = false
  small.fillStyle = scene.background?.startsWith('#') ? scene.background : '#f1e4c6'
  small.fillRect(0, 0, v.w, v.h)
  const src = scene.background && a.assets[scene.background]?.motions.기준그림.src
  const bg = src && a.images.get(src)
  const [ox, oy] = corner(v)
  if (bg) small.drawImage(bg, -ox, -oy, 320, 180)
  const enlarge = (picture: HTMLCanvasElement) => ctx.drawImage(picture, 0, 0, v.w * v.k, v.h * v.k)
  // A shader needs the whole picture first, so then text goes on last. Otherwise text keeps its place in the order.
  const plain = scene.effects.every(e => e.item !== '')
  const texts: ((ctx: CanvasRenderingContext2D) => void)[] = []
  const boxes = layout(scene, ms, a, v, ctx, { small, sample, text(draw) {
    if (!plain) return void texts.push(draw)
    enlarge(small.canvas)
    small.clearRect(0, 0, v.w, v.h)
    draw(ctx)
  } })
  enlarge(shade(small.canvas, scene, ms, v))
  for (const draw of texts) draw(ctx)
  const t = clamp(1 - (scene.ms - ms) / transitionMs(scene.ms))
  if (transition === '컷' || !t) return boxes
  ctx.fillStyle = ink
  if (transition === '페이드') {
    ctx.globalAlpha = t
    ctx.fillRect(0, 0, 1920, 1080)
    ctx.globalAlpha = 1
  } else {
    for (let y = 0; y < 180; y++) for (let x = 0; x < 320; x++) {
      if (bayer[x % 4 + y % 4 * 4] < t * 16) ctx.fillRect(x * S, y * S, S, S)
    }
  }
  return boxes
}

// 한 시각의 배경은 한 번만 그려 후보 색 모두에 쓴다.
function finish<T>(steps: Generator<void, T>): T {
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}

export function contrastAt(...args: Parameters<typeof contrastSteps>) {
  return finish(contrastSteps(...args))
}

// 선을 뺀 화면에서 실제 그린 점의 가운데만 읽는다. 안 그린 부분과 화면 밖은 분모에만 넣는다.
function strokePixels(ctx: CanvasRenderingContext2D, box: Box, { points, share, k }: Stroke) {
  const x = Math.max(0, Math.round(box.x * S)), y = Math.max(0, Math.round(box.y * S))
  const w = Math.min(ctx.canvas.width, Math.round((box.x + box.w) * S)) - x
  const h = Math.min(ctx.canvas.height, Math.round((box.y + box.h) * S)) - y
  if (w <= 0 || h <= 0) return
  const { data } = ctx.getImageData(x, y, w, h)
  const pixels: number[] = []
  let total = 0
  drawLine(() => total++, points, 1)
  drawLine((px, py) => {
    const u = px * k + Math.floor(k / 2) - x, v = py * k + Math.floor(k / 2) - y
    if (u < 0 || v < 0 || u >= w || v >= h) return
    const offset = (v * w + u) * 4
    pixels.push(data[offset], data[offset + 1], data[offset + 2], 255)
  }, points, share)
  if (pixels.length) return { pixels: new Uint8ClampedArray(pixels), visible: pixels.length / 4 / total }
}

export function* contrastSteps(source: Source, id: string, a: DrawAssets, choices: Parameters<typeof lowContrast>[0][]) {
  const worst = choices.map(() => ({ share: 0, hidden: false, ms: 0, box: undefined as Box | undefined }))
  const scene = playbackScene(source)
  const item = scene.items.find(i => i.id === id)
  if (!item || 'asset' in item) return worst
  const checks = choices.map(c => lowContrast(c))
  const dims = effectsFor(scene, id).filter(e => e.effect === '딤')
  if (!checks.some(Boolean) && !dims.length) return worst
  const ctx = ctx2d()
  const end = Math.min(item.to ?? source.ms, source.ms)
  // 짧은 라인 드로잉은 첫 표본에서 아직 한 점도 그리지 않았을 수 있다.
  const last = 'line' in item ? (Math.ceil(end * 60 / 1000) - 1) * 1000 / 60 : -1
  for (let ms = Math.max(0, item.from ?? 0); ms < end; ms = ms < last ? Math.min(ms + 250, last) : ms + 250) {
    yield
    const sample: ContrastSample = { id, dim: 0, lines: [] }
    const box = drawFrame(ctx.canvas, scene, ms, a, '컷', sample).find(b => b.id === id)
    if (!box || sample.dim === 1) continue
    const fading = dims.some(e => {
      const t = progress(scene, e, ms)
      return t > 0 && t < 1
    })
    const current = sample.dim && !fading ? choices.map(c => lowContrast(c, sample.dim)) : checks
    if ('line' in item) {
      const stroke = sample.stroke && strokePixels(ctx, box, sample.stroke)
      if (!stroke) continue
      current.forEach((check, i) => {
        if (!check) return
        const share = check(stroke.pixels) * stroke.visible
        if (share > worst[i].share) Object.assign(worst[i], { share, hidden: share > .75, ms, box })
      })
      if (worst.every(row => row.hidden)) return worst
      continue
    }
    const areas = choices.map(() => ({ bad: 0, pair: false }))
    let total = 0
    for (const line of sample.lines) {
      const x = Math.max(0, line.x), y = Math.max(0, line.y)
      const w = (Math.min(320, line.x + line.w) - x) * S, h = (Math.min(180, line.y + line.h) - y) * S
      if (w <= 0 || h <= 0) continue
      const { data } = ctx.getImageData(x * S, y * S, w, h)
      total += w * h
      current.forEach((check, i) => {
        if (!check) return
        const columns = new Uint32Array(w)
        areas[i].bad += check(data, columns) * w * h
        areas[i].pair ||= hiddenPair(columns, h, item.size * 2 * S)
      })
    }
    if (!total) continue
    areas.forEach(({ bad, pair }, i) => {
      const share = bad / total
      const hidden = pair || share > .25
      const previous = worst[i]
      if (hidden && (!previous.hidden || share > previous.share)) Object.assign(previous, { hidden, ms, box })
      previous.share = Math.max(previous.share, share)
    })
  }
  return worst
}

export function guideOffset(source: Source, ms: number, a: DrawAssets, id: string): Point {
  const scene = playbackScene(source), view = viewAt(scene, ms)
  const skip = new Set(scene.items.filter(i => 'line' in i || ('asset' in i && i.depth !== undefined)).map(i => i.id))
  const boxes = layout(scene, ms, a, view, ctx2d()).filter(b => !skip.has(b.id))
  const box = boxes.find(b => b.id === id)
  if (!box || boxes.length === 1) return [0, 0]
  const [dx, dy] = freeOffset(box, boxes.filter(b => b !== box))
  return [Math.round(dx * S / view.k), Math.round(dy * S / view.k)]
}

// 안내에서 새로 놓을 때만 화면 안의 각 자리를 비교한다. 같은 면적이면 원래 높이와 위치를 우선한다.
export function freeOffset(box: Box, others: Box[]): Point {
  let best: Point = [0, 0], area = Infinity, distance = Infinity
  for (let y = 0; y <= Math.max(0, 180 - box.h); y++) {
    for (let x = 0; x <= Math.max(0, 320 - box.w); x++) {
      let overlap = 0
      for (const b of others) {
        const w = Math.min(x + box.w, b.x + b.w) - Math.max(x, b.x)
        const h = Math.min(y + box.h, b.y + b.h) - Math.max(y, b.y)
        if (w > 0 && h > 0) overlap += w * h
      }
      const dx = x - box.x, dy = y - box.y, cost = dx * dx + 4 * dy * dy
      if (overlap > area || (overlap === area && cost >= distance)) continue
      best = [dx, dy]
      area = overlap
      distance = cost
    }
  }
  return best
}

export function checkScene(source: Source, a: DrawAssets): Issue[] {
  return finish(checkSceneSteps(source, a))
}

export function* checkSceneSteps(source: Source, a: DrawAssets, names?: IssueNames) {
  const scene = playbackScene(source)
  const issues = new Map<string, Issue>()
  const ctx = ctx2d()
  // Lines and background layers are meant to touch other things.
  const lines = new Set(scene.items.filter(i => 'line' in i).map(i => i.id))
  const layers = new Set(scene.items.filter(i => 'asset' in i && i.depth !== undefined).map(i => i.id))
  // 카메라 구도와 관계없이 자막은 화면에 고정된다.
  const captions = new Set(scene.items.filter(i => 'text' in i).map(i => i.id))
  // 옛 씬에 앞선 리빌이나 사라지는 효과가 남아 있으면 실제로 보인 첫 프레임만 알린다.
  const seen = source.effects.length > scene.effects.length ? new Map<string, number>() : undefined
  const readable = new Set<string>()
  const clipped = new Map<string, { ms: number; box: Box }>()
  const onScreen = (b: Box) => b.x < 320 && b.x + b.w > 0 && b.y < 180 && b.y + b.h > 0
  const framed = screen(scene, '카메라').length > 0
  function warn(kind: Issue['kind'], ms: number, boxes: Box[], items = boxes.map(b => b.id), labels = items.map(id => names?.items.get(id) ?? id)) {
    const key = [kind, ...items].join('/')
    if (issues.has(key)) return
    issues.set(key, { scene: scene.id, ms: Math.round(ms), kind, boxes, items, message: [kind, ...labels].join(' · ') })
  }
  function checkFrame(b: Box, ms: number) {
    const { id } = b
    const fits = b.x >= 0 && b.x + b.w <= 320 && b.y >= 0 && b.y + b.h <= 180
    const caption = captions.has(id)
    if (!caption && !framed && !fits) warn('화면 밖', ms, [b])
    if (!caption) return
    if (fits) {
      readable.add(id)
      clipped.delete(id)
      return
    }
    // 들어오거나 나가는 동안은 기다린다. 잘린 채 멈추면 처음 잘린 프레임으로 안내한다.
    const first = clipped.get(id) ?? { ms, box: b }
    clipped.set(id, first)
    if (!onScreen(b)) return
    const moving = effectsFor(scene, id).some(e => e.effect === '이동' && ms >= e.at.ms && progress(scene, e, ms) < 1)
    if (!moving) warn('화면 밖', first.ms, [first.box])
  }
  if (scene.background && !scene.background.startsWith('#') && !a.assets[scene.background]) warn('없는 에셋', 0, [], [scene.background], [scene.background])
  for (const i of scene.items) {
    if (!('asset' in i)) {
      const [low] = yield* contrastSteps(scene, i.id, a, [i])
      if (low.box && low.hidden) warn('묻힘', low.ms, [low.box])
    }
    if (!('asset' in i) || (i.from ?? 0) >= scene.ms) continue
    const motion = a.assets[i.asset]?.motions[i.animation]
    if (!motion) warn('없는 에셋', i.from ?? 0, [], [i.id])
    else if (i.startCut && firstCut(motion, i.startCut) !== i.startCut) {
      warn('시작 컷', Math.max(i.from ?? 0, i.play?.[0] ?? 0), [], [i.id],
        [names?.items.get(i.id) ?? i.id, `${i.animation} ${i.startCut}컷을 쓸 수 없어 1컷부터 재생합니다.`])
    }
  }
  for (const e of scene.effects) {
    const item = scene.items.find(i => i.id === e.item)
    const missing = e.effect === '동작' ? item && 'asset' in item && !a.assets[item.asset]?.motions[e.animation]
      : e.effect === '입자' && e.asset && !a.assets[e.asset]
    if (missing) warn('없는 에셋', e.at.ms, [], [e.id], [names?.effects.get(e.id) ?? e.id])
  }
  for (let n = 0; n < Math.round(scene.ms * 60 / 1000); n++) {
    yield
    const ms = n * 1000 / 60
    const boxes = layout(scene, ms, a, viewAt(scene, ms), ctx).filter(b => {
      if (seen && !seen.has(b.id) && onScreen(b)) seen.set(b.id, Math.round(ms))
      return !layers.has(b.id)
    })
    if (!layers.size && !boxes.some(onScreen)) warn('빈 화면', ms, [])
    for (const [idx, b] of boxes.entries()) {
      checkFrame(b, ms)
      if (lines.has(b.id)) continue
      for (const c of boxes.slice(idx + 1)) {
        if (lines.has(c.id) || b.x >= c.x+c.w || c.x >= b.x+b.w || b.y >= c.y+c.h || c.y >= b.y+b.h) continue
        if (scene.allowOverlap?.some(pair => pair.includes(b.id) && pair.includes(c.id))) continue
        warn('겹침', ms, [b, c])
      }
    }
  }
  // 한 번도 온전히 읽을 수 없었던 자막은 이동 중이었어도 알린다.
  for (const [id, first] of clipped) {
    if (!readable.has(id)) warn('화면 밖', first.ms, [first.box])
  }
  return [...checkTiming(source, scene, names, seen), ...issues.values()]
}
