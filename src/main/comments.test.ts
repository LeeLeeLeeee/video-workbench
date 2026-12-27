import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { commentRange } from '../renderer/model'
import { createProject } from './projects'
import { Session, promptFor } from './session'

vi.mock('./agent', () => ({ startAgent: vi.fn() }))

test('씬을 줄여 일부나 전부가 사라진 코멘트는 원래 구간을 보존하고 전송 전에 멈춘다', async () => {
  const parent = mkdtempSync(join(tmpdir(), 'film-comments-'))
  onTestFinished(() => rmSync(parent, { recursive: true, force: true }))
  const root = createProject(resolve('samples'), parent, '자막', '')
  const session = await Session.open(root, { program: '', script: '' }, () => {})
  const first = session.view().scenes[0]
  const comment = { scene: first.id, item: '', text: '더 밝게', to: 4000 }
  await session.addComment({ ...comment, from: 3500 })
  await session.addComment({ ...comment, from: 2500 })
  await session.edit({ scenes: { first: { ...first, ms: 3000 } } })
  await expect(session.send(first.id, 'claude')).rejects.toThrow('씬 밖')
  const [gone, partial] = session.view().comments
  expect(gone).toMatchObject({ from: 3500, to: 4000, state: '대기' })
  await session.removeComment(gone.id)
  await expect(session.send(first.id, 'claude')).rejects.toThrow('씬 밖')
  expect(existsSync(join(root, 'runs'))).toBe(false)
  await session.undo()
  const { scenes, video } = session.view()
  const project = { scenes, video, assets: {}, sounds: {}, samples: {}, comments: [partial] }
  expect(promptFor(project, first.id, 'first.json', [partial])).toContain('2500~4000밀리초')
})

test('자막의 코멘트는 마커에서 시작해 씬 끝까지만 잡는다', () => {
  const scene = { id: 'a', title: '첫 씬', ms: 3000, effects: [], markers: [{ id: 'm', name: '인사', ms: 2000 }],
    items: [{ id: 't', from: { marker: 'm' }, to: 4000, center: [160, 90] as [number, number], size: 14, text: '안녕' }] }
  expect(commentRange(scene, 't', 2500)).toEqual([2000, 3000])
})
