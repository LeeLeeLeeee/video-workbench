import { ipcRenderer } from 'electron'
import { checkScene, drawFrame, prepareAssets } from '../core/draw'
import { playbackScene } from '../shared/time'
import { checkSound, mixSound, sceneStart } from '../core/sound'
import type { Project } from '../shared/types'

async function run(project: Project, command: string, at: number) {
  if (command === 'sound') return waveform(project, at)
  const assets = await prepareAssets(project.assets)
  const { video } = project
  if (command === 'check') return [...project.scenes.flatMap(s => checkScene(s, assets)), ...checkSound(project)]
  const scenes = project.scenes.map(playbackScene)
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  function draw(i: number, ms: number) {
    drawFrame(canvas, scenes[i], ms, assets, video.scenes[i].transition)
  }
  if (command === 'still') {
    draw(0, at)
    return canvas.toDataURL()
  }
  if (command === 'sheet') {
    const sheet = document.createElement('canvas')
    sheet.width = 480 * 3
    sheet.height = 270 * scenes.length
    const paper = sheet.getContext('2d')!
    scenes.forEach((scene, i) => {
      const last = Math.round(scene.ms * 60 / 1000) - 1
      for (const [col, frame] of [0, Math.round(last / 2), last].entries()) {
        draw(i, frame * 1000 / 60)
        paper.drawImage(canvas, col * 480, i * 270, 480, 270)
      }
    })
    return sheet.toDataURL()
  }
  for (const [i, scene] of scenes.entries()) {
    const count = Math.round(scene.ms * 60 / 1000)
    for (let frame = 0; frame < count; frame++) {
      draw(i, frame * 1000 / 60)
      await ipcRenderer.invoke('frame', ctx.getImageData(0, 0, 1920, 1080).data.buffer)
    }
  }
}

ipcRenderer.once('run', (_event, project: Project, command: string, at: number) => {
  run(project, command, at).then(
    result => ipcRenderer.send('done', result),
    err => ipcRenderer.send('failed', String(err))
  )
})

function waveform(project: Project, index: number) {
  const { scenes } = project
  const data = mixSound(project).subarray(sceneStart(scenes, index), sceneStart(scenes, index + 1))
  const canvas = document.createElement('canvas')
  canvas.width = 1440
  canvas.height = 380
  const ctx = canvas.getContext('2d')!, width = 1380
  ctx.fillStyle = '#101928'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.font = '16px sans-serif'
  ctx.translate(30, 0)
  const duration = data.length / 48
  for (let i = 0; i < 10; i++) {
    ctx.fillStyle = '#334258'
    ctx.fillRect(i * width / 10, 62, 1, 270)
    ctx.fillStyle = '#c3cfe1'
    ctx.fillText((i * duration / 10000).toFixed(2) + 's', i * width / 10, 358)
  }
  for (let x = 0; x < width; x++) {
    let hi = 0, lo = 0
    for (let i = Math.floor(x * data.length / width); i < Math.floor((x + 1) * data.length / width); i++) {
      hi = Math.max(hi, data[i])
      lo = Math.min(lo, data[i])
    }
    ctx.fillStyle = hi > 1 || lo < -1 ? '#ff6262' : '#61d9ca'
    ctx.fillRect(x, 197 - Math.min(1, hi) * 135, 1, Math.min(2, hi - lo) * 135 + 1)
  }
  ctx.fillStyle = '#ffcf72'
  const markers = [...playbackScene(scenes[index]).markers ?? []].sort((a, b) => a.ms - b.ms)
  markers.forEach((m, i) => {
    const x = width * m.ms / duration
    const y = 23 + i % 2 * 24
    ctx.fillRect(x, y + 5, 1, 326 - y)
    const text = m.name + ' ' + m.ms + 'ms'
    ctx.fillText(text, Math.min(x, width - ctx.measureText(text).width), y)
  })
  return canvas.toDataURL()
}
