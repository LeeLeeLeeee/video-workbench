import { z } from 'zod'
import type { Comment, Scene, SoundLibrary, Video } from './types'
import { originalTiming, resolveScene } from './time'

const name = z.string().min(1)
const id = name.regex(/^[\p{L}\p{N}_-]+$/u)
const ms = z.int().nonnegative()
const point = z.tuple([z.int(), z.int()])
const color = z.string().regex(/^#[0-9a-f]{6}$/i)
const markerRef = z.strictObject({ marker: id, plus: z.int().optional() })
const at = z.union([z.strictObject({ ms }), markerRef, z.strictObject({ after: id, plus: z.int().optional() })])
const boundary = z.union([ms, markerRef]).optional()
const base = { id, from: boundary, to: boundary }
const beforeTrim = z.strictObject({ from: boundary, to: boundary }).optional()
const item = z.union([
  z.strictObject({
    ...base, beforeTrim, asset: name, animation: name, speed: z.number().positive(), startCut: z.int().positive().optional(),
    flip: z.boolean(), scale: z.number().positive(), foot: point,
    play: z.tuple([ms, ms]).refine(([a, b]) => a < b).optional(),
    depth: z.number().min(0).max(4).optional(), tile: z.boolean().optional(), background: id.optional()
  }).refine(i => Number.isSafeInteger(i.scale) || (i.background && i.scale < 1), '배경만 1배보다 작게 놓을 수 있습니다.'),
  z.strictObject({ ...base, text: name, speaker: id.nullish(), wrap: z.int().positive().optional(), center: point, size: z.int().positive(), color: color.optional(),
    edge: z.strictObject({ kind: z.enum(['테두리', '받침']), color }).optional() }),
  z.strictObject({ ...base, line: z.array(point).min(2), color, beforeTrim })
]).refine(i => !('beforeTrim' in i && i.beforeTrim) || (typeof i.from === 'number' && i.to === undefined), '가려진 항목의 시작 시각을 확인하세요.')
const effectBase = { id, item: id, at, ms: z.int().positive().optional(), until: markerRef.optional() }
const screenBase = { ...effectBase, item: z.literal(''), cut: ms.optional() }
const ease = z.enum(['가속', '감속', '부드럽게']).optional()
const angle = z.number()
const seed = z.int().optional()
const share = z.number().min(0).max(1)
const count = z.int().positive()
const size = z.number().positive()
const level = { amount: z.number().nonnegative(), fade: z.tuple([ms, ms]).optional() }
const shareLevel = { ...level, amount: share }
const effect = z.discriminatedUnion('effect', [
  z.strictObject({ ...effectBase, effect: z.enum(['리빌', '디더 디졸브', '라인 드로잉']) }),
  z.strictObject({ ...effectBase, effect: z.literal('이동'), by: point, ease, reverse: z.boolean().optional() }),
  z.strictObject({ ...effectBase, effect: z.literal('딤'), amount: share }),
  z.strictObject({ ...effectBase, effect: z.literal('회전'), turn: angle, ease, swing: size.optional() }),
  z.strictObject({ ...effectBase, effect: z.literal('동작'), animation: name, speed: size.optional() }),
  z.strictObject({ ...effectBase, effect: z.literal('잔상'), count: count.max(12), gap: count, color }),
  // 0 ms cuts straight to the new framing.
  z.strictObject({ ...screenBase, effect: z.literal('카메라'), ms: ms.optional(), center: point.optional(), follow: id.optional(), zoom: z.number().min(0.5).max(6).optional(), ease }),
  z.strictObject({ ...screenBase, effect: z.literal('흔들림'), power: size, seed }),
  z.strictObject({ ...screenBase, effect: z.literal('히트스톱') }),
  z.strictObject({ ...screenBase, effect: z.literal('슬로 모션'), rate: share }),
  z.strictObject({ ...screenBase, effect: z.literal('스피드 라인'), count: count.max(200), length: size, color,
    angle: angle.optional(), center: point.optional(), inner: size.optional(), behind: id.optional(), seed }),
  z.strictObject({ ...screenBase, effect: z.literal('입자'), count: count.max(400), area: z.tuple([z.int(), z.int(), ms, ms]),
    life: count, speed: z.tuple([z.number(), z.number()]), angle, spread: angle, colors: z.array(color).min(1), size: count.optional(),
    gravity: z.number().optional(), floor: z.int().optional(), to: point.optional(), asset: name.optional(), spin: angle.optional(),
    full: z.boolean().optional(), depth: z.number().min(0).max(4).optional(), behind: id.optional(), seed }),
  z.strictObject({ ...screenBase, effect: z.literal('파동'), center: point, radius: size, width: size, power: z.number(),
    rings: count.max(6).optional(), squash: size.max(1).optional(), color: color.optional(), broken: share.optional() }),
  z.strictObject({ ...screenBase, effect: z.literal('색 분리'), ...level, angle: angle.optional() }),
  z.strictObject({ ...screenBase, effect: z.literal('방향 블러'), ...level, angle: angle.optional() }),
  z.strictObject({ ...screenBase, effect: z.literal('블룸'), ...level, threshold: share }),
  z.strictObject({ ...screenBase, effect: z.literal('비네트'), ...shareLevel }),
  z.strictObject({ ...screenBase, effect: z.literal('색 빼기'), ...shareLevel, keep: z.array(color).max(2).optional() }),
  z.strictObject({ ...screenBase, effect: z.literal('빛줄기'), ...shareLevel, center: point, angle, width: size, length: size, color }),
  z.strictObject({ ...screenBase, effect: z.literal('임팩트 프레임'), colors: z.tuple([color, color]), threshold: share.optional() })
])
const unique = (rows: { id: string }[]) => new Set(rows.map(row => row.id)).size === rows.length

const sceneShape = z.strictObject({
  id, title: name, ms: z.int().positive(), fullMs: z.int().positive().optional(),
  markers: z.array(z.strictObject({ id, name, ms, endOf: id.optional() })).refine(unique, '마커 ID가 중복됩니다.').optional(),
  sounds: z.array(z.strictObject({ id, sound: name, at, volume: z.number(), pan: z.enum(['left', 'right']).optional(), fadeOut: ms.optional(), hidden: z.literal(true).optional() })).refine(unique, '소리 ID가 중복됩니다.').optional(),
  items: z.array(item).refine(unique, '항목 ID가 중복됩니다.'),
  effects: z.array(effect).refine(unique, '이펙트 ID가 중복됩니다.'),
  allowOverlap: z.array(z.tuple([id, id])).optional(),
  background: name.optional()
}).superRefine((scene, ctx) => {
  try { resolveScene(originalTiming(scene as Scene)) }
  catch (err) { ctx.addIssue({ code: 'custom', message: (err as Error).message }) }
  for (const i of scene.items) {
    if (!('text' in i) || !i.speaker) continue
    if (scene.items.some(a => a.id === i.speaker && 'asset' in a && !a.background)) continue
    ctx.addIssue({ code: 'custom', message: i.id + ' 대사의 화자를 확인하세요.' })
  }
  const known = (ref?: string) => ref === undefined || scene.items.some(i => i.id === ref)
  for (const e of scene.effects) {
    if (e.item === '') {
      if (('follow' in e && !known(e.follow)) || ('behind' in e && !known(e.behind))) {
        ctx.addIssue({ code: 'custom', message: e.id + ' 이펙트가 가리키는 항목이 없습니다.' })
      }
      continue
    }
    const target = scene.items.find(i => i.id === e.item)
    if (!target || (e.effect === '라인 드로잉' && !('line' in target)) ||
      (['리빌', '디더 디졸브', '회전', '동작', '잔상'].includes(e.effect) && !('asset' in target))) {
      ctx.addIssue({ code: 'custom', message: e.id + ' 이펙트의 대상을 확인하세요.' })
    }
  }
})

// resolveScene enforces the mutually exclusive ms / until fields across all effect kinds.
export const sceneSchema = sceneShape as z.ZodType<Scene>
export const soundsSchema: z.ZodType<SoundLibrary> = z.record(name, z.strictObject({
  file: z.string().regex(/^[^/\\\0]+\.wav$/i), skip: ms, source: z.string(), license: z.string(), checked: z.string()
}))

export const videoSchema: z.ZodType<Video> = z.strictObject({
  backgroundSound: z.strictObject({ sound: name, volume: z.number(), fade: z.tuple([ms, ms]) }).optional(),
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
