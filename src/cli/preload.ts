import { ipcRenderer } from 'electron'
import { checkScene, drawFrame, prepareAssets } from '../core/draw'
import type { Project } from '../shared/types'

async function run(project: Project, command: string, at: number) {
  const assets = await prepareAssets(project.assets)
  const { scenes, video } = project
  if (command === 'check') return scenes.flatMap(scene => checkScene(scene, assets))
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
