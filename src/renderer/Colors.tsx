import { useEffect, useMemo, useRef, useState } from 'react'
import { backing, INK } from '../core/contrast'
import { contrastSteps, drawFrame, type DrawAssets } from '../core/draw'
import type { Box, LineItem, Scene, TextItem } from '../shared/types'
import { schedule } from './checks'
import { withItem } from './model'

const colors = [[INK, '먹색'], ['#ffffff', '흰색'], ['#ffe9b8', '크림'], ['#ffd24d', '노랑'], ['#9fe0ff', '하늘'], ['#ff6b5e', '빨강']]

export function LineColors({ scene, item, box, low, change }: {
  scene: Scene; item: LineItem; box?: Box; low: boolean; change(next: Scene): void
}) {
  const left = box ? Math.max(150, Math.min(810, (box.x + box.w / 2) * 3)) : 480
  // 선 끝에 붙인 이름 한 줄이 보이도록 띄운다.
  const top = !box ? 12 : box.y * 3 >= 72 ? Math.min(500, box.y * 3 - 72) : Math.max(8, Math.min(500, (box.y + box.h) * 3 + 36))
  return <div className="chips line-colors" role="group" aria-label="선 색" style={{ left, top }}
    onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
    <span className={low ? 'low' : ''}>선 색{low && ' · 묻힘'}</span>
    {colors.map(([color, name]) => {
      const picked = color === item.color.toLowerCase()
      return <button key={color} title={name} aria-label={name} aria-pressed={picked}
        onClick={() => { if (!picked) change(withItem(scene, item.id, () => ({ ...item, color }))) }}>
        <i style={{ background: color }} /></button>
    })}
  </div>
}

export function Colors({ scene, item, ms, assets, change, close, box }: {
  box: Box; scene: Scene; item: TextItem; ms: number; assets: DrawAssets; change(next: Scene): void; close(): void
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
  const key = useMemo(() => JSON.stringify([scene, item.id]), [scene, item.id])
  const [checked, setChecked] = useState<{ key: string; assets: DrawAssets; low: boolean[] }>()
  useEffect(() => schedule(contrastSteps(scene, item.id, assets, options.map(o => o.value)),
    found => setChecked({ key, assets, low: found.map(row => row.hidden) })), [key, assets])
  const replace = (next: TextItem) => withItem(scene, item.id, () => next)
  useEffect(() => {
    const full = document.createElement('canvas')
    const tiles = panel.current!.querySelectorAll('canvas')
    function* paint() {
      for (const [i, tile] of tiles.entries()) {
        const box = drawFrame(full, replace(options[i].value), Math.min(ms, scene.ms - 1), assets).find(b => b.id === item.id)
        if (!box) continue
        const width = Math.max(55, box.w + 14, (box.h + 10) * tile.width / tile.height)
        const height = width * tile.height / tile.width
        const x = box.x + (box.w - width) / 2, y = box.y + (box.h - height) / 2
        const ctx = tile.getContext('2d')!
        ctx.clearRect(0, 0, tile.width, tile.height)
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(full, x * 6, y * 6, width * 6, height * 6, 0, 0, tile.width, tile.height)
        yield
      }
    }
    return schedule(paint(), () => {}, 20)
  }, [key, assets, ms])
  const low = checked?.key === key && checked.assets === assets ? checked.low : undefined
  const tiles = options.map(({ name, value, on }, i) =>
    <button key={name} className={on ? 'on' : ''} aria-pressed={on} onClick={() => change(replace(value))}>
      <canvas width={264} height={112} /><span>{name}{!low ? ' · 검수 중' : low[i] && <em> 묻힘</em>}</span>
    </button>)
  const above = box.y + box.h / 2 >= 90
  const room = above ? box.y : 180 - box.y - box.h
  return <section ref={panel} className={room < 100 ? 'colors compact' : 'colors'} aria-label="글자색" style={above ? { top: 12 } : { bottom: 12 }}
    onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} onContextMenu={e => e.stopPropagation()}>
    <button aria-label="닫기" onClick={close}>×</button>
    <h3>글자색</h3><div>{tiles.slice(0, 6)}</div>
    <h3>글자 뒤</h3><div>{tiles.slice(6)}
      <p>자막이 놓인 자리입니다.<br /><em>묻힘</em>은 나오는 동안 배경과 섞여 잘 안 읽히는 때가 있다는 뜻입니다.</p>
    </div>
  </section>
}
