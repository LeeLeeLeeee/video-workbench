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

export function lineInk([r, g, b]: Uint8ClampedArray) {
  const value = light(r, g, b)
  return ratio(value, 1) > ratio(value, light(...rgb(INK))) ? '#ffffff' : INK
}

export function backing(color: string) {
  const value = light(...rgb(color))
  return ratio(value, 1) > ratio(value, light(...rgb('#10131f'))) ? '#ffffff' : '#10131f'
}

/** 글자 자리에서 대비가 3:1 미만인 비율. 받침은 실제로 그리는 농도로 섞는다. */
export function lowContrast({ color = INK, edge }: Pick<TextItem, 'color' | 'edge'>, dim = 0) {
  if (dim === 1) return
  const face = rgb(color)
  const fg = light(...face)
  const pad = edge && rgb(edge.color)
  const outline = edge?.kind === '테두리'
  if (!dim && outline && pad && ratio(fg, light(...pad)) >= 3) return
  const alpha = (outline ? 1 : PAD_ALPHA) * (1 - dim)
  const mix = (bg: number, ink: number, a: number) => Math.round(bg * (1 - a) + ink * a)
  return (data: Uint8ClampedArray, columns?: Uint32Array) => {
    let bad = 0
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2]
      const x = pad ? mix(r, pad[0], alpha) : r
      const y = pad ? mix(g, pad[1], alpha) : g
      const z = pad ? mix(b, pad[2], alpha) : b
      const text = dim ? light(mix(x, face[0], 1 - dim), mix(y, face[1], 1 - dim), mix(z, face[2], 1 - dim)) : fg
      if (ratio(text, light(x, y, z)) >= 3) continue
      bad++
      if (columns) columns[(i / 4) % columns.length]++
    }
    return bad * 4 / data.length
  }
}

/** 한 줄 안에서 두 글자 너비의 구간을 한 픽셀씩 옮겨 본다. */
export function hiddenPair(columns: Uint32Array, height: number, width: number) {
  let sum = 0
  for (let i = 0; i < columns.length; i++) {
    sum += columns[i]
    if (i >= width) sum -= columns[i - width]
    if (i + 1 >= width && sum > width * height * .75) return true
  }
  return false
}
