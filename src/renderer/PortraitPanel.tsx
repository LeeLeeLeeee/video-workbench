import { useState } from 'react'
import type { Asset, AssetItem, Scene } from '../shared/types'
import { resolveScene } from '../shared/time'
import { BASE_POSE, withItem } from './model'
import { express, placeFace, positions } from './portrait'

export function Portrait({ scene, item, asset, ms, change, move }: {
  scene: Scene; item: AssetItem; asset: Asset; ms: number; change(s: Scene): void; move?: () => void
}) {
  const [requested, setPage] = useState(0)
  const [x, y, w, h] = asset.portrait!.face
  const names = Object.keys(asset.motions)
  const pages = Math.ceil(names.length / 8)
  const page = Math.min(requested, pages - 1)
  const active = resolveScene(scene).effects.findLast(e => e.item === item.id && e.effect === '동작' && e.at.ms <= ms && ms < e.at.ms + e.ms)
  const pose = active?.effect === '동작' ? active.animation : item.animation
  const update = (patch: Partial<AssetItem>) => change(withItem(scene, item.id, () => ({ ...item, ...patch })))
  return <section className="portrait" aria-label="클로즈업">
    <div className="places">{positions.map((side, i) => {
      const place = placeFace(asset, side)
      return <button key={side} title={side} aria-label={side} className={place.foot[0] === item.foot[0] ? 'on' : ''} onClick={() => update(place)}>
        <svg viewBox="0 0 32 22"><rect x="2" y="2" width="28" height="18" stroke="currentColor" fill="none" opacity=".45" rx="2" />
          <g transform={`translate(${9 + 7 * i} 11)`}><circle r="4" /><path d="M-6 9Q-6 2 0 2T6 9Z" /></g></svg>
      </button>
    })}</div>
    <div className="poses">{names.slice(page * 8, page * 8 + 8).map(name => {
      const m = asset.motions[name]
      return <button key={name} className={name === pose ? 'on' : ''} onClick={() => change(express(scene, item, ms, name))}>
        <svg viewBox={`${x + (m.hold ?? 0) * m.width} ${y} ${w} ${h}`} preserveAspectRatio="xMidYMid slice">
          <image href={m.src} width={m.width * m.durations.length} height={m.height} /></svg>
        {name === BASE_POSE ? '평온' : name}
      </button>
    })}</div>
    {pages > 1 && <div className="pages"><button disabled={!page} onClick={() => setPage(page - 1)}>‹</button>{page+1}/{pages}<button disabled={page+1 >= pages} onClick={() => setPage(page+1)}>›</button></div>}
    <button className={item.flip ? 'on' : ''} onClick={() => update({ flip: !item.flip,
      foot: [item.foot[0] + (item.flip ? -1 : 1) * (asset.motions[BASE_POSE].width - 2 * asset.motions[BASE_POSE].foot[0]), item.foot[1]] })}>좌우 반전</button>
    {move && <button onClick={move}>새 씬으로</button>}
  </section>
}
