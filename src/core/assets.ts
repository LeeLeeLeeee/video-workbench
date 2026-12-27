import { readFilmRoom } from './filmRoom'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { replacementProblems } from '../shared/replacement'
import type { Asset, Assets, BundleInfo, Motion, Point, Scene } from '../shared/types'

const manifest = z.object({
  version: z.int().min(1).max(4), name: z.string().min(1), assetId: z.uuid(),
  kind: z.enum(['character', 'prop', 'item', 'effect', 'background']),
  exportVersion: z.int().nonnegative().default(0),
  files: z.record(z.string().regex(/^[^./\\][^/\\]*$/), z.hash('sha256'))
})
const layer = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/), name: z.string().min(1),
  file: z.string(), sha256: z.hash('sha256'), speed: z.number().min(0).max(2.5),
  repeat: z.literal('x').optional(), front: z.literal(true).optional()
})
const positive = z.int().positive()
const point = z.tuple([z.int(), z.int()])
export function fitsPortrait({ face: [x, y, w, h], bottom }: NonNullable<Asset['portrait']>, motions: Asset['motions']) {
  return y + h <= bottom + 1 && Object.values(motions).every(m => x + w <= m.width && bottom < m.height)
}

const portrait = z.object({
  face: z.tuple([z.int().nonnegative(), z.int().nonnegative(), positive, positive]),
  bottom: z.int().nonnegative(), facing: z.enum(['left', 'right', 'front'])
})
const sheet = z.object({
  strides: z.array(z.number().min(1)).optional().catch(undefined),
  hold: z.int().nonnegative().optional().catch(undefined),
  frameCount: positive, frameWidth: positive, frameHeight: positive,
  durations: z.array(positive).optional(), loop: z.boolean().optional(),
  directionGroundY: z.int().optional(), partRig: z.object({ groundY: z.int().optional() }).optional(),
  anchor: z.object({ x: z.int(), y: z.int() }).optional()
})

async function readBundle(dir: string) {
  if (existsSync(join(dir, 'room.json'))) return readFilmRoom(dir)
  const raw = await readFile(join(dir, 'export.json'))
  const meta = manifest.parse(JSON.parse(raw.toString()))
  const files = new Map<string, Buffer>()
  async function checked(name: string, expected: string) {
    const file = join(dir, name)
    if (!(await lstat(file)).isFile()) throw new Error(name + ' 파일을 확인하세요.')
    const data = await readFile(file)
    if (createHash('sha256').update(data).digest('hex') !== expected) throw new Error(name + ' 해시가 다릅니다.')
    files.set(name, data)
  }
  for (const [name, expected] of Object.entries(meta.files)) await checked(name, expected)
  function read(name: string) {
    const bytes = files.get(name)
    if (!bytes) throw new Error(name + ' 파일이 없습니다.')
    return bytes
  }
  function json(name: string): unknown { return JSON.parse(read(name).toString()) }
  const motions: Record<string, Motion> = Object.create(null)
  const missingLoop: string[] = []
  function add(name: string, file: string, m?: z.infer<typeof sheet>, foot?: Point) {
    const bytes = read(file)
    const width = m?.frameWidth ?? bytes.readUInt32BE(16)
    const height = m?.frameHeight ?? bytes.readUInt32BE(20)
    const count = m?.frameCount ?? 1
    if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
      width * count !== bytes.readUInt32BE(16) || height !== bytes.readUInt32BE(20) ||
      !width || !height || (m?.durations && m.durations.length !== count)) throw new Error(file + '의 크기나 컷 수가 다릅니다.')
    if (m && count > 1 && m.loop === undefined) missingLoop.push(name)
    const durations = m?.durations ?? Array<number>(count).fill(100)
    motions[name] = {
      ...(m?.hold !== undefined && m.hold < count && { hold: m.hold }),
      ...(m?.strides?.length === count && { strides: m.strides }),
      width, height, durations, loop: m?.loop ?? count > 1, src: 'data:image/png;base64,' + bytes.toString('base64'),
      foot: foot ?? (m?.anchor ? [m.anchor.x, m.anchor.y] : [Math.floor(width / 2), m?.directionGroundY ?? m?.partRig?.groundY ?? height])
    }
  }
  let layers: Asset['layers']
  let face: Asset['portrait']
  if (meta.kind === 'character') {
    const spec = z.object({ portrait: portrait.optional().catch(undefined), motions: z.record(z.string(), sheet) }).parse(json('asset.json'))
    for (const [name, m] of Object.entries(spec.motions)) add(name, name + '.png', m)
    if (spec.portrait && fitsPortrait(spec.portrait, motions)) face = spec.portrait
  } else if (meta.kind === 'effect') {
    const effect = z.object({ sheet: sheet.extend({ file: z.string() }) }).parse(json('effect.json'))
    add('기준그림', effect.sheet.file, effect.sheet)
  } else if (meta.kind === 'background') {
    add('기준그림', 'background.png')
    const spec = z.object({ layers: z.array(layer).min(2).max(5).optional() }).parse(json('asset.json'))
    const base = motions.기준그림
    for (const [index, entry] of (spec.layers ?? []).entries()) {
      const { id, file, sha256, speed, front } = entry
      if (file !== 'layer-' + id + '.png' || Object.hasOwn(motions, id) ||
        (front ? speed < 1 || index !== spec.layers!.length - 1 : speed > 1 || index >= 4)) throw new Error('배경 겹의 이름, 순서와 빠르기를 확인하세요.')
      await checked(file, sha256)
      add(id, file)
      if (motions[id].width !== base.width || motions[id].height !== base.height) throw new Error(file + '의 크기가 다릅니다.')
    }
    layers = spec.layers
  } else if (meta.kind === 'prop') {
    const prop = z.object({ anchor: point.optional() }).parse(json('prop.json'))
    add('기준그림', 'prop.png', undefined, prop.anchor)
  } else {
    add('기준그림', 'item.png')
  }
  if (!motions.기준그림) throw new Error('기준 그림이 없습니다.')
  files.set('export.json', raw)
  const revision = createHash('sha256').update(raw).digest('hex')
  const asset: Asset = { ...(layers && { layers }), ...(face && { portrait: face }), id: meta.assetId, name: meta.name, kind: meta.kind, revision, motions }
  const info: BundleInfo = { id: asset.id, name: asset.name, kind: asset.kind, revision, missingLoop,
    preview: motions.기준그림.src, animations: Object.keys(motions) }
  return { asset, info, files, version: meta.exportVersion }
}

async function folders(dir: string) {
  if (!existsSync(dir)) return []
  const entries = await readdir(dir, { withFileTypes: true })
  return entries.filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => join(dir, e.name))
}

async function catalog(libraryRoot: string) {
  const result = new Map<string, { info: BundleInfo; dir: string; version: number }>()
  const dirs = await folders(join(libraryRoot, 'exports'))
  for (const game of await folders(join(libraryRoot, 'exports-by-game'))) dirs.push(...await folders(game))
  for (const dir of dirs) {
    try {
      if (existsSync(join(dir, 'room.json'))) continue
      const { info, version } = await readBundle(dir)
      if ((result.get(info.id)?.version ?? -1) < version) result.set(info.id, { info, dir, version })
    } catch {
      // Omit unsupported formats (e.g. maps and layered effects) and incomplete exports.
    }
  }
  return result
}

export async function listBundles(libraryRoot: string): Promise<BundleInfo[]> {
  return Array.from((await catalog(libraryRoot)).values(), entry => entry.info)
}

export async function bundleDirectory(libraryRoot: string, id: string) {
  const entry = (await catalog(libraryRoot)).get(id)
  if (!entry) throw new Error('aixel 라이브러리에 없는 에셋입니다.')
  return entry.dir
}

export async function loadAssets(root: string): Promise<Assets> {
  const assets: Assets = Object.create(null)
  for (const dir of await folders(join(root, 'assets'))) {
    const { asset } = await readBundle(dir)
    if (assets[asset.name]) throw new Error('에셋 이름이 겹칩니다. ' + asset.name)
    assets[asset.name] = asset
  }
  return assets
}

async function stage(dir: string, files: Map<string, Buffer>) {
  const temp = await mkdtemp(join(dir, '.import-'))
  try {
    for (const [name, bytes] of files) await writeFile(join(temp, name), bytes)
    return temp
  } catch (error) {
    await rm(temp, { recursive: true, force: true })
    throw error
  }
}

export async function importBundle(root: string, bundleDir: string, revision?: string): Promise<Asset> {
  const { asset, files } = await readBundle(bundleDir)
  if (revision && asset.revision !== revision) throw new Error('방이 바뀌었습니다. 다시 골라 주세요.')
  const dir = join(root, 'assets')
  await mkdir(dir, { recursive: true })
  if ((await loadAssets(root))[asset.name]) throw new Error('이미 있는 에셋입니다. ' + asset.name)
  const temp = await stage(dir, files)
  try {
    await rename(temp, join(dir, asset.id))
    return asset
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

// 교체와 되돌리기 모두 원래 폴더를 보관한 뒤, 설치한 묶음을 다시 읽어 확인한다.
async function swap(root: string, current: Asset, next: Asset, source: string, backup: string) {
  const from = join(root, 'assets', current.id)
  const to = join(root, 'assets', next.id)
  if (from !== to && existsSync(to)) throw new Error('다른 에셋이 이미 이 번호를 씁니다.')
  if ((await readBundle(from)).asset.revision !== current.revision) throw new Error('프로젝트 에셋이 바뀌었습니다. 다시 열어 주세요.')
  await rename(from, backup)
  let installed = false
  try {
    await rename(source, to)
    installed = true
    const assets = await loadAssets(root)
    if (assets[next.name]?.revision !== next.revision) throw new Error('교체한 묶음을 확인할 수 없습니다.')
    return assets
  } catch (error) {
    if (installed) await rename(to, source)
    await rename(backup, from)
    throw error
  }
}

export async function replaceBundle(root: string, current: Asset, scenes: Scene[], bundleDir: string, revision: string) {
  const { asset, info, files } = await readBundle(bundleDir)
  if (info.revision !== revision) throw new Error('미리 본 묶음이 바뀌었습니다. 다시 골라 주세요.')
  const problems = replacementProblems(current, info, scenes)
  if (problems.length) throw new Error(problems.join('\n'))
  const dir = join(root, 'assets')
  const temp = await stage(dir, files)
  const backup = join(dir, '.previous-' + randomUUID())
  try {
    const assets = await swap(root, current, asset, temp, backup)
    return { assets, async restore() {
      const restored = await swap(root, asset, current, backup, temp)
      await rm(temp, { recursive: true, force: true })
      return restored
    } }
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
