// Which files a folder has, and what is in them. Reads only: nothing is written, and nothing of the repo runs.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync, realpathSync, type BigIntStats } from 'node:fs'
import { join, relative } from 'node:path'
import type { UnreadReason } from '@shared/codeIndex'
import { programEnv } from '../binaries'
import { git, GitError } from '../git/git'
import { utf8Of } from './decode'

/** A larger file is made by a program, and no question is about it. */
export const MAX_FILE_BYTES = 1_000_000
/** The most files of one repo. */
export const MAX_FILES = 60_000
const LIST_BYTES = 256 * 1024 * 1024
/** How long git may take for a list of files, and for what is in some. */
export const LIMITS = { listMs: 30_000, readMs: 60_000 }
/**
 * git gives what lies here, and nothing else: in a clone without all of its contents it would get each missing one from the server, one by one,
 * and write it into the repo. The second is for a git that does not know the first (before 2.45): it fails then.
 */
const HERE = { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none' }
/** The settings of a repo can name a program that says what changed, and git starts it for each list of files. */
const QUIET = ['-c', 'core.fsmonitor=false']

async function inTime<T>(ms: number, run: () => Promise<T>): Promise<T> {
  const start = performance.now()
  try {
    return await run()
  } catch (e) {
    throw performance.now() - start < ms ? e : new Error('git took too long, and was stopped.')
  }
}

export interface Listed {
  paths: string[]
  /** What a sparse checkout leaves out. Others that are listed and not there were deleted. */
  absent: ReadonlySet<string>
  /** Without git: what is hidden or holds the packages of others, and was not looked into. A folder ends with a `/`. */
  left: string[]
}

/** git itself never makes a path that leads out of the folder, but somebody can write one into its list. */
const isInside = (path: string): boolean => !path.startsWith('/') && !path.split('/').includes('..')

/**
 * A tool that the app had before the index wrote such a folder into repos, and it may still be there. It is left where it is, and is no code: its
 * files name every function, and would count as places where each one is used.
 */
const isOldOutput = (path: string): boolean => /(?:^|\/)graphify-out\//.test(path)

/** What git tracks and what is new and not ignored; without git, what lies in the folder. */
export async function listFiles(dir: string): Promise<Listed> {
  const out = await inTime(LIMITS.listMs, () => git(dir, [...QUIET, 'ls-files', '-z', '-t', '--cached', '--others', '--exclude-standard'], { maxBuffer: LIST_BYTES, env: HERE, timeoutMs: LIMITS.listMs })).catch((e: unknown) => {
    // Only without a repo, or without git, it is the folder itself that says what is in it: that has what git ignores too.
    if (e instanceof GitError && !e.isTooLong) return undefined
    throw e
  })
  if (out !== undefined) {
    const lines = out.split('\0').filter((line) => line !== '' && isInside(line.slice(2)) && !isOldOutput(line.slice(2)))
    // A file with a conflict is listed once for each side.
    return { paths: [...new Set(lines.map((line) => line.slice(2)))], absent: new Set(lines.flatMap((line) => (line.startsWith('S ') ? [line.slice(2)] : []))), left: [] }
  }
  const found: string[] = []
  const left: string[] = []
  const walk = (folder: string): void => {
    for (const entry of readdirSync(join(dir, folder), { withFileTypes: true })) {
      if (found.length >= MAX_FILES) return
      const path = folder === '' ? entry.name : `${folder}/${entry.name}`
      if (isOldOutput(`${path}/`) && entry.isDirectory()) continue
      if (entry.name.startsWith('.') || ['node_modules', '__pycache__', 'venv'].includes(entry.name)) {
        left.push(entry.isDirectory() ? `${path}/` : path)
        continue
      }
      if (!entry.isDirectory()) found.push(path)
      else {
        try {
          walk(path)
        } catch {
          // A folder that may not be read, or that just went.
        }
      }
    }
  }
  walk('')
  return { paths: found, absent: new Set(), left: left.sort() }
}

/** What git ignores, each folder of it as one: files first. */
export async function ignoredIn(dir: string): Promise<string[]> {
  const out = await inTime(LIMITS.listMs, () => git(dir, [...QUIET, 'ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'], { maxBuffer: LIST_BYTES, env: HERE, timeoutMs: LIMITS.listMs }))
  const isFolder = (path: string): boolean => path.endsWith('/')
  return out.split('\0').filter((path) => path !== '' && isInside(path)).sort((a, b) => Number(isFolder(a)) - Number(isFolder(b)))
}

/** As git names it: two worktrees of a repo with the same file have it under the same name, and so does a commit. */
export const blobName = (content: Uint8Array): string => createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex')

export type Look = { why: UnreadReason } | { stamp: string }

/**
 * Whether the folders on the way to a file are folders of this one: a link among them can lead anywhere, and git still has the names that lay there
 * before. `root`: without a link in it. What was found out is kept, so it is asked for one look at the folder and not longer.
 */
export function wayIn(root: string): (path: string) => 'own' | 'link' | 'gone' {
  const known = new Map<string, 'own' | 'link' | 'gone'>([['', 'own']])
  const way = (folder: string): 'own' | 'link' | 'gone' => {
    const hit = known.get(folder)
    if (hit) return hit
    let own = way(folder.slice(0, Math.max(0, folder.lastIndexOf('/'))))
    if (own === 'own') {
      const info = lstatSync(join(root, folder), { throwIfNoEntry: false })
      own = !info ? 'gone' : info.isSymbolicLink() ? 'link' : info.isDirectory() ? 'own' : 'gone'
    }
    known.set(folder, own)
    return own
  }
  return (path) => way(path.slice(0, Math.max(0, path.replace(/\/$/, '').lastIndexOf('/'))))
}

/** Without opening it: whether it is one to read, and a stamp that changes when it does. Undefined when it is gone. */
export function lookAt(path: string): Look | undefined {
  let info: BigIntStats
  try {
    info = lstatSync(path, { bigint: true })
  } catch {
    return undefined
  }
  if (info.isSymbolicLink()) return { why: 'link' }
  if (info.isDirectory()) return { why: 'submodule' }
  // A pipe would never end.
  if (!info.isFile()) return { why: 'unreadable' }
  return info.size > MAX_FILE_BYTES ? { why: 'large' } : { stamp: `${info.size} ${info.mtimeNs} ${info.ctimeNs} ${info.ino}` }
}

/** On macOS no part of the path may be a link then; elsewhere only the last one (`wayIn()` has looked at the others). */
const NO_LINK = process.platform === 'darwin' ? 0x2000_0000 : constants.O_NOFOLLOW

/** The bytes of it, at most `max` and one. Undefined when it is gone or may not be read. It is opened without following a link that was put there meanwhile, so the path has none in it. */
export function readBytes(path: string, max = MAX_FILE_BYTES): Uint8Array | undefined {
  let file: number
  try {
    file = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | NO_LINK)
  } catch {
    return undefined
  }
  try {
    const info = fstatSync(file)
    if (!info.isFile()) return undefined
    const buffer = Buffer.allocUnsafe(Math.min(info.size, max + 1))
    let length = 0
    for (let read = -1; read !== 0 && length < buffer.length; length += read) read = readSync(file, buffer, length, buffer.length - length, null)
    return buffer.subarray(0, length)
  } catch {
    return undefined
  } finally {
    closeSync(file)
  }
}

/** A word is looked for in files up to this size. */
const MAX_SEARCHED_BYTES = 64_000_000

/**
 * All of a file, to look for a word in it, whether it is one that the index reads or not. A link to another file of the folder needs no look, as
 * that one is there itself.
 */
export function readWhole(root: string, path: string, way: ReturnType<typeof wayIn>, isListed: (path: string) => boolean): Uint8Array | { why: UnreadReason } | undefined {
  const full = join(root, path).replace(/\/$/, '')
  if (way(path) === 'link') return { why: 'link' }
  const look = lookAt(full)
  if (!look) return undefined
  if ('why' in look && look.why === 'link') {
    try {
      if (isListed(relative(root, realpathSync(full)))) return undefined
    } catch {
      // It leads nowhere.
    }
  }
  if ('why' in look && look.why !== 'large') return look
  const bytes = readBytes(full, MAX_SEARCHED_BYTES)
  return !bytes ? { why: 'unreadable' } : bytes.length > MAX_SEARCHED_BYTES ? { why: 'large' } : bytes
}

/** The text of it, or why it is none that is worth a look. */
export function textOf(bytes: Uint8Array): string | { why: UnreadReason } {
  if (bytes.length > MAX_FILE_BYTES) return { why: 'large' }
  const own = utf8Of(bytes)
  if (own.includes(0)) return { why: 'binary' }
  const text = Buffer.from(own.buffer, own.byteOffset, own.byteLength).toString('utf8')
  return isMinified(text) ? { why: 'minified' } : text
}

/** Code with some hundred characters on each line was written by a program for a program. */
function isMinified(text: string): boolean {
  if (text.length < 20_000) return false
  let lines = 1
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) lines++
  return text.length / lines > 400
}

/** The files of a commit, each with the name of its content. Links and submodules are left out. Without a size: the content is not here. */
export async function listCommit(dir: string, commit: string): Promise<Array<{ path: string; blob: string; size?: number }>> {
  const out = await inTime(LIMITS.listMs, () => git(dir, [...QUIET, 'ls-tree', '-r', '-z', '-l', '--full-tree', commit], { maxBuffer: LIST_BYTES, env: HERE, timeoutMs: LIMITS.listMs }))
  return out.split('\0').flatMap((line) => {
    // For what is missing git says BAD in the place of the size.
    const m = /^100(?:644|755|664) blob ([0-9a-f]+) +(\d+|BAD|-)\t(.+)$/s.exec(line)
    return m && !isOldOutput(m[3]!) ? [{ blob: m[1]!, path: m[3]!, ...(/\d/.test(m[2]!) && { size: Number(m[2]) }) }] : []
  })
}

/** What these blobs hold, by their names. Some megabytes at a time. */
export async function readBlobs(dir: string, blobs: readonly string[]): Promise<Map<string, Uint8Array>> {
  const found = new Map<string, Uint8Array>()
  if (blobs.length === 0) return found
  const env = { ...programEnv(), GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', ...HERE }
  const out = await inTime(LIMITS.readMs, () => new Promise<Buffer>((resolve, reject) => {
    const child = execFile('git', ['cat-file', '--batch'], { cwd: dir, encoding: 'buffer', maxBuffer: LIST_BYTES, env, timeout: LIMITS.readMs }, (err, stdout) => (err ? reject(err) : resolve(stdout)))
    child.stdin?.on('error', () => undefined)
    child.stdin?.end(`${blobs.join('\n')}\n`)
  }))
  for (let at = 0; at < out.length; ) {
    const end = out.indexOf(10, at)
    const [name = '', type, size] = out.subarray(at, end).toString('latin1').split(' ')
    if (type !== 'blob') {
      at = end + 1
      continue
    }
    const from = end + 1
    found.set(name, out.subarray(from, from + Number(size)))
    at = from + Number(size) + 1
  }
  return found
}
