import { expect, test } from 'vitest'
import { checkTiming } from '../core/motion'
import type { Scene } from '../shared/types'
import { issueNames } from './checks'

test('앞부분이 같은 자막과 같은 에셋에 번호를 붙이고 시각 알림도 이름으로 읽는다', () => {
  const scene: Scene = {
    id: 'one', title: '봄', ms: 2000,
    items: [
      ...['하나', '둘'].map((word, i) => ({ id: 't' + i, text: '봄날의 산책을 함께 해요 ' + word, size: 16, center: [160, 30] as [number, number] })),
      ...[60, 260].map(x => ({ id: 'a' + x, asset: '구름', animation: '기준그림', scale: 1, speed: 1, flip: false, foot: [x, 60] as [number, number] }))
    ],
    markers: [{ id: 'end', name: '도착', ms: 500 }],
    effects: [
      { id: 'move', item: 't1', effect: '이동', by: [10, 0], at: { ms: 0 }, until: { marker: 'end' } },
      { id: 'pause', item: '', effect: '히트스톱', at: { ms: 100 }, ms: 80 },
      { id: 'slow', item: '', effect: '히트스톱', at: { ms: 120 }, ms: 50 }
    ]
  }
  const names = issueNames(scene)
  expect([...names.items.values()]).toEqual(['「봄날의 산책을 함께 해…」 1', '「봄날의 산책을 함께 해…」 2', '구름 1', '구름 2'])
  const plain = checkTiming(scene)
  expect(plain[0].message).toContain('slow · pause')
  const display = checkTiming(scene, undefined, names)
  expect(display[0].message).toContain('히트스톱 2 · 히트스톱 1')
  expect(display[1].message).toContain('「봄날의 산책을 함께 해…」 2 이동 · 도착 기준')
  expect(display.map(i => i.items)).toEqual(plain.map(i => i.items))
})
