// Public API of the vendored speech module. No app settings, microphones,
// user accounts or commands. Use only with trusted, release-pinned assets.
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, closeSync, lstatSync, openSync, readSync } from 'node:fs'
import { mkdir, open, rename, unlink } from 'node:fs/promises'
import { homedir, availableParallelism } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'

export const VERSION = '0.1.1'
export const MODEL_FILE = 'ggml-small.bin'
export const WHISPER_VERSION = '1.9.5'
export type Download = { url: string; bytes: number; sha256: string }
const RELEASE = 'https://github.com/ggml-org/whisper.cpp/releases/download/b5454'
export const DOWNLOADS: { program: Record<string, Download>; model: Download } = {
  program: {
    'win32-x64': { url: `${RELEASE}/whisper-bin-x64.zip`, bytes: 8_928_640, sha256: '6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb' },
    'win32-arm64': { url: `${RELEASE}/whisper-bin-win-cpu-arm64.zip`, bytes: 4_371_193, sha256: '28c37e7b598c3d9bbfef94f3bd67f2ee6f12b7c86f3da5edcf5e4308d615ff6d' },
    'linux-x64': { url: `${RELEASE}/whisper-bin-ubuntu-x64.tar.gz`, bytes: 10_364_195, sha256: 'a72becf15d7917f990f6313867a52638b82b7f9ef237fb0c980dac56a135781c' },
    'linux-arm64': { url: `${RELEASE}/whisper-bin-ubuntu-arm64.tar.gz`, bytes: 4_608_377, sha256: '6b95ebfc60447df48e70ef00a73bdc3f41679ed2d01ef465827206a2ff325149' },
  },
  model: { url: `https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/${MODEL_FILE}`, bytes: 487_601_967, sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b' },
}

export type Environment = Record<string, string | undefined>

export function dataDir(env: Environment = process.env) {
  if (process.platform === 'win32') return env.LOCALAPPDATA?.trim() || join(homedir(), 'AppData', 'Local')
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support')
  return env.XDG_DATA_HOME?.trim() || join(homedir(), '.local', 'share')
}

export function toolsDir(env: Environment = process.env) {
  return env.CREW_TOOLS_DIR?.trim() || join(dataDir(env), 'crew-kit-tools')
}

// Only model data is shared across products. A custom tools directory stays
// isolated unless the owner explicitly selects a common model directory.
export function modelPaths(env: Environment = process.env) {
  const legacy = join(toolsDir(env), 'whisper', 'models', MODEL_FILE)
  const root = env.TUGBOAT_MODEL_DIR?.trim() || join(dataDir(env), 'Tugboat', 'Models')
  if (!isAbsolute(root)) throw Error('TUGBOAT_MODEL_DIR must be an absolute directory.')
  const isolated = !env.TUGBOAT_MODEL_DIR?.trim() &&
    resolve(toolsDir(env)) !== resolve(dataDir(env), 'crew-kit-tools')
  const shared = join(root, DOWNLOADS.model.sha256 + '.bin')
  return { shared, legacy, personal: isolated ? legacy : shared }
}

export function threads(maximum: number) {
  return Math.min(maximum, Math.max(1, availableParallelism() - 2))
}

type Request = { model: string; threads: number; language: string } &
  ({ input: 'stdin'; prompt: string } | { input: 'file'; wav: string; output: string })

// File mode keeps timestamps so the engine does not skip words crossing a
// 30-second boundary. Short PCM commands never need a temporary audio file.
export function whisperArgs(request: Request) {
  const args = ['-m', request.model]
  if (request.input === 'file') args.push('-f', request.wav)
  args.push('-l', request.language, '-t', String(request.threads))
  if (request.input === 'file') return [...args, '-oj', '-of', request.output, '-np']
  return [...args, '--prompt', request.prompt, '-np', '-nt', '-of', 'stdout', '-']
}

const verified = new Map<string, string>()
// The first check in each process hashes every byte in bounded memory.
// Recheck on replacement or metadata change, including same-size repairs.
export function matches(path: string, asset: Download) {
  try {
    const info = lstatSync(path, { bigint: true })
    if (!info.isFile() || info.size !== BigInt(asset.bytes)) return false
    const key = [asset.sha256, info.dev, info.ino, info.ctimeNs, info.mtimeNs].join(':')
    if (verified.get(path) === key) return true
    const file = openSync(path, 'r')
    try {
      const hash = createHash('sha256')
      const bytes = Buffer.allocUnsafe(1024 * 1024)
      for (;;) {
        const n = readSync(file, bytes)
        if (!n) break
        hash.update(bytes.subarray(0, n))
      }
      if (hash.digest('hex') !== asset.sha256) return false
      verified.set(path, key)
      return true
    } finally { closeSync(file) }
  } catch { return false }
}

type Install = {
  source?: string
  offline?: boolean
  signal?: AbortSignal
  progress?: (bytes: number, total: number) => void
}

const chunkSize = 8 * 1024 * 1024
async function request(url: string, signal: AbortSignal, range?: string) {
  for (let redirects = 0; redirects <= 5; redirects++) {
    const u = new URL(url)
    const localTest = u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === '[::1]')
    if (u.protocol !== 'https:' && !localTest || u.username || u.password)
      throw Error('Use an HTTPS release address.')
    const res = await fetch(u, { redirect: 'manual', signal, headers: range ? {range} : undefined })
    if (res.body && (res.status === 200 || res.status === 206)) return res
    await res.body?.cancel()
    const location = res.headers.get('location')
    if (![301, 302, 303, 307, 308].includes(res.status) || !location)
      throw Error('answered ' + res.status + '.')
    const next = new URL(location, u)
    if (next.protocol !== u.protocol) throw Error('Unexpected download protocol.')
    url = next.href
  }
  throw Error('Too many redirects.')
}

// Large files can sit behind proxies that buffer an entire response.
// Bound each request, resume a transient failure from the last written byte
// within this transfer, and hash the assembled bytes before publication.
async function* download(asset: Download, signal: AbortSignal) {
  let offset = 0, retries = 0
  const large = asset.bytes > chunkSize
  do {
    const end = Math.min(asset.bytes, offset + chunkSize) - 1
    const range = large ? 'bytes=' + offset + '-' + end : undefined
    try {
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(90_000)])
      const response = await request(asset.url, timeout, range)
      const partial = response.status === 206
      const expected = 'bytes ' + offset + '-' + end + '/' + asset.bytes
      if (partial ? !large || response.headers.get('content-range') !== expected : offset !== 0) {
        await response.body?.cancel()
        throw Error('answered with the wrong byte range.')
      }
      for await (const part of response.body!) {
        offset += part.byteLength
        if (partial && offset > end + 1) throw Error('answered with an oversized byte range.')
        yield part
      }
      if (!partial) return
      if (offset !== end + 1) throw Error('answered with a truncated byte range.')
      retries = 0
    } catch (error) {
      if (signal.aborted || !large || retries >= 2 || offset >= asset.bytes ||
          !(error instanceof TypeError || (error instanceof Error &&
            (error.name === 'TimeoutError' || /^answered (408|429|5\d\d)\./.test(error.message))))) throw error
      await delay(500 * 2 ** retries++, undefined, { signal })
    }
  } while (offset < asset.bytes)
}

// Never replace a working file with an incomplete or unverified download.
// This primitive also serves product-private engine archives.
export async function ensureAsset(asset: Download, path: string, options: Install = {}) {
  if (!Number.isSafeInteger(asset.bytes) || asset.bytes <= 0 || !/^[0-9a-f]{64}$/.test(asset.sha256))
    throw Error('Missing release checksum or size.')
  options.signal?.throwIfAborted()
  if (matches(path, asset)) return 'ready' as const
  const source = options.source && matches(options.source, asset) ? options.source : undefined
  if (!source && options.offline) throw Error('Offline. Provide the verified file or reconnect to download it.')
  const signal = AbortSignal.any([AbortSignal.timeout(15 * 60_000), ...(options.signal ? [options.signal] : [])])
  await mkdir(dirname(path), { recursive: true })
  const tmp = path + '.' + randomUUID() + '.part'
  const file = await open(tmp, 'wx', 0o600)
  let committed = false
  try {
    const stream = source ? createReadStream(source, { signal }) : download(asset, signal)
    const hash = createHash('sha256')
    let size = 0
    for await (const chunk of stream) {
      signal.throwIfAborted()
      size += chunk.byteLength
      if (size > asset.bytes) throw Error('was not the expected file (too large). Nothing was installed.')
      hash.update(chunk)
      await file.writeFile(chunk)
      options.progress?.(size, asset.bytes)
    }
    if (size !== asset.bytes || hash.digest('hex') !== asset.sha256)
      throw Error('was not the expected file (size or SHA-256 mismatch). Nothing was installed.')
    await file.sync()
    await file.close()
    signal.throwIfAborted()
    await rename(tmp, path)
    committed = true
    verified.delete(path)
    return source ? 'imported' as const : 'downloaded' as const
  } finally {
    await file.close()
    if (!committed) await unlink(tmp).catch(() => {})
  }
}

// A short-lived exclusive lease serializes model installs by either app.
// A crash releases the OS lock. The small empty lease file can be reused.
export async function ensureModel(path: string, options: Install = {}, asset = DOWNLOADS.model) {
  if (!isAbsolute(path)) throw Error('The model needs an absolute path.')
  if (matches(path, asset)) return 'ready' as const
  await mkdir(dirname(path), { recursive: true })
  const db = new DatabaseSync(path + '.lock')
  const until = Date.now() + 15 * 60_000
  try {
    for (;;) {
      options.signal?.throwIfAborted()
      try { db.exec('BEGIN EXCLUSIVE'); break } catch (error) {
        if ((error as { errcode?: number }).errcode !== 5 || Date.now() >= until) throw error
        await delay(150, undefined, { signal: options.signal })
      }
    }
    return await ensureAsset(asset, path, options)
  } finally { db.close() }
}
