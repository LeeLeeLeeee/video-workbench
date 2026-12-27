import { app } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { writeFile, rename, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { soundReport } from '../core/sound'
import { loadProject } from '../core/files'
import { paint, renderVideo } from '../core/render'

const profile = mkdtempSync(join(tmpdir(), 'film-'))
app.setPath('userData', profile)
if (process.platform === 'darwin') app.setActivationPolicy('prohibited')
app.on('window-all-closed', () => {})
app.once('quit', () => {
  // Chromium may still be closing cache files. Never open a native error dialog during CLI shutdown.
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 2 }) }
  catch (error) { console.warn('임시 프로필 정리 실패', error) }
})

async function main([command, ...args]: string[]) {
  const project = await loadProject(process.cwd())
  const usage = 'film still 02 --at 1.2 | film sheet | film check | film sound 04 | film render [--scene 02]'
  let at = 0, selected: number | undefined
  if (command === 'still' || command === 'sound' || (command === 'render' && args.length)) {
    const selector = command !== 'render' ? args.shift() : args.shift() === '--scene' && args.shift()
    if (!selector) throw new Error(usage)
    const index = /^\d+$/.test(selector) ? Number(selector) - 1 : project.scenes.findIndex(s => s.id === selector)
    const scene = project.scenes[index]
    if (!scene) throw new Error('없는 씬입니다. ' + selector)
    selected = index
    if (command === 'sound') at = index
    if (command === 'still') {
      project.scenes = [scene]
      project.video.scenes = [project.video.scenes[index]]
    }
    if (command === 'still' && args[0] === '--at') {
      args.shift()
      at = Number(args.shift()) * 1000
      if (!Number.isFinite(at) || at < 0 || at >= scene.ms) throw new Error('씬 안의 시각을 초로 지정하세요.')
    }
  }
  if (args.length) throw new Error(usage)
  if (command === 'render') {
    const controller = new AbortController()
    process.once('SIGTERM', () => controller.abort())
    process.once('SIGINT', () => controller.abort())
    await renderVideo(project, join(process.cwd(), 'render.mp4'), () => {}, controller.signal, selected)
    console.log('render.mp4')
    return 0
  }
  if (command !== 'sheet' && command !== 'still' && command !== 'check' && command !== 'sound') throw new Error(usage)
  const result = await paint(project, { command, at })
  if (Array.isArray(result)) {
    console.log(JSON.stringify(result, null, 2))
    return result.length ? 1 : 0
  }
  if (!result?.startsWith('data:image/png;base64,')) throw new Error('이미지 출력 실패')
  const file = command + '.png'
  const tmp = file + '.' + randomUUID()
  try {
    await writeFile(tmp, Buffer.from(result.split(',')[1], 'base64'), { flag: 'wx' })
    await rename(tmp, file)
  } finally {
    await rm(tmp, { force: true })
  }
  if (command === 'sound') console.log(JSON.stringify(soundReport(project, at), null, 2))
  console.log(file)
  return 0
}

app.whenReady().then(() => main(process.argv.slice(2))).then(code => app.exit(code), error => {
  console.error(error.message)
  app.exit(1)
})
