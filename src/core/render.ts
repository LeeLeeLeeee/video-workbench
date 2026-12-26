import { BrowserWindow } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Issue, Project } from '../shared/types'

type Result = string | Issue[] | undefined
type Job = { command: 'still' | 'sheet' | 'check'; at?: number } |
  { command: 'render'; signal: AbortSignal; frame: (bytes: ArrayBuffer) => Promise<void> }

// Each job has its own hidden canvas and IPC scope. No handlers are registered on the editor.
export async function paint(project: Project, job: Job): Promise<Result> {
  const win = new BrowserWindow({ show: false, focusable: false, webPreferences: {
    preload: join(__dirname, '../preload/film.js'), partition: 'film', sandbox: true, backgroundThrottling: false
  } })
  const page = win.webContents
  const close = () => win.destroy()
  try {
    let loadError: Error | undefined
    page.once('preload-error', (_event, _path, error) => { loadError = error })
    await win.loadURL('data:text/html,<!doctype html>')
    if (loadError) throw loadError
    if (job.command === 'render') {
      job.signal.throwIfAborted()
      job.signal.addEventListener('abort', close, { once: true })
      page.ipc.handle('frame', (_event, data: ArrayBuffer) => job.frame(data))
    }
    return await new Promise<Result>((resolve, reject) => {
      win.once('closed', () => reject(new Error('렌더링이 중단됐습니다.')))
      page.once('render-process-gone', close)
      page.ipc.once('done', (_event, result: Result) => resolve(result))
      page.ipc.once('failed', (_event, error: string) => reject(new Error(error)))
      page.send('run', project, job.command, 'at' in job ? job.at : 0)
    })
  } finally {
    if (job.command === 'render') job.signal.removeEventListener('abort', close)
    if (!win.isDestroyed()) close()
  }
}

const tool = (name: string) => existsSync('/opt/homebrew/bin/' + name) ? '/opt/homebrew/bin/' + name : name

export async function renderVideo(project: Project, output: string, onProgress: (fraction: number) => void,
  signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  const tmp = output + '.' + randomUUID() + '.mp4'
  const total = project.scenes.reduce((n, s) => n + Math.round(s.ms * 60 / 1000), 0)
  const ff = spawn(tool('ffmpeg'), [
    '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '1920x1080', '-r', '60', '-i', 'pipe:0',
    '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', tmp
  ], { stdio: ['pipe', 'ignore', 'pipe'] })
  let error = '', count = 0
  ff.stderr.on('data', buf => { error += buf })
  ff.stdin.on('error', err => { error += err.message })
  ff.on('error', err => { error += err.message })
  const exit = new Promise<number | null>(resolve => ff.once('close', resolve))
  const stop = () => { ff.kill('SIGKILL') }
  signal.addEventListener('abort', stop, { once: true })
  try {
    await paint(project, {
      command: 'render', signal,
      async frame(bytes) {
        signal.throwIfAborted()
        await new Promise<void>((resolve, reject) => {
          ff.stdin.write(Buffer.from(bytes), err => err ? reject(err) : resolve())
        })
        if (++count % 6 === 0) onProgress(count / total)
      }
    })
    ff.stdin.end()
    if (await exit !== 0) throw new Error('FFmpeg 출력 실패 ' + error)
    const { stdout } = await promisify(execFile)(tool('ffprobe'),
      ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames,duration', '-of', 'json', tmp], { signal })
    const [stream] = JSON.parse(stdout).streams
    if (Number(stream.nb_read_frames) !== total || Math.abs(Number(stream.duration) - total / 60) > 0.001) {
      throw new Error('출력 프레임 수나 길이가 다릅니다.')
    }
    signal.throwIfAborted()
    await rename(tmp, output)
    onProgress(1)
  } finally {
    signal.removeEventListener('abort', stop)
    if (ff.exitCode === null) stop()
    await exit
    await rm(tmp, { force: true })
  }
}
