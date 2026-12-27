import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, unlinkSync } from 'node:fs'
import { link, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { commentsSchema, sceneSchema, soundsSchema, videoSchema } from '../shared/schema'
import type { Project } from '../shared/types'
import { decodeWav } from './sound'
import { loadAssets } from './assets'

const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

export async function readJson(path: string): Promise<{data: unknown; hash: string}> {
  const bytes = await readFile(path)
  return { data: JSON.parse(bytes.toString('utf8')), hash: hash(bytes) }
}

function ownerExited(owner: string) {
  const pid = Number(owner)
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH'
  }
}

async function acquireLock(lock: string, tmp: string) {
  // Publish the PID atomically so a crash cannot leave an empty lock.
  await writeFile(tmp, String(process.pid), { flag: 'wx' })
  try {
    await link(tmp, lock)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    // Keep the stale check and removal in one turn across concurrent saves in this app.
    if (!ownerExited(readFileSync(lock, 'utf8'))) throw error
    unlinkSync(lock)
    await link(tmp, lock)
  } finally {
    await rm(tmp, { force: true })
  }
}

export async function saveJson(path: string, data: unknown, expectedHash: string | null): Promise<string> {
  const bytes = Buffer.from(JSON.stringify(data, null, 2) + '\n')
  const tmp = path + '.' + randomUUID() + '.tmp'
  const lock = path + '.lock'
  await acquireLock(lock, tmp)
  try {
    await writeFile(tmp, bytes, { flag: 'wx' })
    const current = await readFile(path).then(hash, (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null
      throw err
    })
    if (current !== expectedHash) throw new Error('다른 곳에서 파일을 바꿨습니다. 다시 열어 주세요. ' + path)
    await rename(tmp, path)
    return hash(bytes)
  } finally {
    await Promise.all([tmp, lock].map(file => rm(file, { force: true })))
  }
}

export async function loadProject(root: string): Promise<Project & { hashes: Record<string, string> }> {
  const hashes: Record<string, string> = {}
  async function read(file: string) {
    const result = await readJson(join(root, file))
    hashes[file] = result.hash
    return result.data
  }
  const video = videoSchema.parse(await read('video.json'))
  const scenes = await Promise.all(video.scenes.map(async ({ file, id }) => {
    const scene = sceneSchema.parse(await read('scenes/' + file))
    if (scene.id !== id) throw new Error(file + '의 씬 ID가 다릅니다.')
    return scene
  }))
  const comments = commentsSchema.parse(await read('comments.json'))
  const sounds = soundsSchema.parse(await read('sounds/sounds.json').catch(err => {
    if (err.code === 'ENOENT') return {}
    throw err
  }))
  const samples: Record<string, Float32Array> = Object.create(null)
  await Promise.all(Object.entries(sounds).map(async ([name, info]) => {
    const bytes = await readFile(join(root, 'sounds', info.file)).catch(err => {
      if (err.code !== 'ENOENT') throw err
    })
    if (bytes) samples[name] = decodeWav(bytes)
  }))
  return { video, scenes, comments, hashes, sounds, samples, assets: await loadAssets(root) }
}
