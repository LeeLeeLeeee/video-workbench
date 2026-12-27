import { createHash } from 'node:crypto'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { Asset, BundleInfo, FilmRoom, Motion } from '../shared/types'

const file = z.string().regex(/^[a-f0-9]{64}\.png$/)
const point = z.tuple([z.int(), z.int()])
const name = z.string().min(1)
const manifest = z.object({
  version: z.literal(1), id: z.uuid(), sent: z.int().nonnegative(), game: name, room: name, key: z.hash('sha256'),
  edition: z.int().nonnegative(), view: z.enum(['side', 'top-down', 'quarter']), size: point, first: point, notes: z.array(name),
  layers: z.array(z.object({
    file, at: point, speed: z.number().min(0).max(2.5), plane: z.union([z.enum(['back', 'front']), z.number()]),
    repeat: z.literal('x').optional(), durations: z.array(z.int().positive()).nonempty().optional()
  })).nonempty(),
  files: z.record(z.union([file, z.literal('preview.png')]), z.hash('sha256'))
})
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

async function read(dir: string, name: string) {
  const path = join(dir, name)
  if (!(await lstat(path).catch(() => undefined))?.isFile()) throw new Error(name + ' 파일을 확인하세요.')
  return readFile(path)
}

async function metadata(dir: string) {
  const raw = await read(dir, 'room.json')
  let value
  try { value = JSON.parse(raw.toString()) } catch { /* 아래에서 알린다. */ }
  if (typeof value?.version !== 'number') throw new Error('방 묶음의 room.json이 깨졌습니다. 게임 앱에서 방을 다시 보내 주세요.')
  if (value.version !== 1) throw new Error('방 묶음 ' + value.version + '판은 열 수 없습니다. 이 앱은 1판을 지원합니다.')
  const result = manifest.safeParse(value)
  if (!result.success) throw new Error('방 묶음의 겹과 파일 목록을 확인하세요.')
  const { files, version, ...room } = result.data
  if (room.first.some((v, i) => {
    const limit = room.size[i] - (i ? 180 : 320)
    return limit < 0 ? v !== Math.round(limit / 2) : v < 0 || v > limit
  })) throw new Error('방의 첫 화면이 범위를 벗어났습니다.')
  return { raw, room, files, version }
}

export async function listRooms(root: string) {
  const rooms = new Map<string, FilmRoom>()
  const errors: string[] = []
  const entries = await readdir(root, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return []
    throw e
  })
  for (const entry of entries) {
    if (!entry.isDirectory() || !z.uuid().safeParse(entry.name).success) continue
    try {
      const { room } = await metadata(join(root, entry.name))
      if (room.id !== entry.name) throw new Error('방 묶음 번호가 다릅니다.')
      if ((rooms.get(room.key)?.sent ?? -1) < room.sent) rooms.set(room.key, room)
    } catch (e) { errors.push(e instanceof Error ? e.message : String(e)) }
  }
  return { rooms: [...rooms.values()].sort((a, b) => b.sent - a.sent), errors }
}

export async function roomDirectory(root: string, id: string) {
  const dir = join(root, z.uuid().parse(id))
  if (!(await lstat(dir)).isDirectory() || (await metadata(dir)).room.id !== id) throw new Error('보낸 방을 다시 확인하세요.')
  return dir
}

export async function readFilmRoom(dir: string) {
  const { raw, room, files: hashes } = await metadata(dir)
  const files = new Map([['room.json', raw]])
  const motions: Record<string, Motion> = Object.create(null)
  for (const { file, durations = [100] } of [{ file: 'preview.png', durations: [100] }, ...room.layers]) {
    const key = file === 'preview.png' ? '기준그림' : file
    if (motions[key]) {
      if (motions[key].durations.join() !== durations.join()) throw new Error('같은 그림의 컷 시간이 다릅니다.')
      continue
    }
    const bytes = await read(dir, file)
    if (hash(bytes) !== hashes[file]) throw new Error('보낸 뒤 그림이 바뀌었습니다. 방을 다시 보내 주세요.')
    if (bytes.length < 24 || !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Error('방의 PNG 그림을 확인하세요.')
    const width = bytes.readUInt32BE(16) / durations.length, height = bytes.readUInt32BE(20)
    if (!Number.isInteger(width) || !width || !height || (file === 'preview.png' && (room.size[0] !== width || room.size[1] !== height))) {
      throw new Error('방 그림의 크기나 컷 수가 다릅니다.')
    }
    files.set(file, bytes)
    motions[key] = { width, height, durations, loop: durations.length > 1, src: 'data:image/png;base64,' + bytes.toString('base64'), foot: [0, 0] }
  }
  const asset: Asset = { id: room.id, room, kind: 'background', revision: hash(raw), name: room.room + ' · ' + room.id, motions }
  const info: BundleInfo = { id: asset.id, kind: asset.kind, revision: asset.revision, name: asset.name,
    animations: ['기준그림'], preview: motions.기준그림.src, missingLoop: [] }
  return { asset, info, files, version: room.edition }
}
