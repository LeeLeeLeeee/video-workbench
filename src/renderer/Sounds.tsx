import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { mixClip, sceneStart, silenceMs, tailGain } from '../core/sound'
import type { Edit, PickedSound } from '../preload/api'
import { resolveScene } from '../shared/time'
import type { At, Scene, SoundClip, SoundInfo, SoundLibrary, SoundSamples, Video } from '../shared/types'
import { listen } from './audio'
import { TRACK } from './Bar'
import { decibels, nextId, panText, seconds } from './model'
import { FRAME, moveStarts, unlink } from './timing'
import { dragBy, type MenuAt, type MenuItem } from './ui'

export const BACKGROUND = '배경음'
const LANES = 62
const GAP = 2
const SNAP = 8
const VOLUMES = [12, 9, 6, 3, 0, -3, -6, -9, -12, -18, -24, -30]
const QUIET = -40
const LOUD = 12
const FADES: [number, number][] = [[0, 0], [300, 300], [800, 1500], [1500, 3000]]

const multiple = (e: PointerEvent) => e.shiftKey || e.metaKey || e.ctrlKey
const today = (): string => new Date().toLocaleDateString('sv')
const volumes = (now: number, set: (db: number) => void): MenuItem[] =>
  [...new Set([...VOLUMES, now])].sort((a, b) => b - a).map((db) => ({ label: decibels(db), on: db === now, act: () => set(db) }))
const fadeText = ([rise, fall]: [number, number]): string => (rise || fall ? `페이드 ${rise / 1000} / ${fall / 1000}초` : '페이드 없음')

/** 배경음은 작게 깔아서 그대로 그리면 보이지 않는다. */
const BACKGROUND_ZOOM = 8

/** samples의 from(샘플)부터 count개를 width에 맞춰 그린다. loop면 끝에서 처음으로 돌아간다. */
function Wave({ samples, from, count, width, height, gain, on, loop, end = 0, tail = 0 }: { samples: Float32Array[]; from: number; count: number; width: number; height: number; gain: number; on: boolean; loop?: boolean; end?: number; tail?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const paper = canvas.current?.getContext('2d')
    if (!paper) return
    paper.clearRect(0, 0, width * 2, height * 2)
    paper.fillStyle = getComputedStyle(canvas.current!).color
    const bars = Math.floor(width / 4)
    for (let n = 0; n < bars; n++) {
      let top = 0
      for (let i = Math.floor(from + n / bars * count); i < from + (n + 1) / bars * count; i++) {
        const at = loop ? i % samples[0].length : i
        const value = Math.max(Math.abs(samples[0][at] ?? 0), Math.abs(samples[1]?.[at] ?? 0))
        top = Math.max(top, tail ? value * tailGain(end - at, tail) : value)
      }
      const tall = Math.max(1, Math.min(1, top * gain) * height * 2)
      paper.fillRect(n * 8, height - tall / 2, 4, tall)
    }
    if (!tail || !count || end - tail >= from + count) return
    paper.strokeStyle = '#ffdcaa'
    paper.lineWidth = 2
    paper.beginPath()
    paper.moveTo((end - tail - from) / count * width * 2, 1)
    paper.lineTo((end - from) / count * width * 2, height * 2 - 1)
    paper.stroke()
  }, [samples, from, count, width, height, gain, on, loop, end, tail])
  return <canvas ref={canvas} width={width * 2} height={height * 2} style={{ width, height }} />
}

interface Shown { clip: SoundClip; scene: number; lane: number; /** 이 씬에서 시작하고 끝나는 시각(ms). */ from: number; to: number; end: number; tail: number }

/** 이 씬에서 들리는 소리. 앞 씬에서 넘어온 것도 넣고, 겹치면 줄을 나눈다. */
function shownIn(scenes: Scene[], index: number, library: SoundLibrary, samples: SoundSamples): Shown[] {
  const ends: number[] = []
  const base = sceneStart(scenes, index) / 48
  const limit = sceneStart(scenes, scenes.length) / 48 - base
  return scenes.slice(0, index + 1).flatMap((scene, n) => resolveScene(scene).sounds?.flatMap((s, i) => {
    if (s.hidden && s.at.ms >= scene.ms) return []
    const from = sceneStart(scenes, n) / 48 - base + s.at.ms
    const length = Math.max(0, (samples[s.sound]?.[0].length ?? 0) / 48 - (library[s.sound]?.skip ?? 0))
    const end = Math.min(from + length, limit)
    const tail = Math.max(0, Math.min(s.fadeOut ?? 0, end - from))
    return { clip: scene.sounds![i]!, scene: n, lane: 0, from, to: from + Math.max(length, FRAME), end, tail }
  }) ?? []).filter((s) => s.scene === index || s.to > 0).sort((a, b) => a.from - b.from).map((s) => {
    const free = ends.findIndex((end) => end <= s.from)
    const lane = free < 0 ? ends.length : free
    ends[lane] = s.to
    return { ...s, lane }
  })
}

/** 스토리보드 자리에 나오는 소리 줄. 재생 바와 같은 너비로 시각을 맞춘다. */
export function Sounds({ video, scenes, index, library, samples, ms, locked, picked, onPicked, onDelete, onDraft, onSave, onEdit, onScene, onMenu, onAct }: {
  video: Video; scenes: Scene[]; index: number; library: SoundLibrary; samples: SoundSamples; ms: number; locked: boolean
  /** 고른 소리의 id. 배경음이면 BACKGROUND. */
  picked: string[]; onPicked(ids: string[]): void; onDelete(ids: string[]): void
  onDraft(scene: Scene): void; onSave(scene: Scene): void; onEdit(edit: Edit): void; onScene(index: number, clip: string): void
  onMenu(menu: MenuAt): void; onAct(work: Promise<unknown>): Promise<boolean>
}) {
  const scene = scenes[index]!
  const [form, setForm] = useState<{ name: string; info: SoundInfo; done(info: SoundInfo): void } | null>(null)
  const hearing = useRef<{ stop(): void } | null>(null)
  useEffect(() => () => hearing.current?.stop(), [])
  const px = (t: number): number => t / scene.ms * TRACK
  const shown = shownIn(scenes, index, library, samples)
  const lanes = Math.max(1, ...shown.map((s) => s.lane + 1))
  const height = Math.min(30, Math.max(8, (LANES - GAP * (lanes - 1)) / lanes))
  const group = shown.filter((s) => s.scene === index && picked.includes(s.clip.id))
  const chosen = group.find((s) => s.clip.id === picked.at(-1)) ?? group[0]
  const mono = group.every(s => samples[s.clip.sound]?.length === 1)
  const margin = mono ? 180 : 130
  const [delta, setDelta] = useState<number | null>(null)
  const total = sceneStart(scenes, scenes.length) / 48
  const start = sceneStart(scenes, index) / 48
  const background = video.backgroundSound
  const label = (name: string) => samples[name]?.length === 2 ? name + ' · 스테레오' : name

  const setClip = (id: string, change: (clip: SoundClip) => SoundClip): Scene => ({ ...scene, sounds: scene.sounds?.map((s) => (s.id === id ? change(s) : s)) })
  const near = (t: number): string | undefined => scene.markers?.map((m) => ({ id: m.id, gap: Math.abs(px(m.ms - t)) })).filter((m) => m.gap <= SNAP).sort((a, b) => a.gap - b.gap)[0]?.id
  /** 마커 가까이면 마커에 연결하고, 아니면 그 시각에 놓는다. */
  const place = (t: number): At => {
    const at = Math.round(Math.min(scene.ms - FRAME, Math.max(0, t)))
    const marker = near(at)
    return marker ? { marker } : { ms: at }
  }

  const drag = (s: Shown) => {
    let next = scene
    return dragBy((dx) => {
      onPicked([s.clip.id])
      const by = Math.round(dx / TRACK * scene.ms / 10) * 10
      next = 'ms' in s.clip.at ? setClip(s.clip.id, (c) => ({ ...c, at: place(s.from + by) }))
        : moveStarts(scene, { effects: [], sounds: [s.clip.id] }, Math.min(scene.ms - FRAME - s.from, Math.max(-s.from, by)))
      onDraft(next)
    }, (moved) => { if (moved) onSave(next); else onPicked([s.clip.id]) })
  }
  const dragVolume = (e: PointerEvent) => {
    if (multiple(e)) return
    const levels = group.map((s) => s.clip.volume)
    const low = Math.min(0, QUIET - Math.min(...levels))
    const high = Math.max(0, LOUD - Math.max(...levels))
    let next = scene
    return dragBy((_dx, dy) => {
      const by = Math.min(high, Math.max(low, Math.round(-dy / 2) / 2))
      setDelta(by)
      next = by === 0 ? scene : { ...scene, sounds: scene.sounds?.map((c) => picked.includes(c.id) ? { ...c, volume: c.volume + by } : c) }
      onDraft(next)
    }, (moved) => {
      setDelta(null)
      if (moved) onSave(next)
    })(e)
  }

  /** 프로젝트에 있는 소리나 새 파일을 고른다. */
  const choose = (e: { currentTarget: HTMLElement }, use: (name: string, added?: SoundLibrary) => void, more: MenuItem[] = []): void => {
    const { left, top } = e.currentTarget.getBoundingClientRect()
    const add = ({ name, file }: PickedSound): void => setForm({ name, info: { file, skip: 0, source: '', license: '', checked: '' }, done: (info) => use(name, { ...library, [name]: info }) })
    onMenu({ x: left, y: top, items: [
      { label: 'WAV 파일 고르기…', act: () => void onAct(window.film.pickSound().then((file) => { if (file) add(file) })) },
      ...Object.keys(library).map((name) => ({ label: label(name), act: () => use(name) })), ...more
    ] })
  }
  const addClip = (name: string, sounds?: SoundLibrary): void => {
    const id = nextId((scene.sounds ?? []).map((s) => s.id), 's')
    onEdit({ ...(sounds && { sounds }), scenes: { [scene.id]: { ...scene, sounds: [...scene.sounds ?? [], { id, sound: name, at: place(ms), volume: 0 }] } } })
    onPicked([id])
  }
  const setBackground = (change: Partial<NonNullable<Video['backgroundSound']>>, sounds?: SoundLibrary): void =>
    onEdit({ ...(sounds && { sounds }), video: { ...video, backgroundSound: { sound: '', volume: -20, fade: [800, 1500], ...background, ...change } } })
  const editInfo = (name: string): void => setForm({ name, info: library[name]!, done: (info) => onEdit({ sounds: { ...library, [name]: info } }) })
  const infoItem = (name: string): MenuItem => ({ label: '출처와 허락 조건', off: !library[name], act: () => editInfo(name) })

  const hear = (clip: SoundClip): void => {
    hearing.current?.stop()
    hearing.current = listen(mixClip({ video, scenes, assets: {}, comments: [], sounds: library, samples }, index, clip.id), 0)
  }
  const fading = (s: Shown, ms: number): Scene => {
    const fadeOut = Math.max(0, Math.min(ms, Math.ceil(s.end - s.from)))
    if (fadeOut === (s.clip.fadeOut ?? 0)) return scene
    return setClip(s.clip.id, ({ fadeOut: _old, ...clip }) => fadeOut ? { ...clip, fadeOut } : clip)
  }
  const dragTail = (s: Shown) => {
    let next = scene
    return dragBy((dx) => {
      const ms = s.tail - dx / TRACK * scene.ms
      next = fading(s, dx > 0 && px(ms) <= 6 ? 0 : Math.round(ms / 10) * 10)
      onDraft(next)
    }, (moved) => { if (moved) onSave(next) })
  }
  const tailMenu = (s: Shown, x: number, y: number): void => {
    const max = Math.ceil(s.end - s.from)
    const values = new Set([0, 100, 300, 800, Math.ceil(s.tail)].map(n => Math.min(n, max)))
    onMenu({ x, y, items: [...values].sort((a, b) => a - b).map(n => ({
      label: n ? `마지막 ${n}ms` : '줄이지 않음', on: n === Math.ceil(s.tail), act: () => onSave(fading(s, n))
    })) })
  }
  const under = (items: MenuItem[]) => (e: { currentTarget: HTMLElement }): void => {
    const { left, top } = e.currentTarget.getBoundingClientRect()
    onMenu({ x: left, y: top - items.length * 32 - 14, items })
  }
  const directions = (['left', undefined, 'right'] as const).map(pan => ({
    label: panText(pan), on: group.every(s => s.clip.pan === pan),
    act: () => onSave({ ...scene, sounds: scene.sounds?.map(c => {
      if (!picked.includes(c.id)) return c
      const { pan: old, ...clip } = c
      return pan ? { ...clip, pan } : clip
    }) })
  }))
  const skips = (name: string): MenuItem[] => {
    const now = library[name]?.skip ?? 0
    const found = samples[name] ? silenceMs(samples[name]) : 0
    return [...new Set([0, found, now])].sort((a, b) => a - b).map((skip) => ({
      label: skip === 0 ? '건너뛰지 않음' : `${skip}ms${skip === found ? ' · 잰 길이' : ''}`, on: skip === now, act: () => onEdit({ sounds: { ...library, [name]: { ...library[name]!, skip } } })
    }))
  }

  return <section className="sounds" aria-label="소리">
    <h2>소리</h2><h2 className="low">배경음</h2>
    <div className="lanes" onPointerDown={() => onPicked([])}>
      {Array.from({ length: lanes }, (_, n) => <i key={n} className="lane" style={{ top: n * (height + GAP), height }} />)}
      {shown.map((s) => {
        const own = s.scene === index
        const [left, right] = [Math.max(0, px(s.from)), Math.min(TRACK, px(s.to))]
        const over = s.to - scene.ms
        const cut = start + s.to - total
        const name = s.clip.sound
        const skip = library[name]?.skip ?? 0
        const tail = Math.ceil(s.tail)
        const endsHere = s.end <= scene.ms + FRAME
        const on = own && picked.includes(s.clip.id)
        const linked = !('ms' in s.clip.at)
        return <div key={`${s.scene}-${s.clip.id}`} role="button" tabIndex={0} aria-label={`소리 ${name}`} className={`sound${own ? '' : ' past'}${on ? ' on' : ''}${linked && own ? ' linked' : ''}`}
          title={own ? `${label(name)} · ${seconds(s.from)}초 · Shift 또는 ⌘를 누르고 여러 소리 선택` : `씬 ${s.scene + 1}에서 시작한 ${name}. 누르면 그 씬으로 갑니다`}
          style={{ left, width: Math.max(6, right - left), top: s.lane * (height + GAP), height }}
          onPointerDown={(e) => {
            e.stopPropagation()
            if (e.button !== 0) return
            if (!own) return onScene(s.scene, s.clip.id)
            if (locked) return onPicked([s.clip.id])
            if (!multiple(e)) return drag(s)(e)
            e.preventDefault()
            const ids = group.map((item) => item.clip.id)
            onPicked(on ? ids.filter((id) => id !== s.clip.id) : [...ids, s.clip.id])
          }}
          onKeyDown={(e) => { if (e.key === 'Enter') { if (own) onPicked([s.clip.id]); else onScene(s.scene, s.clip.id) } }}
          onContextMenu={(e) => {
            e.preventDefault()
            if (!own || locked) return
            if (on && group.length > 1) return onMenu({ x: e.clientX, y: e.clientY, items: [
              { label: `${group.length}개 삭제`, act: () => onDelete(picked) }
            ] })
            onPicked([s.clip.id])
            onMenu({ x: e.clientX, y: e.clientY, items: [
              { label: tail ? `여운 줄이기 · ${tail}ms` : '여운 줄이기…', off: s.end <= s.from, act: () => tailMenu(s, e.clientX, e.clientY) },
              { label: '연결 풀기', off: !linked, act: () => onSave(unlink(scene, s.clip.id)) }, infoItem(name),
              { label: '삭제', act: () => onDelete([s.clip.id]) }
            ] })
          }}>
          {samples[name] && <Wave samples={samples[name]} from={Math.round((skip + Math.max(0, -s.from)) * 48)} end={Math.round((skip + s.end - s.from) * 48)} tail={Math.round(s.tail * 48)} count={(Math.min(scene.ms, s.to) - Math.max(0, s.from)) * 48}
            width={Math.max(4, Math.round(right - left))} height={height} gain={10 ** (s.clip.volume / 20)} on={on} />}
          <span>{tail && endsHere ? `여운 ${tail}ms · ` : ''}{own ? label(name) : `← 씬 ${s.scene + 1} · ${label(name)}`}</span>
          {!(tail && endsHere) && over > FRAME && (cut > FRAME && index === scenes.length - 1 ? <span className="over cut">{(cut / 1000).toFixed(1)}초 잘림</span> : index < scenes.length - 1 && <span className="over">다음 씬으로 {(over / 1000).toFixed(1)}초 →</span>)}
          {on && !locked && <b className="level" style={{ top: `${(LOUD - s.clip.volume) / (LOUD - QUIET) * 100}%` }} aria-label="소리 크기" title="위아래로 끌어 크기 바꾸기" onPointerDown={dragVolume} />}
          {on && !locked && group.length === 1 && s.end > s.from && endsHere &&
            <b className="tail" style={{ left: `clamp(0px, ${px(s.end - s.tail) - left - 6}px, 100% - min(12px, 42%))` }}
              aria-label="여운 줄이기" title="왼쪽으로 끌어 여운 줄이기" onPointerDown={(e) => { if (!multiple(e)) dragTail(s)(e) }} />}
        </div>
      })}
    </div>
    <button className={background ? `background${picked.includes(BACKGROUND) ? ' on' : ''}` : 'background empty'} aria-label="배경음"
      onClick={(e) => { if (background) onPicked([BACKGROUND]); else choose(e, (sound, added) => { setBackground({ sound }, added); onPicked([BACKGROUND]) }) }}>
      {background && samples[background.sound] && <Wave samples={samples[background.sound].map(channel => channel.subarray((library[background.sound]?.skip ?? 0) * 48))} from={start * 48} count={scene.ms * 48} width={TRACK} height={28} gain={BACKGROUND_ZOOM * 10 ** (background.volume / 20)} on={picked.includes(BACKGROUND)} loop />}
      <span>{background ? label(background.sound) : '+ 배경음 넣기'}</span>
    </button>
    {chosen && !locked && <div className="tune" style={{ left: Math.min(TRACK - margin, Math.max(margin, px((Math.max(0, chosen.from) + Math.min(scene.ms, chosen.to)) / 2))), top: chosen.lane * (height + GAP) - 36 }}>
      {group.length > 1 ? <span>{group.length}개 {delta ? `모두 ${Math.abs(delta)} dB ${delta < 0 ? '낮춤' : '높임'}` : '선택 · 흰 선을 끌어 함께 조절'}</span> : (
        <button title="소리 크기" onClick={under(volumes(chosen.clip.volume, (volume) => onSave(setClip(chosen.clip.id, (c) => ({ ...c, volume })))))}>{decibels(chosen.clip.volume)} ▾</button>
      )}
      {mono && <button title="소리 방향" onClick={under(directions)}>{directions.find(d => d.on)?.label ?? '방향'} ▾</button>}
      {group.length === 1 && <>
        <button title="파일 앞의 무음을 건너뛰는 길이. 이 소리를 쓰는 모든 곳에 적용됩니다" disabled={!library[chosen.clip.sound]} onClick={under(skips(chosen.clip.sound))}>앞 무음 {library[chosen.clip.sound]?.skip ?? 0}ms ▾</button>
        <button onClick={() => hear(chosen.clip)}>듣기</button>
      </>}
    </div>}
    {background && picked.includes(BACKGROUND) && <div className="tune" style={{ left: TRACK / 2, top: 30 }}>
      <button title="배경음 바꾸기" onClick={(e) => choose(e, (sound, added) => setBackground({ sound }, added), [infoItem(background.sound), { label: '배경음 빼기', act: () => {
        const { backgroundSound: _background, ...rest } = video
        onPicked([])
        onEdit({ video: rest })
      } }])}>{background.sound} ▾</button>
      <button title="소리 크기" onClick={under(volumes(background.volume, (volume) => setBackground({ volume })))}>{decibels(background.volume)} ▾</button>
      <button title="처음에 커지고 끝에 작아지는 시간" onClick={under(FADES.map((fade) => ({ label: fadeText(fade), on: String(fade) === String(background.fade), act: () => setBackground({ fade }) })))}>{fadeText(background.fade)} ▾</button>
    </div>}
    <button className="new" disabled={locked} onClick={(e) => choose(e, addClip)}>소리 추가</button>
    <div className="walk">
      <button aria-label="앞 씬" disabled={index === 0} onClick={() => onScene(index - 1, '')}>‹</button>
      <strong title={scene.title}>{index + 1} {scene.title}</strong>
      <button aria-label="뒤 씬" disabled={index === scenes.length - 1} onClick={() => onScene(index + 1, '')}>›</button>
    </div>
    {form && <Info name={form.name} info={form.info} onClose={() => setForm(null)} onDone={(info) => { setForm(null); form.done(info) }} />}
  </section>
}

function Info({ name, info, onClose, onDone }: { name: string; info: SoundInfo; onClose(): void; onDone(info: SoundInfo): void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [source, setSource] = useState(info.source)
  const [license, setLicense] = useState(info.license)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog className="replacement" ref={dialog} aria-labelledby="sound-title" onKeyDown={(e) => e.stopPropagation()} onCancel={onClose}>
    <form onSubmit={(e) => { e.preventDefault(); onDone({ ...info, source: source.trim(), license: license.trim(), checked: license.trim() ? today() : '' }) }}>
      <h2 id="sound-title">{name}</h2>
      <label>출처<input autoFocus placeholder="직접 녹음, 받은 주소" value={source} onChange={(e) => setSource(e.target.value)} /></label>
      <label>허락 조건<input placeholder="직접 제작, CC0" value={license} onChange={(e) => setLicense(e.target.value)} /></label>
      <p>비워 두면 자동 검수가 알려 줍니다.</p>
      <footer><button type="button" onClick={onClose}>취소</button><button className="main">저장</button></footer>
    </form>
  </dialog>
}
