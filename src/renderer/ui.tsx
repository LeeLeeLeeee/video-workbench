// 여러 화면이 함께 쓰는 작은 조각.
import { useEffect, useRef, useState, type RefObject } from 'react'

export interface MenuItem { label: string; on?: boolean; off?: boolean; act(): void }
export interface MenuAt { x: number; y: number; items: MenuItem[] }

const ROW = 32

export function Menu({ menu, onClose }: { menu: MenuAt; onClose(): void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  const left = Math.min(menu.x, 1280 - 180)
  const top = Math.min(menu.y, 800 - menu.items.length * ROW - 16)
  return <div className="veil" onPointerDown={onClose} onContextMenu={(e) => { e.preventDefault(); onClose() }}>
    <div className="menu" role="menu" style={{ left, top }} onPointerDown={(e) => e.stopPropagation()}>
      {menu.items.map((item) => <button key={item.label} role="menuitem" className={item.on ? 'on' : ''} disabled={item.off}
        onClick={() => { onClose(); item.act() }}>{item.label}</button>)}
    </div>
  </div>
}

export const Play = ({ playing, onClick }: { playing: boolean; onClick(): void }) =>
  <button className="play" aria-label={playing ? '멈춤' : '재생'} onClick={onClick}>
    <svg viewBox="0 0 14 14" width="14">{playing ? <path d="M2 1h4v12H2zM8 1h4v12H8z" /> : <path d="M2 0l11 7-11 7z" />}</svg>
  </button>

export const Lock = () => <svg className="lock" viewBox="0 0 12 14" width="11" aria-label="잠김">
  <path d="M3 6V4a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" strokeWidth="2" /><rect y="6" width="12" height="8" rx="2" /></svg>

/** 재생하는 동안 시각을 옮긴다. 끝에 닿으면 멈추거나 처음으로 돌아간다. */
export function usePlayback([from, to]: [number, number], loop: boolean, start = from): {
  ms: number; playing: boolean; seek(ms: number): void; toggle(): void; pause(): void
} {
  const [ms, setMs] = useState(start)
  const [playing, setPlaying] = useState(false)
  const now = useRef(ms)
  now.current = ms
  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    let frame = requestAnimationFrame(function step(time) {
      const next = now.current + Math.max(0, time - last)
      last = time
      if (next >= to && !loop) {
        setMs(to)
        setPlaying(false)
        return
      }
      setMs(next >= to ? from : next)
      frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing, from, to, loop])
  return {
    ms, playing,
    seek(value) { setPlaying(false); setMs(Math.min(to, Math.max(from, value))) },
    toggle() { if (!playing && ms >= to) setMs(from); setPlaying(!playing) },
    pause() { setPlaying(false) }
  }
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
