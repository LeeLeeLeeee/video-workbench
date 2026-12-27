import { expect, test } from 'vitest'
import { afterTimingEdit } from '../shared/time'
import { soundsSchema } from '../shared/schema'
import type { Project, Scene } from '../shared/types'
import { checkSound, decodeWav, mixSound, sceneStart, silenceMs, soundReport } from './sound'

function fixture(n = 2): Project {
  const scenes: Scene[] = Array.from({ length: n }, (_, i) =>
    ({ id: 's' + i, title: '시험', ms: 1008, items: [], effects: [] }))
  return {
    scenes, assets: {}, comments: [], video: { title: '시험', width: 320, height: 180, fps: 60,
      scenes: scenes.map(({ id }) => ({ id, file: id + '.json', transition: '컷' })) },
    sounds: { 종: { file: '종.wav', skip: 40, source: '직접 합성', license: '직접 제작', checked: '2026-12-27' } },
    samples: { 종: new Float32Array(48 * 140).fill(.75, 48 * 40) }
  }
}

test('앞 무음은 건너뛰고 프레임 기준으로 씬 열 개 뒤에도 정확히 맞춘다', () => {
  const p = fixture(11)
  p.scenes[10].sounds = [{ id: 'a', sound: '종', at: { ms: 0 }, volume: 0 }]
  expect(silenceMs(p.samples!.종)).toBe(40)
  expect(sceneStart(p.scenes, 10)).toBe(480000)
  expect(mixSound(p).findIndex(x => x !== 0)).toBe(480000)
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
  p.samples!.종 = new Float32Array(48 * 40 + 7)
  p.samples!.종.fill(.5, 48 * 40, -1)
  const audio = mixSound(p)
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

test('24kHz 스테레오 PCM을 48kHz 모노로 읽는다', () => {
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
  expect([...decodeWav(wav)]).toEqual([0, .125, .25, .25])
  expect(() => decodeWav(wav.subarray(0, 49))).toThrow()
})

test('씬 끝부터 시작하는 소리는 다음 씬과 검수에서 빠진다', () => {
  const p = fixture()
  p.sounds!.종.license = ''
  p.scenes[0].sounds = [{ id: 's', sound: '종', at: { ms: 1008 }, volume: 0 }]
  p.scenes[0] = afterTimingEdit({ ...p.scenes[0], ms: 1500 }, p.scenes[0])
  expect(mixSound(p).some(x => x !== 0)).toBe(false)
  expect(checkSound(p)).toEqual([])
  expect(soundReport(p, 1).clips).toEqual([])
  p.scenes[0].ms = 1500
  expect(mixSound(p).findIndex(x => x !== 0)).toBe(1008 * 48)
  expect(checkSound(p)[0].message).toContain('허락')
})

test('옛 씬의 끝을 넘겨 시작하던 소리는 다음 씬에서 그대로 들리고 경고도 남는다', () => {
  const p = fixture()
  p.scenes[0].sounds = [{ id: 's', sound: '종', at: { ms: 1100 }, volume: 0 }]
  expect(mixSound(p).findIndex(x => x !== 0)).toBe(1100 * 48)
  expect(checkSound(p)[0].message).toContain('씬 밖')
})
