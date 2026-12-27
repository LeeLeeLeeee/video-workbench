import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { z } from 'zod'
import { listBundles } from '../core/assets'
import { renderVideo } from '../core/render'
import type { Edit, FilmApi, View } from '../preload/api'
import { quiet, quietOptions } from './quietWindow'
import { Session } from './session'

app.setName('영상 작업실')
if (process.env.FILM_USER_DATA) app.setPath('userData', process.env.FILM_USER_DATA)
if (quiet && process.platform === 'darwin') app.setActivationPolicy('accessory')

let win: BrowserWindow | null = null
let session: Session | null = null
let exporting: AbortController | null = null

const film = { program: process.execPath, script: join(__dirname, 'film.js') }
/** aixel이 확정한 에셋을 내보내는 곳. 읽기만 한다. */
const library = process.env.AIXEL_LIBRARY ?? join(homedir(), 'agent-lab', 'aixel-library')
const lastFile = (): string => join(app.getPath('userData'), 'last-project')

function createWindow(): void {
  win = new BrowserWindow({
    width: 1280, height: 800, useContentSize: true, resizable: false, title: '영상 작업실', backgroundColor: '#0b0b0c',
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, sandbox: true },
    ...quietOptions
  })
  if (quiet) {
    win.setIgnoreMouseEvents(true)
    win.showInactive()
  }
  win.on('closed', () => { win = null })
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

const tell = (): void => { if (session) win?.webContents.send('view', session.view()) }

async function openProject(root: string): Promise<View> {
  if (session?.running) throw new Error('AI 작업을 멈춘 뒤 다른 프로젝트를 열어 주세요.')
  session = await Session.open(root, film, tell)
  writeFileSync(lastFile(), root)
  return session.view()
}

function need(): Session {
  if (!session) throw new Error('프로젝트를 먼저 열어 주세요.')
  return session
}

const handlers: { [K in Exclude<keyof FilmApi, 'onView' | 'onExport'>]: FilmApi[K] } = {
  async current() {
    if (session) return session.view()
    const root = process.env.FILM_PROJECT ?? (existsSync(lastFile()) ? readFileSync(lastFile(), 'utf8') : '')
    return root && existsSync(join(root, 'video.json')) ? openProject(root) : null
  },
  async open() {
    const picked = await dialog.showOpenDialog(win!, { title: '프로젝트 열기', properties: ['openDirectory'] })
    return picked.filePaths[0] ? openProject(picked.filePaths[0]) : null
  },
  assets: async () => need().assets,
  samples: async () => need().samples,
  async pickSound() {
    const session = need()
    const file = process.env.FILM_SOUND ?? (await dialog.showOpenDialog(win!, { title: '소리 추가', properties: ['openFile'], filters: [{ name: 'WAV', extensions: ['wav'] }] })).filePaths[0]
    return file ? session.pickSound(basename(file).replace(/\.wav$/i, ''), readFileSync(file)) : null
  },
  edit: (edit: Edit) => need().edit(edit),
  undo: () => need().undo(),
  bundles: () => listBundles(library),
  replaceAsset: (name, id, revision) => need().replaceAsset(name, join(library, 'exports', z.uuid().parse(id)), revision),
  async addAsset(id) {
    const bundle = (await listBundles(library)).find((b) => b.id === id)
    if (!bundle) throw new Error('aixel 라이브러리에 없는 에셋입니다.')
    return need().addAsset(join(library, 'exports', bundle.id))
  },
  addComment: (comment) => need().addComment(comment),
  removeComment: (id) => need().removeComment(id),
  send: (scene, tool) => need().send(scene, tool),
  stop: () => need().stop(),
  approve: (scene) => need().approve(scene),
  reject: (scene, again) => need().reject(scene, again),
  async exportVideo() {
    if (exporting) throw new Error('이미 내보내는 중입니다.')
    const project = need().snapshot()
    const output = process.env.FILM_EXPORT ?? (await dialog.showSaveDialog(win!, { title: '내보내기', defaultPath: `${project.video.title}.mp4` })).filePath
    if (!output) return null
    exporting = new AbortController()
    const { signal } = exporting
    try {
      await renderVideo(project, output, (fraction) => win?.webContents.send('export', fraction), signal)
      return output
    } catch (error) {
      if (signal.aborted) return null
      throw error
    } finally {
      exporting = null
    }
  },
  async cancelExport() { exporting?.abort() }
}

void app.whenReady().then(() => {
  for (const [name, handler] of Object.entries(handlers)) ipcMain.handle(name, (_event, ...args) => (handler as (...a: unknown[]) => unknown)(...args))
  createWindow()
  app.on('activate', () => { if (!win) createWindow() })
})

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })

/** 끌 때 AI와 렌더링을 먼저 끝낸다. 코멘트가 대기로 돌아간 뒤에 앱이 닫힌다. */
let stopped = false
app.on('before-quit', (event) => {
  exporting?.abort()
  if (stopped || !session?.running) return
  event.preventDefault()
  void session.stop().finally(() => { stopped = true; app.quit() })
})
