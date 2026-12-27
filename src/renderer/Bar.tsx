import { useRef, useState } from 'react'
import { resolveScene } from '../shared/time'
import { retimeMove, type Move } from './movement'
import { captionGap, captionLine, captions, moveCaption, type Side } from './captionTime'
import type { Marker, Scene, TextItem } from '../shared/types'
import { hiddenCount, itemName, keyframes, nextId, seconds, tickStep } from './model'
import { linkedTo, moveMarker, moveStarts, removeMarker, unlink, unlinkMarker } from './timing'
import { dragBy, dragX, Play, type MenuAt } from './ui'

/** 재생 바의 너비. 끈 거리를 시각으로 바꿀 때 쓴다. 소리 줄도 같은 너비다. */
export const TRACK = 726
const NEAR = 24

export function Ticks({ from, to }: { from: number; to: number }) {
  const step = tickStep(to - from)
  const times: number[] = []
  for (let t = Math.ceil(from / step) * step; t <= to; t += step) times.push(t)
  return <>{times.map((t, i) => <span key={t} className="tick" style={{ left: `${(t - from) / (to - from) * 100}%` }}>
    {t / 1000}{i === times.length - 1 ? '초' : ''}</span>)}</>
}

/** 지금 씬의 재생 바. 코멘트를 쓸 때는 구간 양끝을, 평소에는 바 끝을 끌어 씬 길이를 바꾼다. */
export function Bar({ move, words, portraits, onWords, scene, ms, playing, range, locked, tall, onSeek, onToggle, onRange, onLength, onDraft, onSave, onMenu }: {
  move?: Move; words?: TextItem; portraits: string[]; onWords(id: string): void
  scene: Scene; ms: number; playing: boolean; range: [number, number] | null; locked: boolean
  /** 소리 줄까지 마커와 플레이헤드의 선을 내린다. */
  tall: boolean
  onSeek(ms: number): void; onToggle(): void; onRange(range: [number, number]): void; onLength(ms: number): void
  /** 끄는 동안의 씬. 놓으면 onSave가 저장한다. */
  onDraft(scene: Scene): void; onSave(scene: Scene): void; onMenu(menu: MenuAt): void
}) {
  const track = useRef<HTMLDivElement>(null)
  const [length, setLength] = useState<number | null>(null)
  const latest = useRef<number | null>(null)
  const [picked, setPicked] = useState('')
  const [naming, setNaming] = useState('')
  const [moving, setMoving] = useState<Marker | null>(null)
  const at = (t: number): string => `${Math.min(1, Math.max(0, t / scene.ms)) * 100}%`
  const frames = keyframes(scene)
  const before = frames.findLast((t) => t < ms - 1) ?? 0
  const after = frames.find((t) => t > ms + 1) ?? scene.ms
  const time = (fraction: number): number => Math.round(Math.min(1, Math.max(0, fraction)) * scene.ms / 10) * 10
  const markers = scene.markers ?? []
  const hidden = hiddenCount(scene)
  const fixed = locked || range !== null

  const [side, setSide] = useState<Side | null>(null)
  const rows = words ? captions(scene) : []
  const current = rows.find(i => i.id === words?.id)
  const captionBar = (item: TextItem, row: typeof rows[number]) => {
    const visible = rows.filter(i => i.from < scene.ms && i.to > 0)
    const line = captionLine(scene, visible, row, row[side ?? 'from'])
    const gap = side ? captionGap(line, row, side) : 0
    const grip = (key: Side) => {
      const start = row[key]
      if (start < 0 || start > scene.ms) return null
      const link = item[key]
      const marker = typeof link === 'object' && markers.find(m => m.id === link.marker)
      const label = key === 'from' ? '자막 시작' : '자막 끝'
      let next = scene
      const grab = dragBy(dx => {
        setSide(key)
        const unit = scene.ms / track.current!.getBoundingClientRect().width
        next = moveCaption(scene, item.id, key, start + dx * unit, 7 * unit, portraits)
        onDraft(next)
      }, moved => { setSide(null); if (moved) onSave(next) })
      return <>
        <b className={marker ? 'grip caption linked' : 'grip caption'} aria-label={label} style={{ left: at(start) }} onPointerDown={grab} />
        {side === key && <p className="moving" role="status" style={{ left: `clamp(140px, ${at(start)}, calc(100% - 140px))` }}>
          {label} {seconds(start)}초<small>{marker ? marker.name + ' 마커에 붙음' : seconds(row.to - row.from) + '초 동안'}</small>
          {gap !== 0 && <strong>{gap > 0 ? '빈 시간' : '겹침'} {Math.abs(gap)}ms</strong>}</p>}
      </>
    }
    return <>
      {visible.filter(i => i.id === item.id || i.to <= row.from || i.from >= row.to)
        .filter(i => line.includes(i) || !line.some(j => i.from < j.to && j.from < i.to)).map(i =>
        <button key={i.id} className={i.id === item.id ? 'caption-bar on' : 'caption-bar'} title={i.text}
          style={{ left: at(i.from), right: `calc(100% - ${at(i.to)})` }}
          onPointerDown={e => { onWords(i.id); setPicked(''); dragX(track, f => onSeek(time(f)))(e) }}>{i.text}</button>)}
      {grip('from')}{grip('to')}
    </>
  }

  const moveBar = (path: Move) => {
    const from = path.at.ms, to = from + path.ms
    const grip = (key: Side, start: number, label: string) => {
      if (start < 0 || start > scene.ms) return null
      let next = scene
      return <>
        <b className="grip caption" aria-label={label} style={{ left: at(start) }}
          onPointerDown={dragBy(dx => {
            setSide(key)
            next = retimeMove(scene, path, key, start + dx * scene.ms / track.current!.getBoundingClientRect().width)
            onDraft(next)
          }, moved => { setSide(null); if (moved) onSave(next) })} />
        {side === key && <p className="moving" role="status" style={{ left: `clamp(140px, ${at(start)}, calc(100% - 140px))` }}>
          {label} {seconds(start)}초<small>{seconds(path.ms)}초 동안</small></p>}
      </>
    }
    return <>
      <span className="caption-bar on" style={{ left: at(from), right: `calc(100% - ${at(to)})` }}>이동 · {seconds(from)} – {seconds(to)}초</span>
      {grip('from', from, '이동 시작')}{grip('to', to, '이동 끝')}
    </>
  }

  const drag = (marker: Marker) => {
    let next = scene
    return dragBy((dx) => {
      setPicked(marker.id)
      setMoving(marker)
      next = moveMarker(scene, marker.id, Math.round((marker.ms + dx / TRACK * scene.ms) / 10) * 10)
      onDraft(next)
      onSeek(next.markers!.find((m) => m.id === marker.id)!.ms)
    }, (moved) => {
      setMoving(null)
      if (moved) return onSave(next)
      setPicked(marker.id)
      onSeek(marker.ms)
    })
  }
  const add = (): void => {
    const id = nextId(markers.map((m) => m.id), 'marker')
    onSave({ ...scene, markers: [...markers, { id, name: `마커 ${markers.length + 1}`, ms: Math.round(Math.min(ms, scene.ms)) }] })
    setPicked(id)
    setNaming(id)
  }
  const rename = (marker: Marker, name: string): void => {
    setNaming('')
    if (name && name !== marker.name) onSave({ ...scene, markers: markers.map((m) => (m.id === marker.id ? { ...m, name } : m)) })
  }
  const menu = (marker: Marker, x: number, y: number): void => {
    setPicked(marker.id)
    const free = unlinkMarker(scene, marker.id)
    onMenu({ x, y, items: [
      { label: '이름 바꾸기', act: () => setNaming(marker.id) },
      { label: '연결 모두 풀기', off: JSON.stringify(free) === JSON.stringify(scene), act: () => onSave(free) },
      { label: '삭제', act: () => onSave(removeMarker(scene, marker.id)) }
    ] })
  }
  const chosen = markers.find((m) => m.id === picked && m.ms <= scene.ms)
  return <div className={tall ? 'bar tall' : 'bar'}>
    <Play playing={playing} onClick={onToggle} />
    <span className="time">{seconds(length ?? ms)}</span>
    <div className="track" ref={track} onPointerDown={(e) => { setPicked(''); dragX(track, (f) => onSeek(time(f)))(e) }}>
      <i className="rail" />
      {range ? <>
        <i className="range" style={{ left: at(range[0]), right: `calc(100% - ${at(range[1])})` }} />
        <b className="grip" aria-label="구간 시작" style={{ left: at(range[0]) }} onPointerDown={dragX(track, (f) => onRange([Math.min(time(f), range[1] - 50), range[1]]))} />
        <b className="grip" aria-label="구간 끝" style={{ left: at(range[1]) }} onPointerDown={dragX(track, (f) => onRange([range[0], Math.max(time(f), range[0] + 50)]))} />
      </> : <>
        {move ? moveBar(move) : words && current ? captionBar(words, current) : <i className="done" style={{ width: at(ms) }} />}
        {!locked && <b className="end" title="끌어서 씬 길이 바꾸기" onPointerDown={dragX(track, (f) => {
          latest.current = Math.max(500, Math.round(f * scene.ms / 50) * 50)
          setLength(latest.current)
        }, () => {
          if (latest.current !== null && latest.current !== scene.ms) onLength(latest.current)
          latest.current = null
          setLength(null)
        })} />}
      </>}
      <i className={range || words || move ? 'head plain' : 'head'} style={{ left: at(ms) }} />
      <Ticks from={0} to={scene.ms} />
      {moving && <i className="was" style={{ left: at(moving.ms) }} />}
      {chosen && !fixed && <Followers scene={scene} marker={chosen.id} at={at} onDraft={onDraft} onSave={onSave} onMenu={onMenu} />}
      {markers.filter(m => m.ms <= scene.ms).map((m) => <div key={m.id} className={m.id === picked ? 'marker on' : 'marker'} style={{ left: at(m.ms) }}>
        {naming === m.id ? <input autoFocus aria-label="마커 이름" defaultValue={m.name} onFocus={(e) => e.currentTarget.select()} onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur()
            if (e.key === 'Escape') { e.currentTarget.value = m.name; e.currentTarget.blur() }
          }} onBlur={(e) => rename(m, e.currentTarget.value.trim())} />
          : <button aria-label={`마커 ${m.name}`} title={`${m.name} · ${seconds(m.ms)}초`} onPointerDown={fixed ? (e) => e.stopPropagation() : drag(m)}
            onKeyDown={(e) => { if (e.key === 'Enter') { setPicked(m.id); onSeek(m.ms) } }}
            onContextMenu={(e) => { e.preventDefault(); if (!fixed) menu(m, e.clientX, e.clientY) }}>{m.name}</button>}
        <i />
      </div>)}
      {!fixed && !playing && !moving && !naming && ms < scene.ms && !markers.some((m) => Math.abs(m.ms - ms) / scene.ms * TRACK < NEAR) &&
        <button className="add" title="지금 시각에 마커 놓기" style={{ left: at(ms) }} onPointerDown={(e) => e.stopPropagation()} onClick={add}>+ 마커</button>}
      {moving && chosen && <Moving scene={scene} from={moving} to={chosen} left={at(chosen.ms)} />}
    </div>
    {hidden > 0 && <span className="hidden-count" title="일부만 가려진 작업도 포함합니다. 끝을 오른쪽으로 끌면 다시 나타납니다.">가려짐 {hidden}개</span>}
    <button className="key" aria-label="이전 키프레임" title="이전 키프레임" onClick={() => onSeek(before)}><svg viewBox="0 0 34 16" width="34"><path d="M12 2v12L3 8z" /><path className="mark" d="M24 1l7 7-7 7-7-7z" /></svg></button>
    <button className="key" aria-label="다음 키프레임" title="다음 키프레임" onClick={() => onSeek(after)}><svg viewBox="0 0 34 16" width="34"><path className="mark" d="M10 1l7 7-7 7-7-7z" /><path d="M22 2v12l9-6z" /></svg></button>
  </div>
}

function Moving({ scene, from, to, left }: { scene: Scene; from: Marker; to: Marker; left: string }) {
  const { effects, sounds, items } = linkedTo(scene, to.id)
  const along = [effects.length && `이펙트 ${effects.length}`, sounds.length && `소리 ${sounds.length}`, items.length && `항목 ${items.length}`].filter(Boolean).join(', ')
  return <p className="moving" role="status" style={{ left: `clamp(140px, ${left}, calc(100% - 140px))` }}><b>{to.name}</b> {seconds(from.ms)} → {seconds(to.ms)}초{along && <small>함께 이동 · {along}</small>}</p>
}

/** 고른 마커를 따라오는 이펙트와 소리의 시작. 끌면 마커와의 간격만 바뀐다. */
function Followers({ scene, marker, at, onDraft, onSave, onMenu }: {
  scene: Scene; marker: string; at(ms: number): string; onDraft(scene: Scene): void; onSave(scene: Scene): void; onMenu(menu: MenuAt): void
}) {
  const now = resolveScene(scene)
  const linked = linkedTo(scene, marker)
  const rows = [
    ...now.effects.filter((e, i) => linked.effects.includes(e.id) && !('ms' in scene.effects[i]!.at)).map((e) => ({ kind: 'effects' as const, id: e.id, ms: e.at.ms, name: e.item ? `${itemName(scene, e.item)} ${e.effect}` : e.effect })),
    ...(now.sounds ?? []).filter((s) => linked.sounds.includes(s.id)).map((s) => ({ kind: 'sounds' as const, id: s.id, ms: s.at.ms, name: `소리 ${s.sound}` }))
  ]
  return <>{[...new Set(rows.filter(r => r.ms < scene.ms).map((r) => r.ms))].map((ms) => {
    const group = rows.filter((r) => r.ms === ms)
    const ids = { effects: group.filter((r) => r.kind === 'effects').map((r) => r.id), sounds: group.filter((r) => r.kind === 'sounds').map((r) => r.id) }
    let next = scene
    return <b key={group[0]!.id} className="follower" style={{ left: at(ms) }} title={`${seconds(ms)}초 · ${group.map((r) => r.name).join(', ')}`}
      onPointerDown={dragBy((dx) => { next = moveStarts(scene, ids, Math.round(dx / TRACK * scene.ms / 10) * 10); onDraft(next) }, (moved) => { if (moved) onSave(next) })}
      onContextMenu={(e) => { e.preventDefault(); onMenu({ x: e.clientX, y: e.clientY, items: group.map((r) => ({ label: `연결 풀기 · ${r.name}`, act: () => onSave(unlink(scene, r.id)) })) }) }} />
  })}</>
}
