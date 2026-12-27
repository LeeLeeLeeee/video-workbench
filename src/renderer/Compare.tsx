import { useEffect, useRef, useState } from 'react'
import { drawFrame, type DrawAssets } from '../core/draw'
import type { Box, Issue, Scene } from '../shared/types'
import { Ticks } from './Bar'
import { changedRange, changes, itemName, seconds, type SoundLength } from './model'
import type { Listening } from './audio'
import { dragX, Play, useLoop } from './ui'

const SCALE = 2

function Version({ scene, ms, assets, marked, tone, issue }: { scene: Scene; ms: number; assets: DrawAssets; marked: string[]; tone: string; issue?: Issue }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [boxes, setBoxes] = useState<Box[]>([])
  useEffect(() => { if (canvas.current) setBoxes(drawFrame(canvas.current, scene, Math.min(ms, scene.ms - 1), assets)) }, [scene, ms, assets])
  return <div className="version">
    <canvas ref={canvas} width={1920} height={1080} />
    {boxes.filter((b) => marked.includes(b.id)).map((b) => <Frame key={b.id} box={b} tone={tone} scale={SCALE} />)}
    {issue && issue.boxes.map((b) => <Frame key={`issue-${b.id}`} box={b} tone="bad" scale={SCALE} />)}
  </div>
}

export const Frame = ({ box, tone, scale }: { box: Box; tone: string; scale: number }) =>
  <i className={`frame ${tone}`} style={{ left: box.x * scale - 4, top: box.y * scale - 4, width: box.w * scale + 8, height: box.h * scale + 8 }} />

/** 바뀐 구간만 두 버전을 같은 시각으로 재생한다. */
export type VersionName = '이전 버전' | '새 버전'

export function Compare({ before, after, assets, issues, length, listen, onClose, onApprove, onReject, onAgain }: {
  before: Scene; after: Scene; assets: DrawAssets; issues: Issue[] | null; length: SoundLength
  listen(version: VersionName, from: number, loop: [number, number]): Listening
  onClose(): void; onApprove(): void; onReject(): void; onAgain(text: string, range: [number, number]): void
}) {
  const list = changes(before, after, length)
  const [from, to] = changedRange(before, after, list, length)
  const clip = list.find((c) => c.before || c.after)
  const [voice, setVoice] = useState<VersionName>('새 버전')
  const { ms, playing, seek, toggle } = useLoop([from, to], clip ? Math.min(to, (clip.start ?? (clip.after ?? clip.before)![0]) + 60) : from, voice, (at) => listen(voice, at, [from, to]))
  const voiced = before.sounds?.length || after.sounds?.length
  const title = (name: VersionName) => <button aria-pressed={voice === name} title={`${name}의 소리 듣기`} onClick={() => setVoice(name)}>{name}{voiced && voice === name ? ' · 소리' : ''}</button>
  const track = useRef<HTMLDivElement>(null)
  const [asking, setAsking] = useState(false)
  const marked = [...new Set(list.map((c) => c.item))]
  const still = [...new Set(after.items.filter((i) => !marked.includes(i.id)).map((i) => itemName(after, i.id)))]
  const kept = still.slice(0, 4).join(', ') + (still.length > 4 ? ` 외 ${still.length - 4}개` : '')
  const at = (t: number): string => `${Math.min(1, Math.max(0, (t - from) / (to - from))) * 100}%`
  const row = (name: string, span: [number, number] | undefined, tone: string) => <div className="row"><span>{name}</span><div>
    {span && clip && <i className={`clip ${tone}`} style={{ left: at(span[0]), right: `calc(100% - ${at(span[1])})` }}>{clip.label}</i>}</div></div>
  const send = (text: string): void => { if (text.trim()) onAgain(text.trim(), [from, to]) }
  return <main className="compare">
    <header><h2>{title('이전 버전')}</h2><h2 className="new">{title('새 버전')}</h2><p title={list.map((c) => c.text).join('\n')}>{list.slice(0, 2).map((c) => c.text).join('   ')}{list.length > 2 ? ` 외 ${list.length - 2}개` : ''}</p>
      <button onClick={onClose}>닫기</button></header>
    <div className="pair">
      <Version scene={before} ms={ms} assets={assets} marked={marked} tone="old" />
      <Version scene={after} ms={ms} assets={assets} marked={marked} tone="on" issue={issues?.find((i) => Math.abs(i.ms - ms) <= 250)} />
    </div>
    <div className="clips">
      <Play playing={playing} onClick={toggle} /><span className="time">{seconds(ms)}</span>
      <div className="track" ref={track} onPointerDown={dragX(track, (f) => seek(from + Math.min(1, Math.max(0, f)) * (to - from)))}>
        <i className="rail" /><i className="done" style={{ width: at(ms) }} /><i className="head long" style={{ left: at(ms) }} /><Ticks from={from} to={to} />
      </div>
      {row('이전 버전', clip?.before, 'old')}{row('새 버전', clip?.after, 'on')}
    </div>
    <footer>
      {asking ? <input autoFocus className="again" aria-label="더할 코멘트" placeholder="더 고칠 점" onBlur={() => setAsking(false)} onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) send(e.currentTarget.value)
        if (e.key === 'Escape') setAsking(false)
      }} /> : <><button onClick={() => setAsking(true)}>코멘트 추가</button>
        {!issues ? <p>검수 중</p> : issues.length > 0 ? <button className="issue" onClick={() => seek(issues[0].ms)}>검수 {issues.length}건 · {issues[0].message}</button>
          : <p>{kept && `변경 없음:  ${kept}`}</p>}</>}
      <button className="right" onClick={onReject}>반려</button><button className="main" onClick={onApprove}>승인</button>
    </footer>
  </main>
}
