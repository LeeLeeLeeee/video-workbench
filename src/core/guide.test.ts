import { expect, test } from 'vitest'
import { freeOffset } from './draw'

test('안내에서 물건은 빈 자리에 놓고 공간이 부족하면 겹치는 면적을 최소화한다', () => {
  const box = { id: '상자', x: 140, y: 90, w: 40, h: 40 }
  expect(freeOffset(box, [])).toEqual([0, 0])
  expect(freeOffset(box, [box])).toEqual([-40, 0])
  const wall = { id: '벽', x: 0, y: 0, w: 300, h: 180 }
  expect(freeOffset(box, [wall])).toEqual([140, 0])
})
