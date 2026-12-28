import { useState, type RefObject } from 'react'
import { lineInk } from '../core/contrast'
import { toScene, viewAt } from '../core/motion'
import type { Point, Scene } from '../shared/types'

export function LineTool({ scene, ms, canvas, point, straight, save }: {
  scene: Scene; ms: number; canvas: RefObject<HTMLCanvasElement | null>
  point(e: { clientX: number; clientY: number }): Point
  straight(a: Point, b: Point): Point
  save(points: Point[], color: string): void
}) {
  const [points, setPoints] = useState<Point[]>([])
  const [start, setStart] = useState<Point>()
  const [cursor, setCursor] = useState<Point>()
  const [color, setColor] = useState('')
  const finish = (path: Point[]) => {
    if (path.length < 2) return
    save(path.map(p => toScene(scene, ms, p)), color)
  }
  const preview = start ? [start] : points
  const next = start && cursor ? straight(start, cursor) : cursor
  return <div className="line-tool" tabIndex={-1}
    onPointerDown={e => {
      if (e.button !== 0) return
      e.currentTarget.focus()
      if (points.length) return
      e.currentTarget.setPointerCapture(e.pointerId)
      const ctx = canvas.current!.getContext('2d')!
      const k = viewAt(scene, ms).k
      const at = point(e)
      const [x, y] = at.map(n => Math.round(n * 6 / k) * k + Math.floor(k / 2))
      setColor(lineInk(ctx.getImageData(Math.min(ctx.canvas.width - 1, x), Math.min(ctx.canvas.height - 1, y), 1, 1).data))
      setStart(at)
      setCursor(at)
    }}
    onPointerMove={e => { if (start || points.length) setCursor(point(e)) }}
    onPointerCancel={() => setStart(undefined)}
    onPointerUp={e => {
      if (!start || e.button !== 0) return
      const end = straight(start, point(e))
      setStart(undefined)
      if (end[0] !== start[0] || end[1] !== start[1]) finish([start, end])
    }}
    onClick={e => {
      if (e.detail === 2 && points.length) return finish(points)
      const at = point(e), last = points.at(-1)
      const previous = last && toScene(scene, ms, last)
      if (previous && toScene(scene, ms, at).every((v, i) => v === previous[i])) return
      setPoints([...points, at])
    }}
    onKeyDown={e => {
      if (!points.length || (e.key !== 'Escape' && e.key !== 'Enter')) return
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Enter') finish(points)
      else setPoints(points.slice(0, -1))
    }}>
    {!!preview.length && <svg className="draft" viewBox="0 0 320 180">
      <polyline points={[...preview, ...(next ? [next] : [])].join(' ')} stroke={color} fill="none" />
      {points.map(([cx, cy], i) => <circle key={i} cx={cx} cy={cy} r="1.6" />)}
    </svg>}
    <p className="why" style={next && next[1] > 155 ? { top: 12, bottom: 'auto' } : undefined}>{points.length ? '더블클릭 또는 Enter로 끝내기 · Esc로 한 점 되돌리기' : '끌어서 직선 · 클릭으로 꺾은선'}</p>
  </div>
}
