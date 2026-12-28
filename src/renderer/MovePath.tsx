import { useEffect, useRef, useState } from 'react'
import { pose, type DrawAssets } from '../core/draw'
import { corner, flipAt, moveTiming, shift, viewAt } from '../core/motion'
import { playbackScene } from '../shared/time'
import type { AssetItem, Ease, Scene } from '../shared/types'
import { seconds } from './model'
import { arrival, chainMove, movesFor, setFacing, setPath, strideDistance, toggleFollow, type Move } from './movement'
import { keepEnds } from './timing'
import type { MenuAt } from './ui'

export function Follow({ scene, item, save }: { scene: Scene; item: AssetItem; save(scene: Scene): void }) {
  const on = scene.effects.some(e => e.effect === '카메라' && e.follow === item.id)
  return <button className={on ? 'on' : ''} aria-pressed={on} onClick={() => save(toggleFollow(scene, item))}>카메라가 따라가기</button>
}

export function MovePath({ scene, item, move, cursor, assets, save, pick, menu }: {
  scene: Scene; item: AssetItem; move: Move; cursor: number; assets: DrawAssets
  save(scene: Scene): void; pick(move?: Move): void; menu(value: MenuAt): void
}) {
  const [reason, setReason] = useState('')
  useEffect(() => setReason(''), [scene, cursor, move.id])
  const moves = movesFor(scene, item.id)
  const index = moves.findIndex(m => m.id === move.id)
  const joining = moves.length > 0 && index < 0
  const start = move.at.ms
  const view = viewAt(scene, start)
  const [ox, oy] = corner(view), [dx, dy] = shift(scene, item.id, start)
  const [x, y] = [item.foot[0] + dx - ox, item.foot[1] + dy - oy]
  const end = arrival(scene, move)
  const [tx, ty] = [x + end.by[0], y + end.by[1]]
  const [gx, gy] = [x + end.ghost[0], y + end.ghost[1]]
  const poseMs = joining ? start : (end.message ? scene.ms : end.ms) - 1
  const now = playbackScene(scene)
  const segments = moves.filter(m => m.id !== move.id).map(m => {
    const [ax, ay] = shift(now, item.id, m.at.ms)
    const [bx, by] = shift(now, item.id, moveTiming(now, m).ms)
    return { id: m.id, x1: (x + ax - dx) * view.k, y1: (y + ay - dy) * view.k,
      x2: (x + bx - dx) * view.k, y2: (y + by - dy) * view.k }
  })
  const actor = now.items.find(i => i.id === item.id)
  const last = actor && 'asset' in actor && (joining || move.by[0] || move.by[1]) ? pose(now, actor, poseMs, assets) : undefined
  const flip = flipAt(now, item, poseMs)
  const ghost = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = ghost.current!.getContext('2d')!
    ctx.clearRect(0, 0, 1920, 1080)
    if (!last) return
    ctx.save()
    ctx.imageSmoothingEnabled = false
    ctx.translate(gx * view.k, gy * view.k)
    ctx.scale((flip ? -1 : 1) * item.scale * view.k, item.scale * view.k)
    ctx.drawImage(last.cut.image, -last.motion.foot[0], -last.motion.foot[1])
    ctx.restore()
  }, [item, flip, last, gx, gy, view.k])
  const distance = strideDistance(scene, item, move, assets.assets)
  const canFace = index >= 0 && assets.assets[item.asset]?.kind === 'character'
  const flipped = flipAt(now, item, start)
  const left = flipped !== (assets.assets[item.asset]?.portrait?.facing === 'left')
  const options: (Ease | undefined)[] = [undefined, '가속', '감속', '부드럽게']
  const labels = (e: { currentTarget: HTMLElement }) => {
    const { left, bottom } = e.currentTarget.getBoundingClientRect()
    menu({ x: left, y: bottom + 4, items: options.map(ease => ({ label: ease ?? '일정하게', on: move.ease === ease,
      act: () => save(setPath(scene, { ...move, ease })) })) })
  }
  return <>
    <canvas className="draft ghost" ref={ghost} width={1920} height={1080} aria-label={end.message ? '씬 끝 모습' : '도착 모습'} />
    <svg className="draft route" viewBox="0 0 1920 1080">
      {segments.map(({ id, ...line }) => <line key={id} {...line} opacity=".5" />)}
      <line x1={x * view.k} y1={y * view.k} x2={tx * view.k} y2={ty * view.k} />
      <circle cx={x * view.k} cy={y * view.k} r="9" />
      {joining && last && <rect data-move={move.id} pointerEvents="all" cursor="grab" fill="transparent" stroke="none"
        x={(x - (flip ? last.motion.width - last.motion.foot[0] : last.motion.foot[0]) * item.scale) * view.k}
        y={(y - last.motion.foot[1] * item.scale) * view.k}
        width={last.motion.width * item.scale * view.k} height={last.motion.height * item.scale * view.k} />}
      {segments.map(({ id, x2, y2 }) =>
        <circle key={id} className="waypoint" data-move={id} cx={x2} cy={y2} r="12" />)}
      <circle className="destination" data-move={move.id} cx={tx * view.k} cy={ty * view.k} r="13" />
    </svg>
    <div className="chips path" style={{ [y * view.k > 540 ? 'top' : 'bottom']: 12 }} onPointerDown={e => e.stopPropagation()}>
      {(reason || canFace) && <small role="status" style={{ [y * view.k > 540 ? 'top' : 'bottom']: 38 }}>
        {reason}
        {canFace && <>
          <button onClick={() => save(setFacing(scene, move.id, flipped === item.flip))}>{left ? '오른쪽 보기' : '왼쪽 보기'}</button>
          {move.reverse !== undefined && <button onClick={() => save(setFacing(scene, move.id))}>{index ? '앞 방향 따르기' : '기본 방향'}</button>}
        </>}
      </small>}
      {index >= 0 && moves.length > 1 && <button onClick={e => {
        const { left, bottom } = e.currentTarget.getBoundingClientRect()
        menu({ x: left, y: bottom + 4, items: moves.map((m, i) => ({ label: `이동 ${i + 1} · ${seconds(m.at.ms)}초`,
          on: m.id === move.id, act: () => pick(m) })) })
      }}>이동 {index + 1} ▾</button>}
      <span>{joining ? `${seconds(start)}초부터 · 다음 자리로 끌기` : index >= 0 ? `${Math.round(Math.hypot(...move.by))}px · ${seconds(move.ms)}초` : '도착할 자리로 끌기'}
        {distance && ` · 보폭 기준 ${distance}px`}{end.message && ' · ' + end.message}</span>
      {index >= 0 && <button onClick={labels}>{move.ease ?? '일정하게'} ▾</button>}
      {!joining && <Follow scene={scene} item={item} save={save} />}
      {index >= 0 && <button onClick={() => {
        save(keepEnds({ ...scene, effects: scene.effects.filter(e => e.id !== move.id) }))
        pick()
      }}>이동 삭제</button>}
      {index >= 0 && <button className="chain" onClick={() => {
        const next = chainMove(scene, item, move, cursor, setReason)
        if (next) pick(next)
      }}>이동 잇기</button>}
      <button className="on" onClick={() => pick()}>{joining ? '취소' : '완료'}</button>
    </div>
  </>
}
