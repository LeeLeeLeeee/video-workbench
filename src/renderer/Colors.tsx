import { useEffect, useMemo, useRef } from 'react'
import { backing, INK } from '../core/contrast'
import { contrastAt, drawFrame, type DrawAssets } from '../core/draw'
import type { Scene, TextItem } from '../shared/types'
import { withItem } from './model'

const colors = [[INK, '먹색'], ['#ffffff', '흰색'], ['#ffe9b8', '크림'], ['#ffd24d', '노랑'], ['#9fe0ff', '하늘'], ['#ff6b5e', '빨강']]

export function Colors({ scene, item, ms, assets, change, close }: {
  scene: Scene; item: TextItem; ms: number; assets: DrawAssets; change(next: Scene): void; close(): void
}) {
  const panel = useRef<HTMLElement>(null)
  const options = useMemo(() => {
    const { edge, ...plain } = item
    const current = item.color?.toLowerCase() ?? INK
    return [
      ...colors.map(([color, name]) => ({
        name, on: color === current, value: { ...plain, color, ...(edge && { edge: { ...edge, color: backing(color) } }) }
      })),
      { name: '없음', on: !edge, value: plain },
      ...(['테두리', '받침'] as const).map(kind => ({
        name: kind, on: kind === edge?.kind, value: { ...plain, edge: { kind, color: backing(current) } }
      }))
    ]
  }, [item])
  const low = useMemo(() => contrastAt(scene, item.id, assets, options.map(o => o.value)), [scene, item, assets, options])
  const replace = (next: TextItem) => withItem(scene, item.id, () => next)
  useEffect(() => {
    const full = document.createElement('canvas')
    panel.current?.querySelectorAll('canvas').forEach((tile, i) => {
      const box = drawFrame(full, replace(options[i].value), Math.min(ms, scene.ms - 1), assets).find(b => b.id === item.id)
      if (!box) return
      const width = Math.max(55, box.w + 14, (box.h + 10) * tile.width / tile.height)
      const height = width * tile.height / tile.width
      const x = box.x + (box.w - width) / 2, y = box.y + (box.h - height) / 2
      const ctx = tile.getContext('2d')!
      ctx.clearRect(0, 0, tile.width, tile.height)
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(full, x * 6, y * 6, width * 6, height * 6, 0, 0, tile.width, tile.height)
    })
  }, [options, scene, assets, ms])
  const tiles = options.map(({ name, value, on }, i) =>
    <button key={name} className={on ? 'on' : ''} aria-pressed={on} onClick={() => change(replace(value))}>
      <canvas width={264} height={112} /><span>{name}{low[i].share > .25 && <em> 묻힘</em>}</span>
    </button>)
  return <section ref={panel} className="colors" aria-label="글자색" style={item.center[1] >= 90 ? { top: 12 } : { bottom: 12 }}
    onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} onContextMenu={e => e.stopPropagation()}>
    <button aria-label="닫기" onClick={close}>×</button>
    <h3>글자색</h3><div>{tiles.slice(0, 6)}</div>
    <h3>글자 뒤</h3><div>{tiles.slice(6)}
      <p>자막이 놓인 자리입니다.<br /><em>묻힘</em>은 나오는 동안 배경과 섞여 잘 안 읽히는 때가 있다는 뜻입니다.</p>
    </div>
  </section>
}
