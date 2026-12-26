import { z } from 'zod'
import type { Comment, Scene, Video } from './types'

const name = z.string().min(1)
const id = name.regex(/^[\p{L}\p{N}_-]+$/u)
const ms = z.int().nonnegative()
const point = z.tuple([z.int(), z.int()])
const color = z.string().regex(/^#[0-9a-f]{6}$/i)
const base = { id, from: ms.optional(), to: ms.optional() }
const item = z.union([
  z.strictObject({
    ...base, asset: name, animation: name, speed: z.number().positive(),
    flip: z.boolean(), scale: z.int().positive(), foot: point,
    play: z.tuple([ms, ms]).refine(([a, b]) => a < b).optional()
  }),
  z.strictObject({ ...base, text: name, center: point, size: z.int().positive(), color: color.optional() }),
  z.strictObject({ ...base, line: z.array(point).min(2), color })
])
const effectBase = { id, item: id, at: z.strictObject({ ms }), ms: z.int().positive() }
const effect = z.discriminatedUnion('effect', [
  z.strictObject({ ...effectBase, effect: z.enum(['리빌', '디더 디졸브', '라인 드로잉']) }),
  z.strictObject({ ...effectBase, effect: z.literal('이동'), by: point }),
  z.strictObject({ ...effectBase, effect: z.literal('딤'), amount: z.number().min(0).max(1) })
])
const unique = (rows: { id: string }[]) => new Set(rows.map(row => row.id)).size === rows.length

export const sceneSchema: z.ZodType<Scene> = z.strictObject({
  id, title: name, ms: z.int().positive(),
  items: z.array(item).refine(unique, '항목 ID가 중복됩니다.'),
  effects: z.array(effect).refine(unique, '이펙트 ID가 중복됩니다.'),
  allowOverlap: z.array(z.tuple([id, id])).optional(),
  background: name.optional()
}).superRefine((scene, ctx) => {
  for (const e of scene.effects) {
    const target = scene.items.find(i => i.id === e.item)
    if (!target || (e.effect === '라인 드로잉' && !('line' in target)) ||
      ((e.effect === '리빌' || e.effect === '디더 디졸브') && !('asset' in target))) {
      ctx.addIssue({ code: 'custom', message: e.id + ' 이펙트의 대상을 확인하세요.' })
    }
  }
})

export const videoSchema: z.ZodType<Video> = z.strictObject({
  title: name, width: z.literal(320), height: z.literal(180), fps: z.literal(60),
  scenes: z.array(z.strictObject({
    id, file: z.string().regex(/^[\p{L}\p{N}_-]+\.json$/u),
    transition: z.enum(['컷', '페이드', '디더 디졸브'])
  })).min(1).refine(unique).refine(rows => new Set(rows.map(row => row.file)).size === rows.length)
})
export const commentsSchema: z.ZodType<Comment[]> = z.array(z.strictObject({
  id, scenes: z.array(id).length(1), item: z.string(), from: ms, to: ms,
  text: name, state: z.enum(['대기', '실행 중', '검토', '승인', '반려'])
})).refine(unique)
