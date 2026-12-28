import { useEffect, useRef, useState, type PointerEvent as Press } from 'react'
import { INK } from '../core/contrast'
import { drawFrame, hitItem, inside, lineHandles, type DrawAssets } from '../core/draw'
import { viewAt } from '../core/motion'
import type { AssetItem, Box, Issue, Point, Scene, Transition } from '../shared/types'
import { Follow, MovePath } from './MovePath'
import { arrival, cameraGapSteps, dragEnd, movesFor, newMove, type Move } from './movement'
import { schedule } from './checks'
import type { MenuAt } from './ui'
import { Speaker } from './PortraitPanel'
import { Colors, LineColors } from './Colors'
import { Frame } from './Compare'
import { isAsset, isLine, isText, moveItem, withItem } from './model'
import { LineTool } from './LineTool'

export const SCALE = 3
export type Tool = '선택' | '에셋 추가' | '텍스트' | '라인 드로잉' | '코멘트'

/** 거의 가로나 세로인 선은 반듯하게 맞춘다. */
const straight = ([ax, ay]: Point, [bx, by]: Point): Point => [Math.abs(bx - ax) < 4 ? ax : bx, Math.abs(by - ay) < 4 ? ay : by]

export function Stage({ characters, path, cursor, pickPath, onNotice, menu, scene, ms, transition, assets, tool, selected, editing, splitting, locked, issue, badge, low, paletteScene, onSplit, onSelect, onMenu, onChange, onText, onLine, onEditing, onMove, onPopup }: {
  characters: AssetItem[]; path?: Move; cursor: number; pickPath(move?: Move, cursor?: number): void; onNotice(message: string): void; menu(value: MenuAt): void
  scene: Scene; ms: number; transition: Transition; assets: DrawAssets; tool: Tool; selected: string; editing: string; splitting: boolean; locked: boolean
  issue?: Issue; badge?: string
  low: boolean; paletteScene?: Scene
  onSplit?(): void
  onSelect(id: string): void; onMenu(id: string, x: number, y: number): void
  /** 끄는 동안의 씬. 놓으면 onMove가 저장한다. */
  onChange(scene: Scene | null): void; onMove(scene: Scene): void
  onText(at: Point): void; onLine(line: Point[], color: string): void; onEditing(id: string, text?: string): void
  onPopup(kind: '애니메이션' | '재생 속도' | '좌우 반전', x: number, y: number): void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const [colors, setColors] = useState(false)
  useEffect(() => setColors(false), [selected, tool, editing, locked, scene.id])
  const [boxes, setBoxes] = useState<Box[]>([])
  const joining = path && !scene.effects.some(e => e.id === path.id) && scene.effects.some(e => e.item === selected && e.effect === '이동')
  useEffect(() => {
    if (!canvas.current) return
    // 잇기 전에는 도착점의 옅은 모습만 남긴다. 카메라가 따라가는 대상은 지우지 않는다.
    const frame = joining ? withItem(scene, selected, i => ({ ...i, from: undefined, to: 0 })) : scene
    setBoxes(drawFrame(canvas.current, frame, Math.min(ms, scene.ms - 1), assets, transition))
  }, [scene, ms, assets, transition, joining, selected])

  const [gap, setGap] = useState('')
  useEffect(() => setGap(''), [scene.id])
  // 긴 씬은 오래 걸린다. 끄는 동안에는 미루고, 멈추면 나눠서 센다.
  useEffect(() => schedule(cameraGapSteps(scene, assets.assets), setGap), [scene, assets])
  const point = (e: { clientX: number; clientY: number }, round = true): Point => {
    const { left, top } = area.current!.getBoundingClientRect()
    const x = (e.clientX - left) / SCALE, y = (e.clientY - top) / SCALE
    return round ? [Math.round(x), Math.round(y)] : [x, y]
  }
  const hit = (e: { clientX: number; clientY: number }) => hitItem(scene, ms, boxes, point(e, false), selected, tool === '코멘트')
  const zoom = viewAt(scene, ms).k / 6

  const follow = (move: (p: Point) => void, end: () => void, round = true): void => {
    const onMove = (e: PointerEvent): void => move(point(e, round))
    const up = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', up)
      end()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', up)
  }

  const press = (e: Press): void => {
    if (e.button !== 0) return
    if (editing && document.activeElement instanceof HTMLElement) document.activeElement.blur()
    setColors(false)
    const knot = e.target instanceof SVGCircleElement ? e.target.dataset.knot : undefined
    const start = point(e, knot === undefined)
    if (path) {
      const id = e.target instanceof SVGElement && e.target.dataset.move
      const target = id && id !== path.id ? movesFor(scene, selected).find(m => m.id === id)! : path
      const end = arrival(scene, target)
      const atStart = box && inside(box, start)
      const ghost = id || box && !(end.message && atStart) &&
        inside({ ...box, x: box.x + end.ghost[0] * zoom, y: box.y + end.ghost[1] * zoom }, start)
      if (!ghost && !atStart) return
      const base = ghost ? target.by : [0, 0]
      let moved: Scene | null = null
      follow(p => {
        const [x, y] = straight(start, p)
        const by: Point = [base[0] + Math.round((x - start[0]) / zoom), base[1] + Math.round((y - start[1]) / zoom)]
        const changed = by[0] !== target.by[0] || by[1] !== target.by[1]
        moved = changed && (by[0] || by[1]) ? dragEnd(scene, target, by) : null
        onChange(moved)
      }, () => {
        if (target !== path) pickPath(target)
        if (moved) onMove(moved)
      })
      return
    }
    if (tool === '라인 드로잉') return
    if (tool === '텍스트') {
      if (!locked) onText(start)
      return
    }
    const id = knot === undefined ? hit(e) : selected
    onSelect(id)
    if (!id || tool === '코멘트' || locked) return
    const target = scene.items.find(i => i.id === id)!
    const by = isText(target) ? 1 : zoom
    let moved: Scene | null = null
    follow((p) => {
      const [dx, dy] = [Math.round((p[0] - start[0]) / by), Math.round((p[1] - start[1]) / by)]
      if (!dx && !dy) moved = null
      else if (knot !== undefined && isLine(target)) {
        const [x, y] = target.line[Number(knot)]
        moved = withItem(scene, id, () => ({ ...target, line: target.line.with(Number(knot), [x + dx, y + dy]) }))
      } else moved = moveItem(scene, id, dx, dy, assets.assets, ms)
      onChange(moved)
    }, () => { if (moved) onMove(moved) }, knot === undefined)
  }

  const box = boxes.find((b) => b.id === selected)
  const item = scene.items.find((i) => i.id === selected)
  const line = item && isLine(item) && paletteScene && !locked && !editing && tool === '선택' ? item : undefined
  const handles = line ? lineHandles(scene, ms, line) : undefined
  const room = item && isAsset(item) && assets.assets[item.asset]?.room
  const paletteItem = colors && paletteScene?.items.find(i => i.id === selected)
  const text = scene.items.find((i) => i.id === editing)
  const popup = (kind: '애니메이션' | '재생 속도' | '좌우 반전') => (e: { currentTarget: HTMLElement }): void => {
    const r = e.currentTarget.getBoundingClientRect()
    onPopup(kind, r.left, r.bottom + 4)
  }
  return <div className={`stage tool-${tool === '선택' ? 'pick' : 'mark'}`} ref={area} onPointerDown={press}
    // 누르자마자 열린 입력 칸의 초점을 브라우저가 빼앗지 않게 한다.
    onMouseDown={(e) => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault() }}
    onContextMenu={(e) => { e.preventDefault(); const id = hit(e); if (id && !locked && !path) { onSelect(id); onMenu(id, e.clientX, e.clientY) } }}
    onDoubleClick={(e) => { const id = hit(e); const found = scene.items.find((i) => i.id === id); if (!path && tool === '선택' && !locked && found && isText(found)) onEditing(id) }}>
    <canvas ref={canvas} width={1920} height={1080} aria-label="캔버스" />
    {gap && <p className="why gap" role="status">{gap}</p>}
    {issue?.boxes.map((b) => <Frame key={b.id} box={b} tone="bad" scale={SCALE} />)}
    {issue && <p className="why" role="status">{issue.message}</p>}
    {item && isAsset(item) && item.background && !issue && !locked && tool === '선택' &&
      <b className="why" style={{ color: "var(--act)" }}>{room ? `${room.room} · ${room.game} · ${room.edition}판` : `${item.asset} · 겹 ${scene.items.filter(i => isAsset(i) && i.background === item.background).length}장`}</b>}
    {box && !handles && !editing && !(item && isAsset(item) && item.background) && <Frame box={box} tone="on" scale={SCALE} />}
    {path && item && isAsset(item) && <MovePath scene={scene} item={item} move={path} cursor={cursor} assets={assets} save={onMove} pick={pickPath} menu={menu} />}
    {box && badge && <b className="badge" style={{ left: Math.max(18, Math.min(942, (box.x + box.w) * SCALE + 4)), top: Math.max(18, Math.min(522, box.y * SCALE - 4)) }}>{badge}</b>}
    {!path && box && item && isAsset(item) && !item.background && !assets.assets[item.asset]?.portrait && tool === '선택' && !locked && <div className="chips" onPointerDown={(e) => e.stopPropagation()}
      style={{ left: Math.min(730, Math.max(230, (box.x + box.w / 2) * SCALE)), top: box.y * SCALE < 42 ? Math.min(504, (box.y + box.h) * SCALE + 6) : box.y * SCALE - 42 }}>
      <button title="애니메이션" onClick={popup('애니메이션')}>{item.animation === '기준그림' ? '서기' : item.animation}</button>
      <button title="재생 속도" onClick={popup('재생 속도')}>{item.speed}배</button>
      <button title="좌우 반전" aria-label="좌우 반전" aria-pressed={item.flip} onClick={popup('좌우 반전')}>
        <svg viewBox="0 0 28 18" width="28"><path d="M14 0v18" stroke="#a7a7ad" /><path className={item.flip ? 'empty' : ''} d="M10 3v12H1z" /><path className={item.flip ? '' : 'empty'} d="M18 3v12h9z" /></svg></button>
      <button onClick={() => {
        const moves = movesFor(scene, item.id)
        const move = moves.findLast(m => m.at.ms <= ms) ?? moves[0]
        pickPath(move ?? newMove(scene, item, onNotice), move && ms > arrival(scene, move).ms ? ms : undefined)
      }}>이동</button>
      <Follow scene={scene} item={item} save={onMove} />
    </div>}
    {box && item && isText(item) && tool === '선택' && !editing && !locked &&
      <div className="chips" onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
        style={{ left: Math.max(220, Math.min(740, item.center[0] * SCALE)), top: box.y * SCALE < 42 || (colors && box.y + box.h / 2 >= 90 && (box.y + box.h) * SCALE <= 500)
          ? (box.y + box.h) * SCALE + 6 : box.y * SCALE - 42 }}>
        <Speaker scene={scene} ms={Math.min(ms, scene.ms - 1)} line={item} characters={characters} assets={assets.assets} menu={menu} change={onMove} />
        <button onClick={() => onEditing(item.id)}>글 고치기</button>
        <button className={low ? 'low' : ''} aria-expanded={colors} onClick={() => setColors(!colors)}>
          <i style={{ background: item.color ?? INK }} />글자색{low && ' · 묻힘'}</button>
        <button disabled={!onSplit} onClick={onSplit}>여기서 다음 자막</button>
      </div>}
    {handles && <svg className={handles.length === 2 ? 'draft ends' : 'draft'} viewBox="0 0 320 180">
      <polyline points={handles.join(' ')} stroke="var(--act)" strokeWidth=".6" strokeDasharray="2 2" fill="none" />
      {handles.map(([cx, cy], i) => <circle key={i} className="knot" data-knot={i} cx={cx} cy={cy} r="2" />)}
    </svg>}
    {line && paletteScene && <LineColors box={box} scene={paletteScene} item={line} low={low} change={onMove} />}
    {box && paletteScene && paletteItem && isText(paletteItem) && !locked && !editing && tool === '선택' &&
      <Colors box={box} scene={paletteScene} item={paletteItem} ms={ms} assets={assets} change={onMove} close={() => setColors(false)} />}
    {text && isText(text) && <textarea rows={1} autoFocus className="typing" aria-label="텍스트" defaultValue={text.text} onPointerDown={(e) => e.stopPropagation()} onFocus={(e) => e.currentTarget.select()}
      style={{ left: text.center[0] * SCALE, top: text.center[1] * SCALE, fontSize: text.size * SCALE }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.currentTarget.value = text.text
          return e.currentTarget.blur()
        }
        if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
        e.preventDefault()
        if (splitting) return onEditing('', e.currentTarget.value)
        e.currentTarget.blur()
      }}
      onBlur={(e) => onEditing('', splitting ? undefined : e.currentTarget.value.trim() || text.text)} />}
    {tool === '라인 드로잉' && !locked && paletteScene &&
      <LineTool key={`${scene.id}:${ms}`} scene={scene} ms={ms} canvas={canvas} point={point} straight={straight} save={onLine} />}
  </div>
}
