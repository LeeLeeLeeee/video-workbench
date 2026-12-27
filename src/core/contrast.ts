import type { TextItem } from '../shared/types'

export const INK = '#232b44'
export const PAD_ALPHA = .8
const linear = Array.from({ length: 256 }, (_, i) => {
  const x = i / 255
  return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4
})
const light = (r: number, g: number, b: number) => .2126 * linear[r] + .7152 * linear[g] + .0722 * linear[b]
function rgb(color: string): [number, number, number] {
  const n = parseInt(color.slice(1), 16)
  return [n >> 16, n >> 8 & 255, n & 255]
}
const ratio = (a: number, b: number) => (Math.max(a, b) + .05) / (Math.min(a, b) + .05)

export function backing(color: string) {
  const value = light(...rgb(color))
  return ratio(value, 1) > ratio(value, light(...rgb('#10131f'))) ? '#ffffff' : '#10131f'
}

/** 글자 자리에서 대비가 3:1 미만인 비율. 받침은 실제로 그리는 농도로 섞는다. */
export function lowContrast({ color = INK, edge }: Pick<TextItem, 'color' | 'edge'>) {
  const fg = light(...rgb(color))
  const pad = edge && rgb(edge.color)
  if (edge?.kind === '테두리' && pad && ratio(fg, light(...pad)) >= 3) return
  const blend = (bg: number, face: number) => Math.round(bg * (1 - PAD_ALPHA) + face * PAD_ALPHA)
  return (data: Uint8ClampedArray) => {
    let bad = 0
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2]
      const bg = pad && edge?.kind === '받침'
        ? light(blend(r, pad[0]), blend(g, pad[1]), blend(b, pad[2])) : light(r, g, b)
      if (ratio(fg, bg) < 3) bad++
    }
    return bad * 4 / data.length
  }
}
