import { playbackScene } from '../shared/time'
import type { Issue, Project, Scene, SoundClip } from '../shared/types'

const rate = 48000

// Walk RIFF chunks, including padding and non-audio metadata. Convert once on import.
export function decodeWav(bytes: Uint8Array): Float32Array[] {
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
  return Array.from({ length: channels }, (_, channel) => {
    const input = new Float32Array(size / stride)
    for (let i = 0; i < input.length; i++) {
      input[i] = sample(data + stride * i + channel * width)
      if (!Number.isFinite(input[i])) throw invalid
    }
    if (hz === rate) return input
    const output = new Float32Array(Math.round(input.length * rate / hz))
    for (let i = 0; i < output.length; i++) {
      const x = i * hz / rate, j = Math.floor(x)
      output[i] = input[j] + ((input[j + 1] ?? input[j]) - input[j]) * (x - j)
    }
    return output
  })
}

export function silenceMs(samples: Float32Array[]) {
  return Math.min(...samples.map(channel => {
    const first = channel.findIndex(x => Math.abs(x) >= .001)
    return Math.floor((first < 0 ? channel.length : first) / 48)
  }))
}

const frameSamples = (ms: number) => Math.round(ms * 60 / 1000) * 800

export function sceneStart(scenes: Scene[], index: number) {
  let start = 0
  for (let i = 0; i < index; i++) start += frameSamples(scenes[i].ms)
  return start
}

function tracks(project: Project) {
  const { scenes, video, sounds, samples } = project
  const end = sceneStart(scenes, scenes.length)
  function track(index: number, id: string, sound: string, ms: number, db: number, fadeOut = 0, pan?: SoundClip['pan'], fade?: [number, number]) {
    const start = sceneStart(scenes, index) + ms * 48
    const data = sounds && samples && Object.hasOwn(sounds, sound) && Object.hasOwn(samples, sound)
      ? samples[sound].map(channel => channel.subarray(sounds[sound].skip * 48)) : undefined
    const stop = fade ? end : start + (data?.[0].length ?? 0)
    const tail = Math.max(0, Math.min(fadeOut * 48, Math.min(stop, end) - start))
    return { index, id, sound, ms, start, data, pan: data?.length === 1 ? pan : undefined, gain: 10 ** (db / 20), fade, stop, tail }
  }
  const list = scenes.flatMap((scene, i) => playbackScene(scene).sounds?.map(c =>
    track(i, c.id, c.sound, c.at.ms, c.volume, c.fadeOut, c.pan)) ?? [])
  const bg = video.backgroundSound
  if (bg) list.push(track(0, '배경음', bg.sound, 0, bg.volume, 0, undefined, bg.fade))
  return { list, end }
}

function channelCount({ list }: ReturnType<typeof tracks>, from: number, to: number) {
  return list.some(t => (t.pan || t.data?.length === 2) && t.data?.[0].length && t.start < to && t.stop > from) ? 2 : 1
}

/** 마지막 샘플은 0, 줄이기 시작하는 샘플은 원래 크기다. */
export function tailGain(remaining: number, tail: number) {
  if (!tail || remaining > tail) return 1
  return Math.max(0, remaining - 1) / Math.max(1, tail - 1)
}

// 한쪽 스피커로도 들리도록 방향을 정한 모노의 반대쪽은 약 12 dB만 낮춘다.
function mix(plan: ReturnType<typeof tracks>, from: number, to: number, channels = channelCount(plan, from, to)) {
  const output = Array.from({ length: channels }, () => new Float32Array(to - from))
  for (const { start, stop, gain, data, pan, fade, tail } of plan.list) {
    if (!data?.[0].length || start >= to || stop <= from) continue
    const end = Math.min(stop, plan.end)
    const [rise, fall] = fade ?? [0, 0]
    const left = data[0], right = data[1] ?? left
    const leftGain = pan === 'right' ? gain * .25 : gain
    const rightGain = pan === 'left' ? gain * .25 : gain
    for (let i = Math.max(from, start); i < Math.min(stop, to); i++) {
      const level = tail ? tailGain(end - i, tail) : Math.min(1, rise ? i / (rise * 48) : 1, fall ? (plan.end - i - 1) / (fall * 48) : 1)
      const at = (i - start) % left.length
      output[0][i - from] += left[at] * leftGain * level
      if (channels === 2) output[1][i - from] += right[at] * rightGain * level
    }
  }
  return output
}

export function mixSound(project: Project, index?: number) {
  const plan = tracks(project)
  const from = index === undefined ? 0 : sceneStart(project.scenes, index)
  const to = index === undefined ? plan.end : sceneStart(project.scenes, index + 1)
  return stream(plan, from, to)
}

/** 여운을 적용한 소리는 영상 끝에 맞춰 듣는다. */
export function mixClip(project: Project, index: number, id: string) {
  const plan = tracks(project)
  const clip = plan.list.find(t => t.index === index && t.id === id && !t.fade)
  if (!clip) return stream({ list: [], end: 0 }, 0, 0)
  // 여운을 지정하지 않은 경우 기존 개별 듣기처럼 원본 길이를 프레임에 맞춘다.
  const ms = Math.ceil((project.samples?.[clip.sound]?.[0].length ?? 0) / 48)
  const to = clip.tail ? Math.min(plan.end, clip.stop) : clip.start + frameSamples(ms)
  return stream({ list: [clip], end: plan.end }, clip.start, to)
}

function stream(plan: ReturnType<typeof tracks>, from: number, to: number) {
  const channels = channelCount(plan, from, to)
  // 미리듣기와 내보내기에서 전체 길이만큼의 임시 복사본을 만들지 않는다.
  function* blocks() {
    for (let i = from; i < to; i += rate) yield mix(plan, i, Math.min(i + rate, to), channels)
  }
  return { length: to - from, channels, blocks, read: () => mix(plan, from, to, channels) }
}

const dbFS = (value: number) => +(20 * Math.log10(value)).toFixed(3)

function peak(samples: Float32Array[]) {
  let value = 0, at = 0
  for (const channel of samples) {
    for (let i = 0; i < channel.length; i++) {
      const amplitude = Math.abs(channel[i])
      if (amplitude < value || (amplitude === value && i >= at)) continue
      value = amplitude
      at = i
    }
  }
  return { peakDbFS: value ? dbFS(value) : null, peakMs: at / 48 }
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
  for (const { index, ms, id, sound, data, stop, tail } of plan.list) {
    const name = names?.[index].get(id) ?? sound
    if (!data?.[0].length) warn(index, ms, id, '없는 소리 또는 비어 있는 소리 · ' + name)
    if (ms < 0 || ms >= scenes[index].ms) warn(index, ms, id, '씬 밖에서 시작하는 소리 · ' + name)
    if (stop > plan.end && !tail) warn(index, ms, id, '영상 끝에서 잘리는 소리 · ' + name)
  }
  for (const [sound, info] of Object.entries(sounds ?? {})) {
    if (info.license.trim()) continue
    const first = plan.list.find(t => t.sound === sound)
    if (first) warn(first.index, first.ms, first.id, '허락 조건이 비어 있습니다. ' + (names?.[first.index].get(first.id) ?? sound))
  }
  if (!plan.list.length) return issues
  for (const [i, scene] of scenes.entries()) {
    const from = sceneStart(scenes, i), to = sceneStart(scenes, i + 1)
    let first = Infinity, max = 0
    for (let start = from; start < to; start += rate) {
      yield
      for (const channel of mix(plan, start, Math.min(to, start + rate))) {
        for (let j = 0; j < channel.length; j++) {
          if (Math.abs(channel[j]) <= 1) continue
          first = Math.min(first, start - from + j)
          max = Math.max(max, Math.abs(channel[j]))
        }
      }
    }
    if (first < Infinity) warn(i, Math.floor(first / 48), scene.id, '합친 소리가 0 dBFS를 넘습니다. 최대 ' + dbFS(max) + ' dBFS')
  }
  return issues
}
