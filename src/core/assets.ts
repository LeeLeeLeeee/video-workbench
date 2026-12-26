import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import type { Asset, Assets, BundleInfo, Motion, Point } from '../shared/types'

const manifest = z.object({
  version: z.int().min(1).max(4), name: z.string().min(1), assetId: z.uuid(),
  kind: z.enum(['character', 'prop', 'item', 'effect']),
  files: z.record(z.string().regex(/^[^./\\][^/\\]*$/), z.hash('sha256'))
})
const positive = z.int().positive()
const point = z.tuple([z.int(), z.int()])
const sheet = z.object({
  frameCount: positive, frameWidth: positive, frameHeight: positive,
  durations: z.array(positive).optional(), loop: z.boolean().optional(),
  directionGroundY: z.int().optional(), partRig: z.object({ groundY: z.int() }).optional(),
  anchor: z.object({ x: z.int(), y: z.int() }).optional()
})

async function readBundle(dir: string) {
  const raw = await readFile(join(dir, 'export.json'))
  const meta = manifest.parse(JSON.parse(raw.toString()))
  const files = new Map<string, Buffer>()
  for (const [name, expected] of Object.entries(meta.files)) {
    const file = join(dir, name)
    if (!(await lstat(file)).isFile()) throw new Error(name + ' 파일을 확인하세요.')
    const data = await readFile(file)
    if (createHash('sha256').update(data).digest('hex') !== expected) throw new Error(name + ' 해시가 다릅니다.')
    files.set(name, data)
  }
  function read(name: string) {
    const bytes = files.get(name)
    if (!bytes) throw new Error(name + ' 파일이 없습니다.')
    return bytes
  }
  function json(name: string): unknown { return JSON.parse(read(name).toString()) }
  const motions: Record<string, Motion> = Object.create(null)
  function add(name: string, file: string, m?: z.infer<typeof sheet>, foot?: Point) {
    const bytes = read(file)
    const width = m?.frameWidth ?? bytes.readUInt32BE(16)
    const height = m?.frameHeight ?? bytes.readUInt32BE(20)
    const count = m?.frameCount ?? 1
    if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
      width * count !== bytes.readUInt32BE(16) || height !== bytes.readUInt32BE(20) ||
      !width || !height || (m?.durations && m.durations.length !== count)) throw new Error(file + '의 크기나 컷 수가 다릅니다.')
    const durations = m?.durations ?? Array<number>(count).fill(100)
    motions[name] = {
      width, height, durations, loop: m?.loop ?? true, src: 'data:image/png;base64,' + bytes.toString('base64'),
      foot: foot ?? (m?.anchor ? [m.anchor.x, m.anchor.y] : [Math.floor(width / 2), m?.directionGroundY ?? m?.partRig?.groundY ?? height])
    }
  }
  if (meta.kind === 'character') {
    const spec = z.object({ motions: z.record(z.string(), sheet) }).parse(json('asset.json'))
    for (const [name, m] of Object.entries(spec.motions)) add(name, name + '.png', m)
  } else if (meta.kind === 'effect') {
    const effect = z.object({ sheet: sheet.extend({ file: z.string() }) }).parse(json('effect.json'))
    add('기준그림', effect.sheet.file, effect.sheet)
  } else if (meta.kind === 'prop') {
    const prop = z.object({ anchor: point.optional() }).parse(json('prop.json'))
    add('기준그림', 'prop.png', undefined, prop.anchor)
  } else {
    add('기준그림', 'item.png')
  }
  if (!motions.기준그림) throw new Error('기준 그림이 없습니다.')
  files.set('export.json', raw)
  const asset: Asset = { name: meta.name, motions }
  return { id: meta.assetId, asset, files }
}

async function folders(dir: string) {
  const entries = await readdir(dir, { withFileTypes: true })
  return entries.filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => join(dir, e.name))
}

export async function listBundles(libraryRoot: string): Promise<BundleInfo[]> {
  const result: BundleInfo[] = []
  for (const dir of await folders(join(libraryRoot, 'exports'))) {
    try {
      const { id, asset } = await readBundle(dir)
      result.push({ id, name: asset.name, preview: asset.motions.기준그림.src, animations: Object.keys(asset.motions) })
    } catch {
      // Omit unsupported formats (e.g. maps and layered effects) and incomplete exports.
    }
  }
  return result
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

export async function importBundle(root: string, bundleDir: string): Promise<Asset> {
  const { id, asset, files } = await readBundle(bundleDir)
  const dir = join(root, 'assets')
  await mkdir(dir, { recursive: true })
  if ((await loadAssets(root))[asset.name]) throw new Error('이미 있는 에셋입니다. ' + asset.name)
  const temp = await mkdtemp(join(dir, '.import-'))
  try {
    for (const [name, bytes] of files) await writeFile(join(temp, name), bytes)
    await rename(temp, join(dir, id))
    return asset
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
