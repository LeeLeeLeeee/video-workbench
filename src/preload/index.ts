import { contextBridge, ipcRenderer } from 'electron'
import type { FilmApi } from './api'

const CALLS = ['current', 'open', 'start', 'examples', 'folder', 'create', 'cover', 'forget', 'assets', 'samples', 'pickSound', 'edit', 'undo', 'rooms', 'previewRoom', 'addRoom', 'bundles', 'addAsset', 'replaceAsset', 'addComment', 'removeComment', 'send', 'stop', 'approve',
  'reject', 'saveStill', 'exportVideo', 'cancelExport'] as const

/** ipcMain.handle의 오류 문구 앞에 붙는 말을 떼고 이유만 남긴다. */
const call = (name: string) => async (...args: unknown[]): Promise<unknown> => {
  try {
    return await ipcRenderer.invoke(name, ...args)
  } catch (error) {
    throw new Error(String(error instanceof Error ? error.message : error).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, ''))
  }
}

const listen = (channel: string) => <T>(listener: (value: T) => void): (() => void) => {
  const handler = (_event: unknown, value: T): void => listener(value)
  ipcRenderer.on(channel, handler)
  return () => { ipcRenderer.off(channel, handler) }
}

const api = {
  ...Object.fromEntries(CALLS.map((name) => [name, call(name)])),
  onView: listen('view'),
  onExport: listen('export')
}
contextBridge.exposeInMainWorld('film', api as unknown as FilmApi)
