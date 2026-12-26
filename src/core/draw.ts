import type { Assets, Box, Issue, Scene, Transition, Point, Motion, AssetItem } from '../shared/types'

const S = 6
const ink = '#232b44'
const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]
const clamp = (v: number) => Math.max(0, Math.min(1, v))
const ease = (v: number) => v * v * (3 - 2 * v)
const ctx2d = (canvas = document.createElement('canvas')) => canvas.getContext('2d', { willReadFrequently: true })!

interface Cut { pixels: ImageData; left: number; right: number; top: number; bottom: number }
export interface DrawAssets {
  assets: Assets
  images: Map<string, HTMLImageElement>
  cuts: Map<Motion, Cut[]>
  scratch: CanvasRenderingContext2D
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
  return { pixels, left, top, right, bottom }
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
  return { assets, images, cuts, scratch }
}

function frameAt(m: Motion, ms: number) {
  const total = m.durations.reduce((a, b) => a + b, 0)
  let time = m.loop ? ms % total : Math.min(ms, total - 1)
  return m.durations.findIndex(d => (time -= d) < 0)
}

interface Style { dx: number; dy: number; reveal: number; show: number; dim: number; line: number }
function styleAt(scene: Scene, id: string, ms: number): Style {
  const s = { dx: 0, dy: 0, reveal: 1, show: 1, dim: 0, line: 1 }
  for (const e of scene.effects) {
    if (e.item !== id) continue
    const t = clamp((ms - e.at.ms) / e.ms)
    switch (e.effect) {
      case '리빌':
        s.show = clamp(t * 2.2)
        s.reveal = clamp((t - 0.52) / 0.48)
        break
      case '디더 디졸브': s.show = Math.min(s.show, 1 - ease(t)); break
      case '딤': s.dim = ease(t) * e.amount; break
      case '라인 드로잉': s.line = t; break
      case '이동':
        s.dx += Math.round(t * e.by[0])
        s.dy += Math.round(t * e.by[1])
    }
  }
  return s
}

function sprite(ctx: CanvasRenderingContext2D, scratch: CanvasRenderingContext2D, cut: Cut,
  item: AssetItem, s: Style, x: number, y: number) {
  const { width, height, data } = cut.pixels
  if (scratch.canvas.width < width) scratch.canvas.width = width
  if (scratch.canvas.height < height) scratch.canvas.height = height
  if (s.show === 1 && s.reveal === 1 && !s.dim) scratch.putImageData(cut.pixels, 0, 0)
  else {
    const copy = new ImageData(new Uint8ClampedArray(data), width)
    const pixels = copy.data
    for (let i = 0; i < width * height; i++) {
      const j = i * 4
      if (!pixels[j + 3]) continue
      const dot = bayer[(i % width & 3) + 4 * (Math.floor(i / width) & 3)] / 16
      if (dot >= s.show) pixels[j + 3] = 0
      if (dot >= s.reveal) pixels.set([35, 43, 68], j)
      if (!s.dim) continue
      pixels[j] += (235 - pixels[j]) * s.dim
      pixels[j + 1] += (219 - pixels[j + 1]) * s.dim
      pixels[j + 2] += (189 - pixels[j + 2]) * s.dim
    }
    scratch.putImageData(copy, 0, 0)
  }
  ctx.save()
  ctx.translate(x * S, y * S)
  ctx.scale(item.flip ? -1 : 1, 1)
  ctx.drawImage(scratch.canvas, 0, 0, width, height, 0, 0, width * S * item.scale, height * S * item.scale)
  ctx.restore()
}

function drawLine(ctx: CanvasRenderingContext2D, points: Point[], s: Style) {
  const lengths = points.slice(1).map(([x,y], i) => Math.hypot(x - points[i][0], y - points[i][1]))
  let remain = lengths.reduce((a, b) => a + b, 0) * s.line
  for (let i = 0; i < lengths.length && remain > 0; i++) {
    const [x, y] = points[i]
    const dx = points[i + 1][0] - x, dy = points[i + 1][1] - y
    const steps = Math.max(1, Math.abs(dx), Math.abs(dy))
    const end = Math.round(steps * Math.min(1, remain / (lengths[i] || 1)))
    for (let j = 0; j <= end; j++) {
      ctx.fillRect((x + s.dx + Math.round(dx * j / steps)) * S, (y + s.dy + Math.round(dy * j / steps)) * S, S, S)
    }
    remain -= lengths[i]
  }
}

// Preview and inspection share positioning, including the moving foot and per-cut bounds.
function layout(ctx: CanvasRenderingContext2D, scene: Scene, ms: number, a: DrawAssets, paint: boolean) {
  const boxes: Box[] = []
  for (const item of scene.items) {
    const { id } = item
    if (ms < (item.from ?? 0) || ms >= (item.to ?? Infinity)) continue
    const s = styleAt(scene, id, ms)
    if (!s.show || !s.line) continue
    if ('asset' in item) {
      const start = item.play?.[0] ?? item.from ?? 0
      const idle = item.play && (ms < start || ms >= item.play[1])
      const motion = a.assets[item.asset]?.motions[idle ? '기준그림' : item.animation]
      if (!motion) continue
      const index = frameAt(motion, idle ? 0 : (ms - start) * item.speed)
      const cut = a.cuts.get(motion)![index]
      if (!cut.right) continue
      const k = item.scale, sign = item.flip ? -1 : 1
      const x = item.foot[0] + s.dx - sign * motion.foot[0] * k
      const y = item.foot[1] + s.dy - motion.foot[1] * k
      boxes.push({ id, x: x + (item.flip ? -cut.right : cut.left) * k, y: y + cut.top * k,
        w: (cut.right - cut.left) * k, h: (cut.bottom - cut.top) * k })
      if (paint) sprite(ctx, a.scratch, cut, item, s, x, y)
      continue
    }
    ctx.fillStyle = item.color ?? ink
    ctx.globalAlpha = 1 - s.dim
    if ('text' in item) {
      ctx.font = '700 ' + item.size * S + 'px "Apple SD Gothic Neo", sans-serif'
      const cx = item.center[0] + s.dx, cy = item.center[1] + s.dy
      const t = ctx.measureText(item.text)
      const w = Math.ceil(t.width / S)
      const h = Math.ceil((t.actualBoundingBoxAscent + t.actualBoundingBoxDescent) / S)
      boxes.push({ id, x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h })
      if (paint) ctx.fillText(item.text, Math.round(cx * S - t.width / 2), Math.round(cy * S + (t.actualBoundingBoxAscent - t.actualBoundingBoxDescent) / 2))
    } else {
      const xs = item.line.map(p => p[0]), ys = item.line.map(p => p[1])
      boxes.push({ id, x: Math.min(...xs) + s.dx, y: Math.min(...ys) + s.dy,
        w: Math.max(...xs) - Math.min(...xs) + 1, h: Math.max(...ys) - Math.min(...ys) + 1 })
      if (paint) drawLine(ctx, item.line, s)
    }
    ctx.globalAlpha = 1
  }
  return boxes
}

export function drawFrame(canvas: HTMLCanvasElement, scene: Scene, ms: number,
  a: DrawAssets, transition: Transition = '컷'): Box[] {
  if (canvas.width !== 1920) canvas.width = 1920
  if (canvas.height !== 1080) canvas.height = 1080
  const ctx = ctx2d(canvas)
  ctx.imageSmoothingEnabled = false
  const src = scene.background && a.assets[scene.background]?.motions.기준그림.src
  const bg = src && a.images.get(src)
  ctx.fillStyle = '#f1e4c6'
  ctx.fillRect(0, 0, 1920, 1080)
  if (bg) ctx.drawImage(bg, 0, 0, 1920, 1080)
  const boxes = layout(ctx, scene, ms, a, true)
  const t = clamp(1 - (scene.ms - ms) / Math.min(scene.ms, 300))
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

export function checkScene(scene: Scene, a: DrawAssets): Issue[] {
  const issues = new Map<string, Issue>()
  const ctx = ctx2d()
  const lines = new Set(scene.items.filter(i => 'line' in i).map(i => i.id))
  function warn(kind: Issue['kind'], ms: number, boxes: Box[], items = boxes.map(b => b.id)) {
    const key = [kind, ...items].join('/')
    if (issues.has(key)) return
    issues.set(key, { scene: scene.id, ms: Math.round(ms), kind, boxes, items, message: [kind, ...items].join(' · ') })
  }
  if (scene.background && !a.assets[scene.background]) warn('없는 에셋', 0, [], [scene.background])
  for (const i of scene.items) {
    if ('asset' in i && !a.assets[i.asset]?.motions[i.animation]) warn('없는 에셋', i.from ?? 0, [], [i.id])
  }
  for (let n = 0; n < Math.round(scene.ms * 60 / 1000); n++) {
    const ms = n * 1000 / 60
    const boxes = layout(ctx, scene, ms, a, false)
    if (!boxes.some(b => b.x < 320 && b.x + b.w > 0 && b.y < 180 && b.y + b.h > 0)) warn('빈 화면', ms, [])
    for (const [idx, b] of boxes.entries()) {
      if (b.x < 0 || b.x + b.w > 320 || b.y < 0 || b.y + b.h > 180) warn('화면 밖', ms, [b])
      if (lines.has(b.id)) continue
      for (const c of boxes.slice(idx + 1)) {
        if (lines.has(c.id) || b.x >= c.x+c.w || c.x >= b.x+b.w || b.y >= c.y+c.h || c.y >= b.y+b.h) continue
        if (scene.allowOverlap?.some(pair => pair.includes(b.id) && pair.includes(c.id))) continue
        warn('겹침', ms, [b, c])
      }
    }
  }
  return [...issues.values()]
}
