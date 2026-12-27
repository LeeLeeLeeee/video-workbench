import type { AssetItem, Assets, Item, Scene } from './types'

export const isLayer = (i: Item): i is AssetItem & { background: string } => 'asset' in i && !!i.background

export function layersOf(scene: Scene, id: string) {
  const layers = scene.items.filter(isLayer)
  const key = layers.find(i => i.id === id)?.background ?? id
  return layers.filter(i => i.background === key)
}

export function drawOrder<T extends Item>(items: T[], assets: Assets): T[] {
  if (!items.some(isLayer)) return items
  const rank = (i: Item) => {
    if (!isLayer(i)) return 'text' in i ? 3 : 1
    return assets[i.asset]?.layers?.find(l => l.id === i.animation)?.front ? 2 : 0
  }
  return items.toSorted((a, b) => rank(a) - rank(b))
}
