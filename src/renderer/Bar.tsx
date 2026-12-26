import { useRef, useState } from 'react'
import type { Scene } from '../shared/types'
import { keyframes, seconds, tickStep } from './model'
import { dragX, Play } from './ui'

export function Ticks({ from, to }: { from: number; to: number }) {
  const step = tickStep(to - from)
  const times: number[] = []
  for (let t = Math.ceil(from / step) * step; t <= to; t += step) times.push(t)
  return <>{times.map((t, i) => <span key={t} className="tick" style={{ left: `${(t - from) / (to - from) * 100}%` }}>
    {t / 1000}{i === times.length - 1 ? '초' : ''}</span>)}</>
}

/** 지금 씬의 재생 바. 코멘트를 쓸 때는 구간 양끝을, 평소에는 바 끝을 끌어 씬 길이를 바꾼다. */
export function Bar({ scene, ms, playing, range, locked, onSeek, onToggle, onRange, onLength }: {
  scene: Scene; ms: number; playing: boolean; range: [number, number] | null; locked: boolean
  onSeek(ms: number): void; onToggle(): void; onRange(range: [number, number]): void; onLength(ms: number): void
}) {
  const track = useRef<HTMLDivElement>(null)
  const [length, setLength] = useState<number | null>(null)
  const latest = useRef<number | null>(null)
  const at = (t: number): string => `${Math.min(1, t / scene.ms) * 100}%`
  const frames = keyframes(scene)
  const before = frames.findLast((t) => t < ms - 1) ?? 0
  const after = frames.find((t) => t > ms + 1) ?? scene.ms
  const time = (fraction: number): number => Math.round(Math.min(1, Math.max(0, fraction)) * scene.ms / 10) * 10
  return <div className="bar">
    <Play playing={playing} onClick={onToggle} />
    <span className="time">{seconds(length ?? ms)}</span>
    <div className="track" ref={track} onPointerDown={dragX(track, (f) => onSeek(time(f)))}>
      <i className="rail" />
      {range ? <>
        <i className="range" style={{ left: at(range[0]), right: `calc(100% - ${at(range[1])})` }} />
        <b className="grip" aria-label="구간 시작" style={{ left: at(range[0]) }} onPointerDown={dragX(track, (f) => onRange([Math.min(time(f), range[1] - 50), range[1]]))} />
        <b className="grip" aria-label="구간 끝" style={{ left: at(range[1]) }} onPointerDown={dragX(track, (f) => onRange([range[0], Math.max(time(f), range[0] + 50)]))} />
      </> : <>
        <i className="done" style={{ width: at(ms) }} />
        {!locked && <b className="end" title="끌어서 씬 길이 바꾸기" onPointerDown={dragX(track, (f) => {
          latest.current = Math.max(500, Math.round(f * scene.ms / 50) * 50)
          setLength(latest.current)
        }, () => {
          if (latest.current !== null && latest.current !== scene.ms) onLength(latest.current)
          latest.current = null
          setLength(null)
        })} />}
      </>}
      <i className={range ? 'head plain' : 'head'} style={{ left: at(ms) }} />
      <Ticks from={0} to={scene.ms} />
    </div>
    <button className="key" aria-label="이전 키프레임" title="이전 키프레임" onClick={() => onSeek(before)}><svg viewBox="0 0 34 16" width="34"><path d="M12 2v12L3 8z" /><path className="mark" d="M24 1l7 7-7 7-7-7z" /></svg></button>
    <button className="key" aria-label="다음 키프레임" title="다음 키프레임" onClick={() => onSeek(after)}><svg viewBox="0 0 34 16" width="34"><path className="mark" d="M10 1l7 7-7 7-7-7z" /><path d="M22 2v12l9-6z" /></svg></button>
  </div>
}
