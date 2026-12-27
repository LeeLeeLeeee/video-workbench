import type { Asset, BundleInfo, Scene } from './types'

export function replacementProblems(current: Asset, next: BundleInfo, scenes: Scene[]): string[] {
  if (current.name !== next.name || current.kind !== next.kind) return ['이름과 종류가 같은 묶음을 골라 주세요.']
  const problems: string[] = []
  for (const scene of scenes) {
    const required = new Set<string>()
    for (const item of scene.items) {
      if (!('asset' in item) || item.asset !== current.name) continue
      required.add(item.animation)
      for (const e of scene.effects) {
        if (e.item === item.id && e.effect === '동작') required.add(e.animation)
      }
    }
    const missing = [...required].filter(name => !next.animations.includes(name))
    if (missing.length) problems.push(`「${scene.title}」(${scene.id}) 씬에 필요한 ${current.kind === 'background' ? '겹' : '동작'}이 없습니다. ${missing.join(', ')}`)
  }
  if (next.missingLoop.length) problems.push('반복 여부(loop)가 빠진 동작이 있습니다. ' + next.missingLoop.join(', '))
  return problems
}
