// 여러 화면이 함께 쓰는 작은 조각.
import { useEffect, useRef, useState, type RefObject } from 'react'
import type { Motion } from '../shared/types'
import type { Listening } from './audio'

export interface MenuItem { label: string; on?: boolean; off?: boolean; act(): void }
interface CutChoice { motion: Motion; selected: number; pick(n: number): void }
export interface MenuAt { x: number; y: number; items: MenuItem[]; cuts?: CutChoice }

const PAGE = 6
function StartCuts({ choice, close }: { choice: CutChoice; close(): void }) {
  const { motion, selected, pick } = choice
  const [page, setPage] = useState(Math.floor((selected - 1) / PAGE))
  const count = motion.durations.length
  const start = page * PAGE
  const scale = 40 / Math.max(motion.width, motion.height)
  return <div className={count > PAGE ? 'start-cuts paged' : 'start-cuts'}>
    시작 컷
    {count > PAGE && <button aria-label="이전 컷" disabled={!page} onClick={() => setPage(page - 1)}>‹</button>}
    {motion.durations.slice(start, start + PAGE).map((_, i) => {
      const n = start + i + 1
      return <button key={n} aria-label={`${n}컷부터 재생`} aria-pressed={n === selected}
        className={n === selected ? 'on' : ''} onClick={() => { close(); pick(n) }}>
        <span style={{ width: motion.width * scale, height: motion.height * scale, backgroundImage: `url("${motion.src}")`,
          backgroundSize: `${count * 100}% 100%`, backgroundPosition: `${100 * (n - 1) / (count - 1)}% 0` }} />
        {n}
      </button>
    })}
    {count > PAGE && <button aria-label="다음 컷" disabled={start + PAGE >= count} onClick={() => setPage(page + 1)}>›</button>}
  </div>
}

const ROW = 32

export function Menu({ menu, onClose }: { menu: MenuAt; onClose(): void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  const left = Math.min(menu.x, 1280 - (menu.cuts ? 450 : 180))
  const top = Math.max(4, Math.min(menu.y, 800 - menu.items.length * ROW - 16 - (menu.cuts ? 80 : 0)))
  return <div className="veil" onPointerDown={onClose} onContextMenu={(e) => { e.preventDefault(); onClose() }}>
    <div className="menu" role="menu" style={{ left, top }} onPointerDown={(e) => e.stopPropagation()}>
      {menu.items.map((item) => <button key={item.label} role="menuitem" className={item.on ? 'on' : ''} disabled={item.off}
        onClick={() => { onClose(); item.act() }}>{item.label}</button>)}
      {menu.cuts && <StartCuts key={menu.items.find(i => i.on)?.label} choice={menu.cuts} close={onClose} />}
    </div>
  </div>
}

export const Play = ({ playing, onClick }: { playing: boolean; onClick(): void }) =>
  <button className="play" aria-label={playing ? '멈춤' : '재생'} onClick={onClick}>
    <svg viewBox="0 0 14 14" width="14">{playing ? <path d="M2 1h4v12H2zM8 1h4v12H8z" /> : <path d="M2 0l11 7-11 7z" />}</svg>
  </button>

export const Lock = () => <svg className="lock" viewBox="0 0 12 14" width="11" aria-label="잠김">
  <path d="M3 6V4a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" strokeWidth="2" /><rect y="6" width="12" height="8" rx="2" /></svg>

/** 재생하는 동안 프레임마다 흐른 시간을 넘긴다. false를 돌려주면 멈춘다. */
function follow(sound: Listening, onFrame: (elapsed: number) => boolean): () => void {
  let frame = requestAnimationFrame(function step() {
    if (onFrame(sound.ms())) frame = requestAnimationFrame(step)
  })
  return () => { cancelAnimationFrame(frame); sound.stop() }
}

/** 영상 전체를 이어서 재생한다. 시각은 지금 씬 안의 ms이고, 씬이 끝나면 onScene으로 다음 씬을 알린다. */
export function useTimeline({ starts, end, index, sound, play, onScene }: {
  /** 씬마다 영상에서 시작하는 시각. */
  starts: number[]; end: number; index: number
  /** 바뀌면 재생하던 소리를 새로 튼다. */
  sound: unknown
  play(ms: number): Listening; onScene(index: number): void
}): { ms: number; playing: boolean; seek(ms: number): void; toggle(): void; pause(): void } {
  const [ms, setMs] = useState(0)
  const [playing, setPlaying] = useState(false)
  const now = useRef({ ms, index, play, onScene })
  now.current = { ms, index, play, onScene }
  useEffect(() => {
    if (!playing) return
    const begin = starts[now.current.index]! + now.current.ms
    let shown = now.current.index
    return follow(now.current.play(begin), (elapsed) => {
      const at = Math.min(end, begin + elapsed)
      const scene = at === end ? shown : starts.findLastIndex((start) => start <= at)
      if (scene !== shown) now.current.onScene(shown = scene)
      setMs(at - starts[scene]!)
      if (at === end) setPlaying(false)
      return at < end
    })
  }, [playing, sound, end])
  return {
    ms, playing,
    seek(value) { setPlaying(false); setMs(Math.max(0, value)) },
    toggle() { if (!playing && starts[index]! + ms >= end) setMs(0); setPlaying(!playing) },
    pause() { setPlaying(false) }
  }
}

/** from과 to 사이를 되풀이해 재생한다. */
export function useLoop([from, to]: [number, number], start: number, sound: unknown, play: (ms: number) => Listening): {
  ms: number; playing: boolean; seek(ms: number): void; toggle(): void
} {
  const [ms, setMs] = useState(start)
  const [playing, setPlaying] = useState(false)
  const now = useRef({ ms, play })
  now.current = { ms, play }
  useEffect(() => {
    if (!playing) return
    const begin = now.current.ms >= to ? from : now.current.ms
    return follow(now.current.play(begin), (elapsed) => {
      setMs(from + (begin - from + elapsed) % (to - from))
      return true
    })
  }, [playing, sound, from, to])
  return { ms, playing, seek(value) { setPlaying(false); setMs(Math.min(to, Math.max(from, value))) }, toggle() { setPlaying(!playing) } }
}

/** 누른 채 끄는 동안 가로 위치를 0~1로 알려 준다. */
export function dragX(area: RefObject<HTMLElement | null>, onMove: (fraction: number) => void, onEnd?: () => void) {
  return (e: { clientX: number; button: number; preventDefault(): void; stopPropagation(): void }): void => {
    if (e.button !== 0 || !area.current) return
    e.preventDefault()
    e.stopPropagation()
    const { left, width } = area.current.getBoundingClientRect()
    const move = (event: { clientX: number }): void => onMove((event.clientX - left) / width)
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      onEnd?.()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    move(e)
  }
}

/** 누른 채 끈 거리를 알려 준다. 3픽셀이 안 되면 누른 것으로 본다. */
export function dragBy(onMove: (dx: number, dy: number) => void, onEnd: (moved: boolean) => void) {
  return (e: { clientX: number; clientY: number; button: number; preventDefault(): void; stopPropagation(): void }): void => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    let moved = false
    const move = (event: { clientX: number; clientY: number }): void => {
      const [dx, dy] = [event.clientX - e.clientX, event.clientY - e.clientY]
      moved ||= Math.hypot(dx, dy) >= 3
      if (moved) onMove(dx, dy)
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      onEnd(moved)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
}
