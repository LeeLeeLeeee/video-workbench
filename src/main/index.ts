import { listRooms, readFilmRoom, roomDirectory } from '../core/filmRoom'
import { app, BrowserWindow, dialog, ipcMain, nativeImage } from 'electron'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { bundleDirectory, listBundles } from '../core/assets'
import { loadProject } from '../core/files'
import { createProject, destination, examples, History, sameFolder, saveStill, summary } from './projects'
import { paint, renderVideo } from '../core/render'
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
const roomRoot = process.env.FILM_ROOMS || join(homedir(), '.workbench', 'film-rooms')
const library = process.env.AIXEL_LIBRARY ?? join(homedir(), 'agent-lab', 'aixel-library')
const lastFile = (): string => join(app.getPath('userData'), 'last-project')

const lastRoot = () => existsSync(lastFile()) ? readFileSync(lastFile(), 'utf8') : ''
const history = new History(app.getPath('userData'))
const samples = join(__dirname, 'samples')
const defaultFolder = join(homedir(), 'Movies', '영상 작업실')
let parent = defaultFolder

async function exampleCards() {
  return Promise.all(examples.map(async id => {
    const project = await loadProject(join(samples, id))
    const still = await paint(project, { command: 'still', at: Math.round(project.scenes[0].ms * .7) })
    const image = typeof still === 'string' ? nativeImage.createFromDataURL(still).resize({ width: 256 }).toDataURL() : ''
    return { id, title: project.video.title, ...summary(project.scenes), image }
  }))
}
let cards: ReturnType<typeof exampleCards> | undefined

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

function canSwitch() {
  if (session?.running || exporting) throw new Error('AI 작업이나 내보내기가 끝나면 다른 영상을 열 수 있습니다.')
}

async function openProject(root: string, previous?: string): Promise<View> {
  canSwitch()
  if (session && sameFolder(session.root, root)) return session.view()
  const next = await Session.open(root, film, tell)
  const view = next.view()
  writeFileSync(lastFile(), root)
  history.opened(view, previous)
  session = next
  return view
}

function need(): Session {
  if (!session) throw new Error('프로젝트를 먼저 열어 주세요.')
  return session
}

const handlers: { [K in Exclude<keyof FilmApi, 'onView' | 'onExport'>]: FilmApi[K] } = {
  async current() {
    if (session) return session.view()
    const root = process.env.FILM_PROJECT ?? lastRoot()
    return root && existsSync(join(root, 'video.json')) ? openProject(root) : null
  },
  async start() {
    const last = lastRoot()
    const recent = history.list(last)
    parent = last && existsSync(dirname(last)) ? dirname(last) : defaultFolder
    return { folder: destination(parent), recent, home: homedir() }
  },
  examples: () => cards ??= exampleCards(),
  async folder() {
    const picked = await dialog.showOpenDialog(win!, { title: '저장할 폴더', properties: ['openDirectory', 'createDirectory'] })
    if (!picked.filePaths[0]) return null
    const folder = destination(picked.filePaths[0])
    parent = folder.parent
    return folder
  },
  async create(where, name, example) {
    canSwitch()
    if (where !== parent) throw new Error('저장할 폴더를 다시 골라 주세요.')
    if (parent === defaultFolder) mkdirSync(parent, { recursive: true })
    return openProject(createProject(samples, parent, name, example))
  },
  async cover(root, image) {
    if (session?.root === root) history.cover(session.view(), image)
  },
  async forget(root) {
    history.forget(root)
    if (lastRoot() === root) rmSync(lastFile(), { force: true })
  },
  async open(root, previous) {
    if (root) return openProject(root)
    const picked = await dialog.showOpenDialog(win!, { title: previous ? '영상 다시 찾기' : '프로젝트 열기', properties: ['openDirectory'] })
    return picked.filePaths[0] ? openProject(picked.filePaths[0], previous) : null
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
  rooms: () => listRooms(roomRoot),
  previewRoom: async id => (await readFilmRoom(await roomDirectory(roomRoot, id))).asset,
  addRoom: async (id, revision) => need().addAsset(await roomDirectory(roomRoot, id), revision),
  bundles: () => listBundles(library),
  replaceAsset: async (name, id, revision) => need().replaceAsset(name, await bundleDirectory(library, id), revision),
  async addAsset(id) {
    return need().addAsset(await bundleDirectory(library, id))
  },
  addComment: (comment) => need().addComment(comment),
  removeComment: (id) => need().removeComment(id),
  send: (scene, tool) => need().send(scene, tool),
  stop: () => need().stop(),
  approve: (scene) => need().approve(scene),
  reject: (scene, again) => need().reject(scene, again),
  async saveStill(id, ms) {
    const source = need()
    const project = source.snapshot()
    const index = project.scenes.findIndex(s => s.id === id)
    const scene = project.scenes[index]
    if (!scene || !Number.isFinite(ms) || ms < 0 || ms > scene.ms) throw new Error('씬과 시각을 다시 확인해 주세요.')
    project.scenes = [scene]
    project.video.scenes = [project.video.scenes[index]]
    const image = await paint(project, { command: 'still', at: Math.min(ms, scene.ms - 1) })
    if (typeof image !== 'string') throw new Error('장면을 그리지 못했습니다.')
    return saveStill(source.root, index + 1, ms, Buffer.from(image.split(',')[1], 'base64'))
  },
  async exportVideo() {
    if (exporting) throw new Error('이미 내보내는 중입니다.')
    const source = need()
    const project = source.snapshot()
    const output = process.env.FILM_EXPORT ?? (await dialog.showSaveDialog(win!, { title: '내보내기', defaultPath: `${project.video.title}.mp4` })).filePath
    if (!output) return null
    exporting = new AbortController()
    const { signal } = exporting
    try {
      await renderVideo(project, output, (fraction) => win?.webContents.send('export', fraction), signal)
      return { file: output, changed: await source.changedScenes(project) }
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
