import { expect, test } from 'vitest'
import { afterTimingEdit } from '../shared/time'
import { sceneSchema, soundsSchema } from '../shared/schema'
import type { Project, Scene } from '../shared/types'
import { checkSound, decodeWav, mixClip, mixSound, sceneStart, silenceMs, soundReport } from './sound'

function fixture(n = 2): Project {
  const scenes: Scene[] = Array.from({ length: n }, (_, i) =>
    ({ id: 's' + i, title: '시험', ms: 1008, items: [], effects: [] }))
  return {
    scenes, assets: {}, comments: [], video: { title: '시험', width: 320, height: 180, fps: 60,
      scenes: scenes.map(({ id }) => ({ id, file: id + '.json', transition: '컷' })) },
    sounds: { 종: { file: '종.wav', skip: 40, source: '직접 합성', license: '직접 제작', checked: '2026-12-27' } },
    samples: { 종: [new Float32Array(48 * 140).fill(.75, 48 * 40)] }
  }
}

test('앞 무음은 건너뛰고 프레임 기준으로 씬 열 개 뒤에도 정확히 맞춘다', () => {
  const p = fixture(11)
  p.scenes[10].sounds = [{ id: 'a', sound: '종', at: { ms: 0 }, volume: 0 }]
  expect(silenceMs(p.samples!.종)).toBe(40)
  expect(sceneStart(p.scenes, 10)).toBe(480000)
  expect(mixSound(p).read()[0].findIndex(x => x !== 0)).toBe(480000)
  expect(checkSound(p)).toEqual([])
})

test('앞 씬의 꼬리와 겹쳐 깨지는 첫 시각을 찾고 씬별 수치에도 포함한다', () => {
  const p = fixture()
  p.scenes[0].sounds = [{ id: 'a', sound: '종', at: { ms: 970 }, volume: 0 }]
  p.scenes[1].sounds = [{ id: 'b', sound: '종', at: { ms: 20 }, volume: 0 }]
  expect(checkSound(p)).toMatchObject([{ scene: 's1', ms: 20 }])
  expect(soundReport(p, 1)).toMatchObject({ clips: [{ startMs: -30 }, { startMs: 20 }], peakMs: 20, peakDbFS: 3.522 })
  p.scenes[1].sounds[0].volume = -12
  expect(checkSound(p)).toEqual([])
})

test('배경음은 씬을 넘어 반복하고 영상 양 끝에서만 줄어든다', () => {
  const p = fixture()
  p.video.backgroundSound = { sound: '종', volume: 0, fade: [100, 50] }
  p.samples!.종 = [new Float32Array(48 * 40 + 7)]
  p.samples!.종[0].fill(.5, 48 * 40, -1)
  const audio = mixSound(p).read()[0]
  expect(audio[0]).toBe(0)
  expect(audio[48000]).toBe(.5)
  expect(audio[48000 + 6 - 48000 % 7]).toBe(0)
  expect(audio.at(-1)).toBe(0)
})

test('허락 조건, 없는 소리, 영상 끝의 잘림을 알리고 경로 이탈을 거부한다', () => {
  const p = fixture(1)
  p.sounds!.종.license = ''
  p.scenes[0].sounds = [{ id: 'a', sound: '종', at: { ms: 960 }, volume: 0 },
    { id: 'b', sound: '없음', at: { ms: 0 }, volume: 0 }]
  expect(checkSound(p).map(i => i.message).join(' ')).toMatch(/잘리는.*없는.*허락/)
  p.scenes[0].sounds[1].sound = 'constructor'
  p.samples = { ...p.samples }
  expect(checkSound(p).some(i => i.message.includes('없는 소리'))).toBe(true)
  p.sounds!.종.file = '../종.wav'
  expect(soundsSchema.safeParse(p.sounds).success).toBe(false)
})

test('24kHz 스테레오 PCM을 48kHz로 읽어 반대 위상도 보존한다', () => {
  const wav = Buffer.alloc(52)
  wav.write('RIFF')
  wav.writeUInt32LE(44, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(2, 22)
  wav.writeUInt32LE(24000, 24)
  wav.writeUInt32LE(96000, 28)
  wav.writeUInt16LE(4, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(8, 40)
  wav.writeInt16LE(16384, 48)
  wav.writeInt16LE(-16384, 50)
  const [left, right] = decodeWav(wav)
  expect([...left]).toEqual([0, .25, .5, .5])
  expect([...right]).toEqual([0, -.25, -.5, -.5])
  expect(() => decodeWav(wav.subarray(0, 49))).toThrow()
})

test('씬 끝부터 시작하는 소리는 다음 씬과 검수에서 빠진다', () => {
  const p = fixture()
  p.sounds!.종.license = ''
  p.scenes[0].sounds = [{ id: 's', sound: '종', at: { ms: 1008 }, volume: 0 }]
  p.scenes[0] = afterTimingEdit({ ...p.scenes[0], ms: 1500 }, p.scenes[0])
  expect(mixSound(p).read()[0].some(x => x !== 0)).toBe(false)
  expect(checkSound(p)).toEqual([])
  expect(soundReport(p, 1).clips).toEqual([])
  p.scenes[0].ms = 1500
  expect(mixSound(p).read()[0].findIndex(x => x !== 0)).toBe(1008 * 48)
  expect(checkSound(p)[0].message).toContain('허락')
})

test('옛 씬의 끝을 넘겨 시작하던 소리는 다음 씬에서 그대로 들리고 경고도 남는다', () => {
  const p = fixture()
  p.scenes[0].sounds = [{ id: 's', sound: '종', at: { ms: 1100 }, volume: 0 }]
  expect(mixSound(p).read()[0].findIndex(x => x !== 0)).toBe(1100 * 48)
  expect(checkSound(p)[0].message).toContain('씬 밖')
})

test('모노는 두 채널에서 같은 크기로 들리고 미사용 스테레오는 채널을 늘리지 않는다', () => {
  const p = fixture()
  p.sounds!.좌우 = { ...p.sounds!.종, file: '좌우.wav', skip: 0 }
  const left = new Float32Array(4800), right = new Float32Array(4800)
  left.fill(.25, 960)
  right.fill(-.25, 480)
  p.samples!.좌우 = [left, right]
  expect(silenceMs(p.samples!.좌우)).toBe(10)
  p.scenes[0].sounds = [{ id: 'a', sound: '종', at: { ms: 0 }, volume: 0 }]
  expect(mixSound(p).channels).toBe(1)
  p.scenes[1].sounds = [{ id: 'b', sound: '좌우', at: { ms: 0 }, volume: 0 }]
  expect(mixSound(p, 0).channels).toBe(1)
  const [first, second] = [...mixSound(p).blocks()]
  expect(first.map(c => c[0])).toEqual([.75, .75])
  expect(second.map(c => c[480])).toEqual([0, -.25])
  expect(second.map(c => c[960])).toEqual([.25, -.25])
  expect(soundReport(p, 1)).toMatchObject({ peakMs: 10, peakDbFS: -12.041 })
})

test('컷을 넘긴 스테레오와 모노가 한쪽에서만 0 dBFS를 넘어도 첫 시각과 최대치를 알린다', () => {
  const p = fixture()
  p.sounds!.좌우 = { ...p.sounds!.종, file: '좌우.wav', skip: 0 }
  p.samples!.좌우 = [new Float32Array(4800).fill(-.75), new Float32Array(4800).fill(.75)]
  p.scenes[0].sounds = [{ id: 'a', sound: '좌우', at: { ms: 970 }, volume: 0 }]
  p.scenes[1].sounds = [{ id: 'b', sound: '종', at: { ms: 20 }, volume: 0 }]
  expect(mixSound(p, 1).read().map(c => c[960])).toEqual([0, 1.5])
  expect(checkSound(p)).toMatchObject([{ scene: 's1', ms: 20, message: expect.stringContaining('3.522 dBFS') }])
  expect(soundReport(p, 1)).toMatchObject({ peakMs: 20, peakDbFS: 3.522 })
})

test('한 번만 여운을 줄이면 같은 파일의 다른 소리와 시작 시각은 그대로다', () => {
  const p = fixture(1)
  const a = { id: 'a', sound: '종', at: { ms: 0 }, volume: 0 }
  const b = { ...a, id: 'b', at: { ms: 950 } }
  p.scenes[0].sounds = [a, b]
  const before = mixSound(p).read()[0]
  expect(checkSound(p)[0].message).toContain('잘리는')
  p.scenes[0].sounds[1] = { ...b, fadeOut: 30 }
  const after = mixSound(p).read()[0]
  expect(after.slice(0, 970 * 48)).toEqual(before.slice(0, 970 * 48))
  expect(after[985 * 48]).toBeCloseTo(.375, 3)
  expect(after.at(-1)).toBe(0)
  expect(checkSound(p)).toEqual([])
  expect(mixClip(p, 0, 'b').read()[0]).toEqual(after.slice(950 * 48))
})

test('여운은 씬과 1초 블록을 넘어 두 채널에서 함께 줄어든다', () => {
  const p = fixture()
  p.samples!.종.push(new Float32Array(48 * 140).fill(-.75))
  p.scenes[0].sounds = [{ id: 'a', sound: '종', at: { ms: 950 }, volume: 0, fadeOut: 300 }]
  const [first, second] = [...mixSound(p).blocks()]
  expect(first[0][950 * 48]).toBe(.75)
  expect(second[0][0]).toBeCloseTo(.375, 3)
  expect(second[1][0]).toBe(-second[0][0])
  expect(second[0][50 * 48 - 1]).toBe(0)
  expect(soundReport(p, 1).peakDbFS).toBeCloseTo(-8.52, 2)
})

test('여운이 없으면 파일에 새 값이 생기지 않고 음량도 같다', () => {
  const p = fixture(1)
  const scene = p.scenes[0]
  const clip = { id: 'a', sound: '종', at: { ms: 0 }, volume: 0 }
  scene.sounds = [clip]
  expect(sceneSchema.parse(scene)).toEqual(scene)
  expect(mixClip(p, 0, 'a').length).toBe(8 * 800)
  const before = mixSound(p).read()[0]
  scene.sounds = [{ ...clip, fadeOut: 0 }]
  expect(mixSound(p).read()[0]).toEqual(before)
  for (const fadeOut of [-1, .5, '300']) expect(sceneSchema.safeParse({ ...scene, sounds: [{ ...clip, fadeOut }] }).success).toBe(false)
})

test('같은 모노를 양쪽에 놓으면 개별 듣기, 씬 재생과 내보내기의 방향과 여운이 같다', () => {
  const p = fixture()
  const scene = p.scenes[0]
  const clip = { sound: '종', volume: 0, fadeOut: 40 }
  scene.sounds = [{ ...clip, id: 'a', at: { ms: 0 }, pan: 'left' }, { ...clip, id: 'b', at: { ms: 200 }, pan: 'right' }]
  expect(sceneSchema.parse(scene)).toEqual(scene)
  const out = mixSound(p)
  expect(out.channels).toBe(2)
  const all = [...out.blocks()][0]
  expect(all.map(c => c[0])).toEqual([.75, .1875])
  expect(all.map(c => c[9600])).toEqual([.1875, .75])
  expect(mixSound(p, 1).channels).toBe(1)
  const played = mixSound(p, 0).read()
  for (const { id, at } of scene.sounds) {
    const single = mixClip(p, 0, id).read()
    const start = 'ms' in at ? at.ms * 48 : 0
    expect(single).toHaveLength(2)
    single.forEach((c, i) => {
      expect(c).toEqual(all[i].slice(start, start + c.length))
      expect(c).toEqual(played[i].slice(start, start + c.length))
    })
  }
})

test('가운데 모노는 한 채널로 남고 스테레오 원본은 방향 값이 있어도 두 채널을 보존한다', () => {
  const p = fixture()
  const scene = p.scenes[0]
  scene.sounds = [{ id: 'a', sound: '종', at: { ms: 0 }, volume: 0 }]
  expect(sceneSchema.parse(scene).sounds![0]).not.toHaveProperty('pan')
  expect(mixSound(p).channels).toBe(1)
  scene.sounds[0].pan = 'left'
  p.samples!.종.push(new Float32Array(48 * 140).fill(.5))
  expect(mixSound(p).read().map(c => c[0])).toEqual([.75, .5])
})
