// 소리를 틀고, 지금 들리는 곳까지의 시간을 알려 준다. 섞는 계산은 core/sound가 한다.
import type { mixSound } from '../core/sound'

const RATE = 48000
let context: AudioContext | null = null

/** 시작한 뒤 흐른 시간(ms). 소리가 있으면 귀에 들리는 시각이고, 없으면 화면의 시계다. */
export interface Listening { ms(): number; stop(): void }

/** samples를 from(ms)부터 튼다. until이 있으면 from과 until 사이를 되풀이한다. */
export function listen(samples: ReturnType<typeof mixSound> | null, from: number, loop?: [number, number]): Listening {
  if (!samples || from * RATE / 1000 >= samples.length) {
    const start = performance.now()
    return { ms: () => performance.now() - start, stop: () => undefined }
  }
  const audio = context ??= new AudioContext({ sampleRate: RATE })
  void audio.resume()
  const buffer = audio.createBuffer(samples.channels, samples.length, RATE)
  let offset = 0
  for (const block of samples.blocks()) {
    block.forEach((data, channel) => buffer.copyToChannel(data, channel, offset))
    offset += block[0].length
  }
  const source = audio.createBufferSource()
  source.buffer = buffer
  if (loop) Object.assign(source, { loop: true, loopStart: loop[0] / 1000, loopEnd: loop[1] / 1000 })
  source.connect(audio.destination)
  const start = audio.currentTime + 0.02
  source.start(start, from / 1000)
  let last = 0
  return {
    ms() {
      const { contextTime = 0, performanceTime = 0 } = audio.getOutputTimestamp()
      // 장치가 막 켜졌으면 아직 값이 없다.
      const heard = contextTime > 0 ? contextTime + (performance.now() - performanceTime) / 1000 : 0
      last = Math.max(last, (heard - start) * 1000)
      return last
    },
    stop() {
      source.stop()
      source.disconnect()
    }
  }
}
