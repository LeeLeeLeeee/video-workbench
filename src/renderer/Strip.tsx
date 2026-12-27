import { useEffect, useRef, useState } from 'react'
import { drawFrame, type DrawAssets } from '../core/draw'
import type { Scene } from '../shared/types'
import { Lock } from './ui'

export interface Card { scene: Scene; status: string; tone: 'todo' | 'done' | 'busy'; issues: number | null }

const SHOWN = 4

/** 씬이 가장 많이 보이는 때를 대표 그림으로 쓴다. */
function Thumb({ scene, assets, cover }: { cover?: string; scene: Scene; assets: DrawAssets }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const small = canvas.current?.getContext('2d')
    if (!small) return
    const full = document.createElement('canvas')
    full.width = 1920
    full.height = 1080
    drawFrame(full, scene, Math.round(scene.ms * 0.7), assets)
    small.imageSmoothingQuality = 'high'
    small.drawImage(full, 0, 0, 256, 144)
    if (cover) void window.film.cover(cover, small.canvas.toDataURL()).catch(console.error)
  }, [scene, assets, cover])
  return <canvas ref={canvas} width={256} height={144} />
}

export function Strip({ cover, cards, current, assets, onPick, onMenu, onMove, onRename, onIssue }: {
  cover?: string; cards: Card[]; current: number; assets: DrawAssets
  onPick(index: number): void; onMenu(index: number, x: number, y: number): void; onMove(from: number, to: number): void
  onRename(index: number, title: string): void; onIssue(index: number): void
}) {
  const [first, setFirst] = useState(0)
  const [naming, setNaming] = useState<number | null>(null)
  const last = Math.max(0, cards.length - SHOWN)
  useEffect(() => setFirst((f) => Math.min(last, Math.max(current - SHOWN + 1, Math.min(f, current)))), [current, last])
  const paged = cards.length > SHOWN
  return <div className="strip" aria-label="스토리보드">
    {paged && <button className="page" aria-label="앞 씬" disabled={first === 0} onClick={() => setFirst(first - 1)}>‹</button>}
    {cards.slice(first, first + SHOWN).map(({ scene, status, tone, issues }, i) => {
      const index = first + i
      return <div key={scene.id} role="button" tabIndex={0} aria-label={`씬 ${index + 1} ${scene.title}`} className={index === current ? 'card on' : 'card'} draggable={naming !== index}
        onClick={() => onPick(index)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) onPick(index) }}
        onContextMenu={(e) => { e.preventDefault(); onMenu(index, e.clientX, e.clientY) }}
        onDragStart={(e) => e.dataTransfer.setData('text/plain', String(index))} onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => { e.preventDefault(); const from = Number(e.dataTransfer.getData('text/plain')); if (from !== index) onMove(from, index) }}>
        <Thumb cover={index === 0 ? cover : undefined} scene={scene} assets={assets} />
        <div className="words">
          {naming === index ? <input autoFocus defaultValue={scene.title} aria-label="씬 이름" onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') { e.currentTarget.value = scene.title; e.currentTarget.blur() }
          }} onBlur={(e) => { setNaming(null); const title = e.currentTarget.value.trim(); if (title && title !== scene.title) onRename(index, title) }} />
            : <strong onDoubleClick={() => setNaming(index)}><span>{index + 1}</span>{scene.title}</strong>}
          <small className={tone}>{status}{tone === 'busy' && <Lock />}
            {issues === null ? <span>검수 중</span> : issues > 0 && <button className="issue" title="자동 검수에서 찾은 곳 보기" onClick={(e) => { e.stopPropagation(); onIssue(index) }}>검수 {issues}건</button>}
          </small>
        </div>
      </div>
    })}
    {paged && <button className="page" aria-label="뒤 씬" disabled={first === last} onClick={() => setFirst(first + 1)}>›</button>}
  </div>
}
