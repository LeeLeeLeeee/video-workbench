import { useEffect, useMemo, useReducer, useState } from 'react'
import { checkSceneSteps, type DrawAssets } from '../core/draw'
import { checkSoundSteps } from '../core/sound'
import type { Issue, Project, Scene } from '../shared/types'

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
        const found = yield* checkSceneSteps(scene, assets)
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
    return schedule(checkSoundSteps(project), issues => setChecked({ key, samples, issues }))
  }, [key, samples])
  return checked?.key === key && checked.samples === samples ? checked.issues : undefined
}
