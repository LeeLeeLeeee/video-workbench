import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useChecks, useSoundChecks } from './checks'
import { contrastAt, firstCut, guideOffset, prepareAssets, type DrawAssets } from '../core/draw'
import { toScene } from '../core/motion'
import { mixSound, sceneStart } from '../core/sound'
import type { AgentTool, Edit, View } from '../preload/api'
import { replacementProblems } from '../shared/replacement'
import { outsideScene, resolveScene } from '../shared/time'
import { drawOrder, layersOf } from '../shared/background'
import type { Asset, BundleInfo, Comment, FilmRoom, Item, Point, Project, Scene, SoundSamples, Transition } from '../shared/types'
import { listen } from './audio'
import { RoomPicker, type RoomPreview } from './RoomPicker'
import { Portrait } from './PortraitPanel'
import { caption, dialogue, placeFace, resizeAsset, splitFace } from './portrait'
import { canSplitCaption, splitCaption } from './captionTime'
import { movesFor, type Move } from './movement'
import { Bar } from './Bar'
import { Compare } from './Compare'
import { BASE_POSE, commentRange, isAsset, isText, itemKeys, itemName, lineTiming, hiddenWork, mergeNotice, mergeScenes, moveItem, moveScene, nextId, placeBackground, removeItem, reorderItem, resizeBackground, seconds, setAnimation, setStartCut, setLength, trimForMerge, withBackground, withItem } from './model'
import { BACKGROUND, Sounds } from './Sounds'
import { INK } from '../core/contrast'
import { Stage, type Tool } from './Stage'
import { Start } from './Start'
import { Guide } from './Guide'
import { Strip, type Card } from './Strip'
import { Menu, useTimeline, type MenuAt } from './ui'

const TOOLS: Tool[] = ['선택', '에셋 추가', '텍스트', '라인 드로잉', '코멘트']
const SPEEDS = [0.5, 0.75, 0.8, 1, 1.25, 1.5, 2]
const TRANSITIONS: Transition[] = ['컷', '페이드', '디더 디졸브']
const AGENTS: { id: AgentTool; label: string }[] = [{ id: 'claude', label: 'Claude' }, { id: 'codex', label: 'Codex' }]
const PER_PAGE = 8

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const base = (path: string): string => path.split('/').at(-1) ?? path

export function App() {
  const [view, setView] = useState<View | null>(null)
  const [assets, setAssets] = useState<DrawAssets | null>(null)
  const [samples, setSamples] = useState<SoundSamples>({})
  const [starting, setStarting] = useState(false)
  const [fresh, setFresh] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [problem, setProblem] = useState('')
  const loadAssets = useCallback(async () => {
    const next = await prepareAssets(await window.film.assets())
    setAssets(next)
    return next
  }, [])
  const show = useCallback(async (next: View | null) => {
    if (!next) return
    setView(null)
    await loadAssets()
    setSamples(await window.film.samples())
    setView(next)
  }, [loadAssets])
  const names = view && Object.keys(view.sounds).join('\n')
  useEffect(() => { if (names) window.film.samples().then(setSamples, (e: unknown) => setProblem(message(e))) }, [names])
  useEffect(() => {
    const off = window.film.onView(setView)
    window.film.current().then(show).catch((e: unknown) => setProblem(message(e))).finally(() => setLoaded(true))
    return off
  }, [show])
  if (!loaded) return null
  if (starting || !view || !assets) return <Start problem={problem} back={view && assets ? () => setStarting(false) : undefined}
    show={async (next, blank) => { await show(next); setFresh(blank); setProblem(''); setStarting(false) }} />
  return <Editor key={view.root} view={view} fresh={fresh} assets={assets} samples={samples} onOpen={() => { setFresh(false); setStarting(true) }} onAssets={loadAssets} />
}

function Editor({ view, fresh, assets, samples, onOpen, onAssets }: { view: View; fresh: boolean; assets: DrawAssets; samples: SoundSamples; onOpen(): void; onAssets(): Promise<DrawAssets> }) {
  const [guide, setGuide] = useState(fresh)
  const [importing, setImporting] = useState(false)
  const [sceneId, setSceneId] = useState(view.video.scenes[0].id)
  const index = Math.max(0, view.video.scenes.findIndex((s) => s.id === sceneId))
  const saved = view.scenes[index]
  const [draft, setDraft] = useState<Scene | null>(null)
  const scene = draft?.id === saved.id ? draft : saved
  const [preview, setPreview] = useState<RoomPreview>()
  const [tool, setTool] = useState<Tool>('선택')
  const [selected, setSelected] = useState('')
  const [route, setRoute] = useState<{ move: Move; source: Scene; cursor?: number }>()
  const [editor, setEditing] = useState<string | { id: string; scene: string; at: number }>('')
  const splitting = typeof editor !== 'string'
  const editing = splitting ? editor.id : editor
  const [range, setRange] = useState<[number, number] | null>(null)
  const [words, setWords] = useState('')
  const [menu, setMenu] = useState<MenuAt | null>(null)
  const [comparing, setComparing] = useState(false)
  const [agent, setAgent] = useState<AgentTool>('claude')
  const [notice, setNotice] = useState<string | { file: string; changed: number[] }>('')
  const outdated = typeof notice !== 'string'
  const noticeText = outdated ? `${notice.file} · ${notice.changed.join(', ')}번 씬은 고치기 전 내용입니다` : notice
  const [progress, setProgress] = useState<number | null>(null)
  /** 소리 줄을 열었는지, 거기서 고른 소리. */
  const [sounding, setSounding] = useState(false)
  const [clips, setClips] = useState<string[]>([])

  // ---------- 재생 ----------
  // AI가 일하는 동안에도 view가 계속 새로 오므로, 소리가 바뀌었을 때만 새로 섞는다.
  const scenes = useMemo(() => view.scenes.map((s) => (s.id === scene.id ? scene : s)), [view.scenes, scene])
  const heard = (list: Scene[]): string => JSON.stringify([view.sounds, view.video.backgroundSound, list.map((s) => [s.id, s.ms, resolveScene(s).sounds])])
  const heardNow = useMemo(() => heard(view.scenes), [view])
  const project = (list: Scene[]): Project => ({ video: view.video, scenes: list, assets: {}, comments: [], sounds: view.sounds, samples })
  const mix = (list: Scene[]) => (view.video.backgroundSound || list.some((s) => s.sounds?.length) ? mixSound(project(list)) : null)
  const starts = view.scenes.map((_, i) => sceneStart(view.scenes, i) / 48)
  const { ms, playing, seek, toggle, pause } = useTimeline({
    // 코멘트를 쓰는 동안에는 구간이 이 씬의 것이라 씬 끝에서 멈춘다.
    starts, end: sceneStart(view.scenes, range ? index + 1 : view.scenes.length) / 48, index, sound: heardNow,
    play: (from) => listen(mix(view.scenes), from),
    onScene(i) { setSceneId(view.scenes[i]!.id); setSelected(''); setClips([]) }
  })
  const review = view.reviews[scene.id]
  const locked = view.run?.scene === scene.id || Boolean(review)

  /** 실패한 이유는 다음 동작까지 보인다. */
  const act = useCallback(async (work: Promise<unknown>): Promise<boolean> => {
    setNotice('')
    try {
      await work
      return true
    } catch (e) {
      setNotice(message(e))
      return false
    }
  }, [])
  const save = useCallback((edit: Edit) => act(window.film.edit(edit)).finally(() => setDraft(null)), [act])
  const undo = () => act(window.film.undo().then(changed => changed ? onAssets() : undefined))
  const change = (next: Scene): void => {
    if (next === saved) return setDraft(null)
    setDraft(next)
    void save({ scenes: { [next.id]: next } }).then(ok => {
      if (!ok || next.ms !== saved.ms || next.markers === saved.markers) return
      const was = hiddenWork(saved)
      const added = [...hiddenWork(next).keys()].filter(key => !was.has(key) && !was.has(key.replace(/ 일부$/, '')))
      if (added.length) setNotice(`마커를 옮겨 ${added.length}개가 씬 끝에 가려졌습니다. ${added.join(', ')}`)
    })
  }

  const guiding = guide && scene.id === 'first' && !locked && !range && !view.comments.length

  // ---------- 자동 검수 ----------
  const { results, reviewed: reviewIssues } = useChecks(view.scenes, assets, comparing ? review : undefined)
  const reviewed = view.scenes.map((s) => view.reviews[s.id] && s.id === scene.id ? view.reviews[s.id]! : s)
  const soundIssues = useSoundChecks(project(view.scenes), heardNow)
  const reviewSound = useSoundChecks(comparing && review ? project(reviewed) : undefined, comparing && review ? heard(reviewed) : '')
  const checking = !soundIssues || results.some(row => !row) || Boolean(draft)
  const issues = view.scenes.map((s, i) => [...results[i] ?? [], ...(soundIssues ?? []).filter(found => found.scene === s.id)])
  if (guiding && !saved.items.length) issues[index] = issues[index].filter(i => i.kind !== '빈 화면')
  const near = playing || draft ? undefined : issues[index].find(i => Math.abs(i.ms - ms) <= 250)

  // ---------- 씬 상태 ----------
  const waiting = (id: string): Comment[] => view.comments.filter((c) => c.state === '대기' && c.scenes.includes(id))
  const cards: Card[] = view.scenes.map((s, i) => {
    const count = waiting(s.id).length
    const extra = { scene: s.id === scene.id ? scene : s, issues: !soundIssues || !results[i] || (draft && i === index) ? null : issues[i].length }
    if (view.run?.scene === s.id) return { ...extra, status: '애니메이션 작업 중', tone: 'busy' }
    if (view.reviews[s.id]) return { ...extra, status: comparing && s.id === scene.id ? '버전 비교 중' : '버전 비교', tone: 'todo' }
    if (s.id === scene.id && range) return { ...extra, status: '코멘트 작성 중', tone: 'todo' }
    if (count) return { ...extra, status: `코멘트 ${count}건`, tone: 'todo' }
    return s.items.length ? { ...extra, status: '코멘트 없음', tone: 'done' } : { ...extra, status: '빈 씬', tone: 'todo' }
  })
  const complete = !range && cards.every((c) => c.tone === 'done')

  // ---------- 씬 고르기와 고치기 ----------
  const pick = (i: number, at = 0): void => {
    const next = view.scenes[i]
    setSceneId(next.id)
    setSelected('')
    setClips([])
    setRange(null)
    seek(at)
    setComparing(Boolean(view.reviews[next.id]))
  }
  const sceneMenu = (i: number, x: number, y: number): void => {
    const row = view.video.scenes[i]
    const next = view.scenes[i + 1]
    const busy = (id: string): boolean => view.run?.scene === id || Boolean(view.reviews[id]) || waiting(id).length > 0
    const ids = view.video.scenes.map((s) => s.id)
    const first = view.scenes[i]
    const canMerge = next && !busy(row.id) && !busy(next.id) && first.background === next.background
    const notice = canMerge ? mergeNotice(first, next, row.transition) : ''
    const menuX = notice ? Math.min(x, 840) : x
    setMenu({ x: menuX, y, items: [
      { label: '이 장면 저장 · PNG', off: i !== index || playing || Boolean(draft || editing || (comparing && review)),
        act: () => void act(window.film.saveStill(row.id, ms).then(file => setNotice('장면 저장 · ' + file))) },
      { label: '뒤에 씬 추가', act: () => {
        const id = nextId(ids, 'scene')
        const source = view.scenes[i]
        const { background } = source
        const added = withBackground(source, i === index ? ms : source.ms - 1,
          { id, title: '새 씬', ms: 4000, items: [], effects: [], ...(background && { background }) }, assets.assets)
        const scenes = [...view.video.scenes]
        scenes.splice(i + 1, 0, { id, file: `${id}.json`, transition: '컷' })
        void save({ video: { ...view.video, scenes }, scenes: { [id]: added } })
          .then((ok) => { if (ok) { setSceneId(id); seek(0) } })
      } },
      // 배경은 씬에 하나라 다르면 뒤 씬의 배경이 사라진다.
      { label: '다음 씬과 합치기' + notice, off: !canMerge, act: () => {
        const merge = (source: Scene): void => {
          const scenes = view.video.scenes.filter((s) => s.id !== next.id).map((s) => (s.id === row.id ? { ...s, transition: view.video.scenes[i + 1].transition } : s))
          void save({ video: { ...view.video, scenes }, scenes: { [row.id]: mergeScenes(source, next), [next.id]: null } })
            .then(ok => { if (ok) setSceneId(row.id) })
        }
        const hidden = hiddenWork(first)
        if (!hidden.size) return merge(first)
        const length = Math.ceil(Math.max(...hidden.values()) / 50) * 50
        setMenu({ x: Math.min(menuX, 1040), y, items: [
          { label: `길이를 늘리기 · ${seconds(length)}초`, act: () => void save({ scenes: { [row.id]: setLength(first, length) } }) },
          { label: `가려진 ${hidden.size}개를 지우고 합치기` + notice, act: () => merge(trimForMerge(first)) }
        ] })
      } },
      { label: '삭제', off: view.scenes.length === 1 || busy(row.id), act: () =>
        void save({ video: { ...view.video, scenes: view.video.scenes.filter((s) => s.id !== row.id) }, scenes: { [row.id]: null } }).then((ok) => { if (ok && row.id === sceneId) setSceneId(ids[i === 0 ? 1 : i - 1]) }) },
      ...TRANSITIONS.map((transition) => ({ label: `${next ? '트랜지션' : '끝맺음'} · ${transition}`, on: row.transition === transition,
        act: () => void save({ video: { ...view.video, scenes: view.video.scenes.map((s) => (s.id === row.id ? { ...s, transition } : s)) } }) }))
    ] })
  }

  const itemMenu = (id: string, x: number, y: number): void => {
    const item = scene.items.find((i) => i.id === id)
    if (!item) return
    if (isAsset(item) && item.background) return setMenu({ x, y, items: [
      ...(assets.assets[item.asset]?.room ? [] : [
        { label: '화면에 맞춤', act: () => change(resizeBackground(scene, id, assets.assets, true)) },
        { label: '원래 크기', act: () => change(resizeBackground(scene, id, assets.assets, false)) }
      ]),
      { label: '배경 묶음 삭제', act: () => { setSelected(''); change(removeItem(scene, id)) } }
    ] })
    const setSize = (size: number) => change(withItem(scene, id, i => isText(i) ? { ...i, size } : i))
    const forward = reorderItem(scene, id, 1), back = reorderItem(scene, id, -1)
    const overlaps = near?.kind === '겹침' && near.items.includes(id) ? near.items : null
    setMenu({ x, y, items: [
      { label: '앞으로', off: forward === scene, act: () => change(forward) },
      { label: '뒤로', off: back === scene, act: () => change(back) },
      ...(isAsset(item) ? [1, 2, 3].map((scale) => ({ label: `크기 ${scale}배`, on: item.scale === scale, act: () => change(withItem(scene, id, () => resizeAsset(item, assets.assets[item.asset], scale))) })) : []),
      ...(isText(item) ? [
        { label: `글자 크기 · ${item.size}px ›`, act: () => setMenu({ x, y, items:
          [...new Set([6, 9, 10, 13, 16, 20, 24, 32, item.size])].sort((a, b) => a - b)
            .map(size => ({ label: `${size}px`, on: size === item.size, act: () => setSize(size) }))
        }) },
        { label: '글자 크게', act: () => setSize(item.size + 1) },
        { label: '글자 작게', off: item.size <= 6, act: () => setSize(item.size - 1) }
      ] : []),
      ...(overlaps ? [{ label: '겹침 허용', act: () => change({ ...scene, allowOverlap: [...scene.allowOverlap ?? [], [overlaps[0], overlaps[1]]] }) }] : []),
      { label: '삭제', act: () => { setSelected(''); change(removeItem(scene, id)) } }
    ] })
  }

  const popup = (kind: '애니메이션' | '재생 속도' | '좌우 반전', x: number, y: number): void => {
    const item = scene.items.find((i) => i.id === selected)
    if (!item || !isAsset(item)) return
    if (kind === '좌우 반전') return change(withItem(scene, selected, (i) => ({ ...i, flip: !item.flip }) as Item))
    if (kind === '재생 속도') return setMenu({ x, y, items:
      [...new Set([...SPEEDS, item.speed])].sort((a, b) => a - b).map((speed) => ({ label: `${speed}배`, on: item.speed === speed, act: () => change(withItem(scene, selected, (i) => ({ ...i, speed }) as Item)) }))
    })
    const motions = assets.assets[item.asset]?.motions ?? {}
    const hasCuts = (name: string) => motions[name]?.loop && motions[name].durations.length > 1
    const open = (source: Scene, active: string, cut?: number): void => {
      const motion = motions[active]
      setMenu({ x, y, items: Object.keys(motions).map(name => ({
        label: name === BASE_POSE ? '서기' : name, on: active === name, act: () => {
          if (active === name) return
          const next = setAnimation(source, selected, name)
          change(next)
          if (hasCuts(name)) open(next, name)
        }
      })), cuts: hasCuts(active) ? {
        motion, selected: firstCut(motion, cut), pick: n => {
          if (n !== (cut ?? 1)) change(setStartCut(source, selected, n))
        }
      } : undefined })
    }
    open(scene, item.animation, item.startCut)
  }

  const add = (prefix: string, make: (id: string) => Scene, id = nextId(itemKeys(scene), prefix)): string => {
    const next = make(id)
    change(prefix === 'bg' ? next : { ...next, items: drawOrder(next.items, assets.assets) })
    setSelected(id)
    setTool('선택')
    return id
  }
  const characters = scene.items.filter(isAsset).filter(i => !i.background && assets.assets[i.asset]?.kind === 'character')
  const picked = characters.find(i => i.id === selected)
  const portraits = characters.filter(i => assets.assets[i.asset].portrait)
  const selectedText = scene.items.find(i => i.id === selected)
  const actor = !locked && tool === '선택' && selectedText && isAsset(selectedText) && !selectedText.background && !assets.assets[selectedText.asset]?.portrait ? selectedText : undefined
  const moves = actor ? movesFor(scene, actor.id) : []
  const stored = moves.find(m => m.id === route?.move.id)
  // 새 구간은 첫 드래그 전까지 편집기에만 둔다. 씬이 바뀌거나 되돌리면 초안도 버린다.
  const path = actor && !playing && route?.move.item === actor.id
    ? stored ?? (route.source === saved ? route.move : undefined) : undefined
  const pickPath = (move?: Move, cursor?: number): void => {
    setRoute(move ? { move, source: saved, cursor } : undefined)
    if (move) seek(Math.min(scene.ms, Math.max(0, cursor ?? move.at.ms)))
  }
  useEffect(() => setRoute(undefined), [scene.id, selected, tool, locked])
  useEffect(() => {
    if (playing) setRoute(undefined)
    else if (path && route?.cursor === undefined && path.at.ms !== ms) seek(Math.min(scene.ms, path.at.ms))
  }, [playing, path?.at.ms])
  const captionItem = !locked && tool === '선택' && selectedText && isText(selectedText) ? selectedText : undefined
  useEffect(() => {
    if (!splitting) return
    const cancel = () => setEditing('')
    window.addEventListener('blur', cancel)
    return () => window.removeEventListener('blur', cancel)
  }, [splitting])
  const canSplit = captionItem && !editing && !playing && canSplitCaption(scene, captionItem, ms)
  const editText = (id: string, text?: string) => {
    setEditing(id)
    if (text === undefined) return
    const current = scene.items.find(i => i.id === editing)
    if (!current || !isText(current)) return
    if (!splitting && current.text !== text) change(withItem(scene, editing, () => ({ ...current, text })))
    if (!splitting || scene.id !== editor.scene || playing || locked) return
    const split = splitCaption(scene, current, editor.at, text)
    if (!split) return
    change(split.scene)
    setSelected(split.id)
  }
  const face = captionItem?.speaker !== undefined
    ? portraits.find(i => i.id === captionItem.speaker)
    : portraits.find(i => i.id === selected) ?? portraits.at(-1)
  const addText = (center: Point): void => {
    const range = face && dialogue(scene, ms, setNotice)
    if (face && !range) return
    const layout = face ? caption(face.foot[0] - placeFace(assets.assets[face.asset], '가운데').foot[0]) : { center }
    setEditing(add('text', id => {
      const text = { id, text: '텍스트', ...(picked ? { speaker: picked.id } : !face && { speaker: null }), ...layout, size: face ? 13 : 9, color: INK, ...(range && { from: range.from, to: range.to }) }
      const next = { ...scene, ...(range && { markers: range.markers }), items: [...scene.items, text] }
      const [dark, white] = contrastAt(next, id, assets, [text, { color: '#ffffff' }])
      if (white.share < dark.share) text.color = '#ffffff'
      return next
    }))
  }
  const moveFace = () => {
    if (!face) return
    const scenes = [...view.video.scenes]
    const id = nextId(scenes.map(s => s.id), 'scene')
    scenes.splice(index + 1, 0, { id, file: id + '.json', transition: '컷' })
    const { next, rest } = splitFace(scene, face, id, ms, assets.assets)
    void save({ video: { ...view.video, scenes }, scenes: { [scene.id]: rest, [id]: next } })
      .then(ok => { if (ok) { setSceneId(id); setSelected(face.id); seek(0) } })
  }
  const addLine = (line: Point[], color: string): void => {
    const { start, duration, notice } = lineTiming(scene, ms)
    add('line', id => {
      const item = { id, line, color }
      if (!duration) return { ...scene, items: [...scene.items, { ...item, from: start }] }
      return { ...scene, items: [...scene.items, item], effects: [...scene.effects, {
        id: nextId(scene.effects.map(e => e.id), 'e'), effect: '라인 드로잉', item: id, at: { ms: start }, ms: duration
      }] }
    })
    if (notice) setNotice(notice)
  }
  const timedItems = useMemo(() => resolveScene(scene).items, [scene])
  const activeRoom = timedItems.find(i => 'asset' in i && i.background && assets.assets[i.asset]?.room
    && (i.from ?? 0) <= Math.min(ms, scene.ms - 1) && (i.to ?? Infinity) > Math.min(ms, scene.ms - 1))
  const addAsset = (name: string, loaded = assets, guided = false): void => {
    const asset = loaded.assets[name]
    if (asset?.kind === 'background') {
      const replace = asset.room ? activeRoom?.id : undefined
      add('bg', id => placeBackground(scene, asset, id, assets.assets, replace), replace)
      return
    }
    const place = asset?.portrait ? placeFace(asset, '가운데') : { scale: 1, flip: false, foot: toScene(scene, ms, [160, 128]) }
    add('asset', id => {
      const item = { id, asset: name, animation: BASE_POSE, speed: 1, ...place }
      const next = { ...scene, items: [...scene.items, item] }
      if (!guided) return next
      const [dx, dy] = guideOffset(next, ms, loaded, id)
      item.foot = [item.foot[0] + dx, item.foot[1] + dy]
      return next
    })
  }

  const importRoom = async (asset: Asset) => {
    pause()
    setImporting(true)
    setNotice('')
    try {
      if (assets.assets[asset.name]?.room?.id === asset.id) return addAsset(asset.name)
      const name = await window.film.addRoom(asset.id, asset.revision)
      addAsset(name, await onAssets())
    } catch (e) {
      setNotice(message(e))
    } finally {
      setImporting(false)
    }
  }
  const importAsset = async (bundle: BundleInfo, guided = false) => {
    pause()
    setImporting(true)
    setNotice('')
    try {
      const existing = assets.assets[bundle.name]
      const name = existing ? bundle.name : await window.film.addAsset(bundle.id)
      const loaded = existing ? assets : await onAssets()
      const asset = loaded.assets[name]
      if (asset.id !== bundle.id) return setNotice('같은 이름의 다른 에셋이 이미 있습니다.')
      if (!guided || asset.kind !== 'background') return addAsset(name, loaded, guided)
      change(placeBackground(withoutGuideBackground(), asset, 'starter', assets.assets))
      setTool('선택')
      setSelected('')
    } catch (e) {
      setNotice(message(e))
    } finally {
      setImporting(false)
    }
  }
  const withoutGuideBackground = () => layersOf(scene, 'starter').length ? removeItem(scene, 'starter') : scene

  // ---------- 코멘트 ----------
  const beginComment = (id: string): void => {
    pause()
    setSelected(layersOf(scene, id)[0]?.background ?? id)
    setRange(commentRange(scene, id, ms))
  }
  const endComment = (keep = ''): void => { setRange(null); setWords(''); setSelected(keep) }
  const addComment = (): void => {
    const text = words.trim()
    if (!range || !text) return
    void act(window.film.addComment({ scene: scene.id, item: selected, from: range[0], to: range[1], text })).then((ok) => { if (ok) endComment() })
  }
  const useTool = (next: Tool, target = selected): void => {
    if (next === '라인 드로잉') pause()
    setTool(next)
    setNotice('')
    if (next !== '코멘트') return endComment(next === '텍스트' ? picked?.id : undefined)
    if (target && !locked) beginComment(target)
  }

  // ---------- 새 버전이 오면 그 씬을 보고 있을 때 바로 비교한다 ----------
  const hadReview = useRef({ scene: scene.id, review: Boolean(review) })
  useEffect(() => {
    // 재생하다 이 씬에 들어온 것이면 비교를 열지 않고 계속 재생한다.
    if (review && !hadReview.current.review && hadReview.current.scene === scene.id) { endComment(); setTool('선택'); setComparing(true) }
    hadReview.current = { scene: scene.id, review: Boolean(review) }
  }, [review, scene.id])

  useEffect(() => { if (view.failure) setNotice(view.failure) }, [view.failure])
  useEffect(() => window.film.onExport(setProgress), [])
  const exportVideo = (): void => {
    if (progress !== null) return void window.film.cancelExport()
    setProgress(0)
    void act(window.film.exportVideo().then(result => {
      if (!result) return
      const file = base(result.file)
      setNotice(result.changed.length ? { file, changed: result.changed } : `${file} 저장함`)
    })).finally(() => setProgress(null))
  }

  const deleteSounds = (ids: string[]): void => {
    if (locked || ids.includes(BACKGROUND)) return
    setClips([])
    change({ ...scene, sounds: scene.sounds?.filter((s) => !ids.includes(s.id)) })
  }

  // ---------- 글쇠 ----------
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keys.current = (e) => {
    if (importing || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || menu || comparing && review) return
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); toggle() }
    else if (e.key === 'z' && e.metaKey) void undo()
    else if (e.key === 'Escape' && path) pickPath()
    else if (e.key === 'Escape') { setSelected(''); setClips([]); useTool('선택') }
    else if ((e.key === 'Backspace' || e.key === 'Delete') && sounding && clips.length) deleteSounds(clips)
    else if (locked || !selected || range || path) return
    else if (step) { e.preventDefault(); change(moveItem(scene, selected, step[0], step[1], assets.assets, ms)) }
    else if (e.key === 'Backspace' || e.key === 'Delete') { setSelected(''); change(removeItem(scene, selected)) }
  }
  useEffect(() => {
    const on = (e: KeyboardEvent): void => keys.current(e)
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [])

  const showing = tool === '에셋 추가' && !locked && preview
  const stage = useMemo(() => showing ? placeBackground(scene, showing.asset, nextId(itemKeys(scene), 'bg'), assets.assets, activeRoom?.id) : scene,
    [scene, showing, assets, activeRoom?.id])
  const mine = waiting(scene.id)
  const outside = mine.filter(c => outsideScene(c, scene))
  const firstOutside = useRef<HTMLElement>(null)
  return <div inert={importing}>
    <header className="top">
      <i className="logo"><svg viewBox="0 0 14 14" width="13"><path d="M3 0l10 7-10 7z" /></svg></i><h1>영상 작업실</h1>
      <button className="project" title="새 영상 만들기 또는 열기" disabled={Boolean(view.run || draft || range || editing) || progress !== null} onClick={onOpen}>/&nbsp;&nbsp; {view.video.title}</button>
      {view.run ? <><p className="run" role="status"><i />{view.run.tool === 'claude' ? 'Claude' : 'Codex'} {view.run.stopping ? '멈추는 중' : '실행 중'} · 씬 {view.video.scenes.findIndex((s) => s.id === view.run!.scene) + 1} {view.run.activity} · <Minutes since={view.run.startedAt} /></p>
        <button disabled={view.run.stopping} onClick={() => void act(window.film.stop())}>멈추기</button></>
        : notice && <p className="notice" role="alert" title={noticeText}>{noticeText}</p>}
      <span className="saved">{importing ? '가져오는 중' : draft ? '저장 중' : splitting ? 'Enter로 나누기 · Esc로 취소' : '저장됨'}</span>
      <button disabled={!view.canUndo} onClick={() => void undo()}>되돌리기</button>
      <button className="wide" disabled={progress === null && (!complete || checking)} title={complete ? '' : '빈 씬이 없고 코멘트와 버전 검토를 모두 마치면 켜집니다'} onClick={exportVideo}>{progress === null ? checking && complete ? '검수 중' : outdated ? '다시 내보내기' : '내보내기' : `${Math.round(progress * 100)}% · 취소`}</button>
    </header>
    {comparing && review ? <Compare key={scene.id} before={saved} after={review} assets={assets} issues={!results[index] || !reviewIssues || !soundIssues || !reviewSound ? null : [...reviewIssues, ...reviewSound.filter((i) => i.scene === scene.id)].filter((i) => !issues[index].some((old) => old.kind === i.kind && old.items.join() === i.items.join()))}
      length={(sound) => Math.max(0, (samples[sound]?.[0].length ?? 0) / 48 - (view.sounds[sound]?.skip ?? 0))}
      listen={(version, from, loop) => listen(mix(version === '새 버전' ? reviewed : view.scenes), starts[index]! + from, [starts[index]! + loop[0], starts[index]! + loop[1]])}
      onClose={() => setComparing(false)} onApprove={() => void act(window.film.approve(scene.id)).then(() => setComparing(false))} onReject={() => void act(window.film.reject(scene.id)).then(() => setComparing(false))}
      onAgain={(text, [from, to]) => void act(window.film.reject(scene.id, { scene: scene.id, item: '', from, to, text })).then(() => { setComparing(false); setTool('코멘트') })} />
      : <main className="edit">
        <nav>{TOOLS.map((t) => <button key={t} className={t === tool ? 'on' : ''} disabled={locked && t !== '선택'} onClick={() => useTool(t)}>{t}</button>)}</nav>
        {face && !locked && (selected === face.id || scene.items.some(i => i.id === selected && isText(i))) &&
          <Portrait onNotice={setNotice} key={face.asset} scene={scene} item={face} asset={assets.assets[face.asset]} ms={ms} change={change}
            move={characters.length > 1 ? moveFace : undefined} />}
        <Stage onNotice={setNotice} characters={characters} scene={stage} ms={path?.at.ms ?? ms} transition={path ? '컷' : view.video.scenes[index].transition}
          path={path} cursor={ms} pickPath={pickPath} menu={setMenu} assets={showing ? showing.draw : assets} tool={tool} selected={selected} editing={editing} splitting={splitting} locked={locked || !!showing} issue={path || showing ? undefined : near}
          badge={range ? String(mine.length + 1) : undefined} onSelect={(id) => (tool === '코멘트' && !locked ? beginComment(id) : setSelected(id))} onMenu={itemMenu} onChange={setDraft} onMove={change}
          paletteScene={playing ? undefined : scene} low={!draft && issues[index].some(i => i.kind === '묻힘' && i.items.includes(selected))}
          onSplit={canSplit ? () => setEditing({ id: captionItem.id, scene: scene.id, at: ms }) : undefined}
          onText={addText} onLine={addLine} onPopup={popup} onEditing={editText} />
        {tool === '에셋 추가' && !locked && <Assets key={scene.id} assets={assets} scenes={view.scenes} onPick={addAsset}
          current={activeRoom && 'asset' in activeRoom ? assets.assets[activeRoom.asset]?.room : undefined}
          preview={preview} show={setPreview} confirm={importRoom} cancel={() => useTool('선택')} onReplaced={async name => {
          await onAssets()
          useTool('선택')
          setNotice(`‘${name}’ 에셋을 새 판으로 교체했습니다.`)
        }} onImport={bundle => importAsset(bundle)} />}
        {guiding && <Guide scene={scene} selected={selected} pick={bundle => importAsset(bundle, true)}
          color={background => { change({ ...withoutGuideBackground(), background }); setSelected(''); setTool('선택') }}
          text={() => { pause(); addText([160, 148]) }} comment={id => useTool('코멘트', id)} close={() => setGuide(false)} />}
        {range && <form className="ask" onSubmit={(e) => { e.preventDefault(); addComment() }}>
          <strong title={itemName(scene, selected)}>{itemName(scene, selected)}</strong><small>{seconds(range[0])} – {seconds(range[1])}초</small>
          <input autoFocus key={selected} aria-label="코멘트" placeholder="고칠 점" value={words} onChange={(e) => setWords(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') endComment() }} />
          <button className="main" disabled={!words.trim()}>코멘트 추가</button>
        </form>}
        {mine.length > 0 && !locked && <aside className="comments">
          <h2>코멘트 {mine.length}건</h2>
          {outside.length > 0 && <div className="outside" role="alert">
            <button onClick={() => firstOutside.current?.scrollIntoView({ block: 'start' })}>씬 밖 {outside.length}건</button>
            씬을 늘리거나 표시된 코멘트를 지워 주세요.
          </div>}
          <div className="requests" key={scene.id}>
            {mine.map((c, i) => <article key={c.id} className={outsideScene(c, scene) ? 'outside' : ''}
              ref={c === outside[0] ? firstOutside : undefined}>
              <header><b>{i + 1}</b><span title={itemName(scene, c.item)}>{itemName(scene, c.item)}</span>
                <button aria-label="코멘트 지우기" onClick={() => void act(window.film.removeComment(c.id))}>×</button></header>
              <small>{seconds(c.from)} – {seconds(c.to)}초</small>
              <p>{c.text}</p>
            </article>)}
          </div>
          <button className={range ? 'send' : 'send main'} disabled={Boolean(view.run) || outside.length > 0} onClick={() => { endComment(); setTool('선택'); void act(window.film.send(scene.id, agent)) }}>코멘트 {mine.length}건 보내기</button>
            <div className="agents" role="group" aria-label="AI 고르기">{AGENTS.map(({ id, label }) => <button key={id} aria-pressed={agent === id} className={agent === id ? 'on' : ''} onClick={() => setAgent(id)}>{label}</button>)}</div>
        </aside>}
        <Bar move={path && stored} words={captionItem} portraits={portraits.map(i => i.id)} onWords={setSelected} scene={scene} ms={Math.min(ms, scene.ms)} playing={playing} range={range} locked={locked} tall={sounding} onSeek={at => { pickPath(); seek(at) }} onToggle={toggle} onRange={setRange}
          onDraft={setDraft} onSave={change} onMenu={setMenu}
          onLength={(length) => { change(setLength(scene, length)); seek(Math.min(ms, length)) }} />
        <button className={sounding ? 'sounding on' : 'sounding'} aria-pressed={sounding} onClick={() => { setSounding(!sounding); setClips([]) }}>소리</button>
      </main>}
    {sounding && !(comparing && review) ? <Sounds video={view.video} scenes={scenes} index={index} library={view.sounds} samples={samples} ms={ms} locked={locked} picked={clips} onPicked={setClips} onDelete={deleteSounds}
      onDraft={setDraft} onSave={change} onEdit={(edit) => void save(edit)} onMenu={setMenu} onAct={act}
      onScene={(i, id) => { pick(i); setComparing(false); setClips(id ? [id] : []) }} />
    : <Strip cover={!draft ? view.root : undefined} cards={cards} current={index} assets={assets} onPick={pick} onMenu={sceneMenu} onMove={(from, to) => void save({ video: moveScene(view.video, from, to) })}
      onRename={(i, title) => void save({ scenes: { [view.scenes[i].id]: { ...view.scenes[i], title } } })}
      onIssue={(i) => { const [found] = issues[i]; pick(i, found.ms); setComparing(false); if (found.kind === '소리') setSounding(true) }} />}
    {menu && <Menu menu={menu} onClose={() => setMenu(null)} />}
  </div>
}

function Minutes({ since }: { since: string }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(timer) }, [])
  const minutes = Math.floor((now - Date.parse(since)) / 60000)
  return <>{minutes < 1 ? '1분 미만' : `${minutes}분`}</>
}

/** 프로젝트에 있는 에셋을 먼저, 이어서 aixel에서 내보낸 묶음을 보인다. */
function Assets({ assets, scenes, onPick, onImport, onReplaced, current, ...picker }: {
  assets: DrawAssets; scenes: Scene[]; onPick(name: string): void; onImport(bundle: BundleInfo): void; onReplaced(name: string): Promise<void>
  current?: FilmRoom; preview?: RoomPreview; show(next?: RoomPreview): void; confirm(asset: Asset): void; cancel(): void
}) {
  const [roomsOpen, setRoomsOpen] = useState(false)
  const [sent, setSent] = useState<{ rooms: FilmRoom[]; errors: string[] }>({ rooms: [], errors: [] })
  useEffect(() => {
    void window.film.rooms().then(setSent, e => setSent({ rooms: [], errors: [message(e)] }))
  }, [])
  const saved = Object.values(assets.assets).flatMap(a => a.room && !sent.rooms.some(r => r.id === a.id) ? [a.room] : [])
  const rooms = [...sent.rooms, ...saved]
  const [bundles, setBundles] = useState<BundleInfo[]>([])
  const [choices, setChoices] = useState<BundleInfo[]>([])
  const [page, setPage] = useState(0)
  useEffect(() => { window.film.bundles().then(setBundles, () => setBundles([])) }, [])
  const own = Object.values(assets.assets).filter(a => !a.room && (a.kind === 'background' || Object.values(a.motions).every(m => m.width < 320))).map((a) => ({ key: a.name, name: a.name, count: a.layers?.length, motion: a.motions[BASE_POSE] ?? Object.values(a.motions)[0], act: () => onPick(a.name) }))
  const more = bundles.filter((b) => !assets.assets[b.name]).map((b) => ({ key: b.id, name: b.name, count: b.kind === 'background' ? b.animations.length - 1 : 0, motion: null, src: b.preview, act: () => onImport(b) }))
  const all = [...own, ...more]
  const pages = Math.ceil(all.length / PER_PAGE)
  return <section className="assets" aria-label="에셋 고르기">
    <header><button className={!roomsOpen ? 'on' : ''} onClick={() => setRoomsOpen(false)}>에셋</button>
      <button className={roomsOpen ? 'on' : ''} onClick={() => setRoomsOpen(true)}>게임의 방　{rooms.length}</button></header>
    {roomsOpen ? <RoomPicker rooms={rooms} errors={sent.errors} assets={assets} current={current} {...picker} /> : <>
    {all.slice(page * PER_PAGE, (page + 1) * PER_PAGE).map(a => {
      const versions = a.motion ? bundles.filter(b => b.name === a.name && b.revision !== assets.assets[a.name].revision) : []
      return <div key={a.key}>
        <button title={a.name} onClick={a.act}>
          <span style={{ backgroundImage: `url("${a.motion ? a.motion.src : 'src' in a ? a.src : ''}")`, ...(a.motion && a.motion.width < 320 && { width: a.motion.width, height: a.motion.height, backgroundSize: 'auto 100%' }) }} />{a.name}{a.count ? ' · 겹 ' + a.count + '장' : ''}</button>
        {versions.length > 0 && <button className="replace" onClick={() => setChoices(versions)}>새 판으로 교체</button>}
      </div>
    })}
    {choices.length > 0 && <Replacement current={assets.assets[choices[0].name]} choices={choices} scenes={scenes} cancel={() => setChoices([])} done={onReplaced} />}
    {pages > 1 && <footer><button disabled={page === 0} onClick={() => setPage(page - 1)}>‹</button><button disabled={page === pages - 1} onClick={() => setPage(page + 1)}>›</button></footer>}
    </>}
  </section>
}

function Replacement({ current, choices, scenes, cancel, done }: {
  current: Asset; choices: BundleInfo[]; scenes: Scene[]; cancel(): void; done(name: string): Promise<void>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [index, setIndex] = useState(0)
  const next = choices[index]
  const problems = replacementProblems(current, next, scenes)
  useEffect(() => { dialog.current?.showModal() }, [])
  async function confirm() {
    setBusy(true)
    try {
      await window.film.replaceAsset(current.name, next.id, next.revision)
      await done(current.name)
    } catch (e) {
      setError(message(e))
      setBusy(false)
    }
  }
  return <dialog className="replacement" ref={dialog} aria-labelledby="replace-title"
    onKeyDown={e => e.stopPropagation()} onCancel={e => busy ? e.preventDefault() : cancel()}>
    <h2 id="replace-title">{current.name} · 새 판으로 교체</h2>
    {choices.length > 1 && <select aria-label="새 묶음" disabled={busy} value={index} onChange={e => { setIndex(Number(e.target.value)); setError('') }}>
      {choices.map((b, i) => <option key={b.id} value={i}>{b.name} · {b.id}</option>)}
    </select>}
    <div>
      <figure><img src={current.motions[BASE_POSE].src} alt="지금 그림" /><figcaption>지금 그림</figcaption></figure>
      <figure><img src={next.preview} alt="새 그림" /><figcaption>새 그림</figcaption></figure>
    </div>
    {problems.map(p => <p role="alert" key={p}>{p}</p>)}
    {error && <p role="alert">{error}</p>}
    {!problems.length && !error && <p>이 에셋을 쓰는 모든 씬에 적용됩니다. 되돌리기로 복구할 수 있습니다.</p>}
    <footer><button disabled={busy} onClick={cancel}>취소</button>
      <button className="main" disabled={busy || problems.length > 0} onClick={confirm}>교체하기</button></footer>
  </dialog>
}
