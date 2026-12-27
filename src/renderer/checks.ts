import { useEffect, useMemo, useReducer, useState } from 'react'
import { checkSceneSteps, type DrawAssets } from '../core/draw'
import { checkSoundSteps } from '../core/sound'
import type { Issue, Project, Scene } from '../shared/types'

// 같은 이름이나 같은 글머리는 씬에 놓은 순서대로 번호를 붙인다.
function numbered<T extends { id: string }>(rows: T[], label: (row: T) => string) {
  const groups = new Map<string, string[]>()
  for (const row of rows) {
    const name = label(row)
    const group = groups.get(name)
    if (group) group.push(row.id)
    else groups.set(name, [row.id])
  }
  const names = new Map<string, string>()
  for (const [name, group] of groups) {
    group.forEach((id, i) => names.set(id, group.length === 1 ? name : name + ' ' + (i + 1)))
  }
  return names
}

export function issueNames(scene: Scene) {
  const items = numbered(scene.items, item => {
    if ('asset' in item) return item.asset
    if ('line' in item) return '라인'
    const letters = [...item.text.trim().replace(/\s+/g, ' ')]
    return '「' + letters.slice(0, 12).join('') + (letters.length > 12 ? '…」' : '」')
  })
  const effects = numbered(scene.effects, e => {
    if (e.item) return items.get(e.item) + ' ' + e.effect
    return e.effect === '입자' && e.asset ? e.asset + ' 입자' : e.effect
  })
  return { items, effects, markers: numbered(scene.markers ?? [], m => m.name) }
}

/** 한 프레임씩 검수하되 입력과 화면 갱신에 자주 양보한다. */
export function schedule<T>(steps: Generator<void, T>, done: (value: T) => void, delay = 180) {
  function run() {
    const until = performance.now() + 8
    do {
      const next = steps.next()
      if (next.done) return done(next.value)
    } while (performance.now() < until)
    timer = window.setTimeout(run, 0)
  }
  let timer = window.setTimeout(run, delay)
  return () => window.clearTimeout(timer)
}

export function useChecks(scenes: Scene[], assets: DrawAssets, review?: Scene) {
  const cache = useMemo(() => new Map<string, Issue[]>(), [assets])
  const [, refresh] = useReducer(n => n + 1, 0)
  const keys = useMemo(() => scenes.map(s => JSON.stringify(s)), [scenes])
  const comparing = useMemo(() => review && JSON.stringify(review), [review])
  // AI 작업 소식만 바뀌어도 새 객체가 온다. 내용이 그대로라면 진행 중인 검수를 이어 간다.
  const version = keys.join('\n')
  useEffect(() => {
    const todo = new Map(keys.map((key, i) => [key, scenes[i]]))
    if (review && comparing) todo.set(comparing, review)
    for (const key of cache.keys()) if (!todo.has(key)) cache.delete(key)
    function* check() {
      for (const [key, scene] of todo) {
        if (cache.has(key)) continue
        const found = yield* checkSceneSteps(scene, assets, issueNames(scene))
        cache.set(key, found)
        refresh()
        yield
      }
    }
    return schedule(check(), () => {})
  }, [version, comparing, cache, assets])
  return { results: keys.map(key => cache.get(key)), reviewed: comparing ? cache.get(comparing) : undefined }
}

export function useSoundChecks(project: Project | undefined, key: string) {
  const [checked, setChecked] = useState<{ key: string; samples: Project['samples']; issues: Issue[] }>()
  const samples = project?.samples
  useEffect(() => {
    if (!project) return
    return schedule(checkSoundSteps(project, project.scenes.map(s => numbered(s.sounds ?? [], c => c.sound))), issues => setChecked({ key, samples, issues }))
  }, [key, samples])
  return checked?.key === key && checked.samples === samples ? checked.issues : undefined
}
