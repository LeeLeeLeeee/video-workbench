import { playbackScene } from '../shared/time'
import type { Issue, Project, Scene } from '../shared/types'

const rate = 48000

// Walk RIFF chunks, including padding and non-audio metadata. Convert once on import.
export function decodeWav(bytes: Uint8Array): Float32Array {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (i: number) => v.getUint16(i, true)
  const u32 = (i: number) => v.getUint32(i, true)
  const tag = (i: number) => String.fromCharCode(...bytes.subarray(i, i + 4))
  const invalid = new Error('읽을 수 없는 WAV 파일입니다.')
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw invalid
  let fmt = 0, data = 0, size = 0
  for (let i = 12; i + 8 <= bytes.length;) {
    const n = u32(i + 4)
    if (i + 8 + n > bytes.length) throw invalid
    if (tag(i) === 'fmt ' && n >= 16) fmt = i + 8
    if (tag(i) === 'data') { data = i + 8; size = n }
    i += 8 + n + n % 2
  }
  if (!fmt || !size) throw invalid
  const format = u16(fmt), channels = u16(fmt + 2), hz = u32(fmt + 4), width = u16(fmt + 14) / 8
  const stride = channels * width
  if (![1, 2].includes(channels) || hz < 8000 || ![1, 2, 3, 4].includes(width) || size % stride ||
      !(format === 1 || (format === 3 && width === 4))) throw invalid
  function sample(i: number) {
    if (format === 3) return v.getFloat32(i, true)
    if (width === 1) return (v.getUint8(i) - 128) / 128
    if (width === 2) return v.getInt16(i, true) / 32768
    if (width === 3) return (v.getInt8(i + 2) * 65536 + u16(i)) / 8388608
    return v.getInt32(i, true) / 2147483648
  }
  const mono = new Float32Array(size / stride)
  for (let i = 0; i < mono.length; i++) {
    const p = data + stride * i
    mono[i] = channels === 1 ? sample(p) : (sample(p) + sample(p + width)) / 2
    if (!Number.isFinite(mono[i])) throw invalid
  }
  if (hz === rate) return mono
  const output = new Float32Array(Math.round(mono.length * rate / hz))
  for (let i = 0; i < output.length; i++) {
    const x = i * hz / rate, j = Math.floor(x)
    output[i] = mono[j] + ((mono[j + 1] ?? mono[j]) - mono[j]) * (x - j)
  }
  return output
}

export function silenceMs(samples: Float32Array) {
  const first = samples.findIndex(x => Math.abs(x) >= .001)
  return Math.floor((first < 0 ? samples.length : first) / 48)
}

export function sceneStart(scenes: Scene[], index: number) {
  let start = 0
  for (let i = 0; i < index; i++) start += Math.round(scenes[i].ms * 60 / 1000) * 800
  return start
}

function tracks(project: Project) {
  const { scenes, video, sounds, samples } = project
  const end = sceneStart(scenes, scenes.length)
  function track(index: number, id: string, sound: string, ms: number, db: number, fade?: [number, number]) {
    const start = sceneStart(scenes, index) + ms * 48
    const data = sounds && samples && Object.hasOwn(sounds, sound) && Object.hasOwn(samples, sound)
      ? samples[sound].subarray(sounds[sound].skip * 48) : undefined
    return { index, id, sound, ms, start, data, gain: 10 ** (db / 20), fade,
      stop: fade ? end : start + (data?.length ?? 0) }
  }
  const list = scenes.flatMap((scene, i) => playbackScene(scene).sounds?.map(c =>
    track(i, c.id, c.sound, c.at.ms, c.volume)) ?? [])
  const bg = video.backgroundSound
  if (bg) list.push(track(0, '배경음', bg.sound, 0, bg.volume, bg.fade))
  return { list, end }
}

// The browser and MP4 encoder consume this same unclipped buffer, including tails across cuts.
function mix({ list, end }: ReturnType<typeof tracks>, from = 0, to = end) {
  const output = new Float32Array(to - from)
  for (const { start, stop, gain, data, fade } of list) {
    if (!data?.length) continue
    const [rise, fall] = fade ?? [0, 0]
    for (let i = Math.max(from, start); i < Math.min(stop, to); i++) {
      const level = Math.min(1, rise ? i / (rise * 48) : 1, fall ? (end - i - 1) / (fall * 48) : 1)
      output[i - from] += data[(i - start) % data.length] * gain * level
    }
  }
  return output
}

export function mixSound(project: Project) {
  return mix(tracks(project))
}

function peak(samples: Float32Array) {
  let value = 0, at = 0
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i]) <= value) continue
    value = Math.abs(samples[i])
    at = i
  }
  return { peakDbFS: value ? +(20 * Math.log10(value)).toFixed(3) : null, peakMs: at / 48 }
}

export function soundReport(project: Project, index: number) {
  const { scenes } = project
  const from = sceneStart(scenes, index), to = sceneStart(scenes, index + 1)
  const plan = tracks(project)
  const clips = plan.list.filter(t => t.index === index || (t.start < to && t.stop > from)).map(t => {
    const at = scenes[t.index].sounds?.find(c => c.id === t.id)?.at
    const marker = at && 'marker' in at ? { marker: at.marker, offsetMs: at.plus ?? 0 } : {}
    const part = mix({ list: [t], end: plan.end }, from, to)
    return { scene: scenes[t.index].id, id: t.id, sound: t.sound, startMs: (t.start - from) / 48,
      ...marker, ...peak(part) }
  })
  return { scene: scenes[index].id, clips, ...peak(mix(plan, from, to)) }
}

export function checkSound(project: Project): Issue[] {
  const steps = checkSoundSteps(project)
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}

export function* checkSoundSteps(project: Project, names?: Map<string, string>[]) {
  const issues: Issue[] = []
  const { scenes, sounds } = project
  function warn(index: number, ms: number, id: string, message: string) {
    issues.push({ scene: scenes[index].id, ms, message, kind: '소리', items: [id], boxes: [] })
  }
  const plan = tracks(project)
  for (const { index, ms, id, sound, data, stop } of plan.list) {
    const name = names?.[index].get(id) ?? sound
    if (!data?.length) warn(index, ms, id, '없는 소리 또는 비어 있는 소리 · ' + name)
    if (ms < 0 || ms >= scenes[index].ms) warn(index, ms, id, '씬 밖에서 시작하는 소리 · ' + name)
    if (stop > plan.end) warn(index, ms, id, '영상 끝에서 잘리는 소리 · ' + name)
  }
  for (const [sound, info] of Object.entries(sounds ?? {})) {
    if (info.license.trim()) continue
    const first = plan.list.find(t => t.sound === sound)
    if (first) warn(first.index, first.ms, first.id, '허락 조건이 비어 있습니다. ' + (names?.[first.index].get(first.id) ?? sound))
  }
  if (!plan.list.length) return issues
  for (const [i, scene] of scenes.entries()) {
    yield
    const part = mix(plan, sceneStart(scenes, i), sceneStart(scenes, i + 1))
    const at = part.findIndex(x => Math.abs(x) > 1)
    if (at >= 0) warn(i, Math.floor(at / 48), scene.id, '합친 소리가 0 dBFS를 넘습니다. 최대 ' + peak(part).peakDbFS + ' dBFS')
  }
  return issues
}
