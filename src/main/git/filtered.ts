// Tracked files that go through a filter of git (`filter=` in .gitattributes): nbstripout takes the outputs out of a notebook before a commit, Git LFS
// puts a pointer in the place of the file. git compares only what is left after that, and calls a file clean of which it has a part. So what is on the
// disk is compared with what git would write there again. Nothing here goes to a server, and an error or the end of the time rejects.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { git, GitError, sha256Of } from './git'
import { mustBeInTime, OutOfTime } from './inTime'
import { stampOf, type Stamps } from './stamps'

export interface Tracked {
  mode: string
  id: string
  path: string
}

const LISTING_CAP = 256 * 1024 * 1024
const GIT_MS = 10_000
/** No pointer of Git LFS is longer, by its own rule. */
const POINTER_CAP = 1024
const POINTER = /^version https:\/\/git-lfs\.github\.com\/spec\/v1\noid sha256:([0-9a-f]{64})\nsize (\d+)\n$/
/** Neither a blob of a partial clone nor a file of Git LFS is fetched. */
const NO_SERVER = { GIT_NO_LAZY_FETCH: '1', GIT_LFS_SKIP_SMUDGE: '1' }

/** What the file is to git without any filter, and by itself. `size`: as it was right before. */
async function hashesOf(file: string, size: number, idLength: number, until: number): Promise<{ id: string; sha256: string }> {
  const [asBlob, plain] = [createHash(idLength === 64 ? 'sha256' : 'sha1').update(`blob ${size}\0`), createHash('sha256')]
  for await (const piece of createReadStream(file) as AsyncIterable<Buffer>) {
    mustBeInTime(until)
    asBlob.update(piece)
    plain.update(piece)
  }
  return { id: asBlob.digest('hex'), sha256: plain.digest('hex') }
}

/** What git would write there, by its sha256. */
async function written(top: string, { id, path }: Tracked, until: number): Promise<string> {
  try {
    return await sha256Of(top, ['cat-file', '--filters', `--path=${path}`, id], { env: NO_SERVER, timeoutMs: until - performance.now() })
  } catch (e) {
    throw performance.now() > until ? new OutOfTime() : e
  }
}

/** Whether the store of Git LFS that all worktrees share has this file. */
async function isInStore(top: string, shared: string, { id }: Tracked, its: { sha256: string; size: number }): Promise<boolean> {
  const pointer = await git(top, ['cat-file', 'blob', id], { maxBuffer: POINTER_CAP, timeoutMs: GIT_MS, env: NO_SERVER }).catch((e: unknown) => {
    if (e instanceof GitError && e.isTooLong) return ''
    throw e
  })
  const [, oid, size] = POINTER.exec(pointer) ?? []
  if (oid === undefined || oid !== its.sha256 || Number(size) !== its.size) return false
  const place = (await git(top, ['config', '--get', 'lfs.storage'], { timeoutMs: GIT_MS, alsoFine: [1] })).replace(/\n$/, '') || 'lfs'
  const object = join(place.startsWith('/') ? place : join(shared, place), 'objects', oid.slice(0, 2), oid.slice(2, 4), oid)
  const real = await realpath(object).catch(() => undefined)
  if (real === undefined || real.startsWith(top + sep)) return false
  const stored = await lstat(real)
  return stored.isFile() && stored.size === its.size
}

/** Those that go through a filter by git's own word. All of them where the repo has one beside LFS: when its words are taken away, git does not look at a file again. */
async function mayBeFiltered(top: string, files: readonly Tracked[]): Promise<Array<Tracked & { filter: string }>> {
  const said = (await git(top, ['check-attr', '-z', '--stdin', 'filter'], { isWhole: true, input: files.map((f) => `${f.path}\0`).join(''), maxBuffer: LISTING_CAP, timeoutMs: GIT_MS })).split('\0')
  // The path, "filter", and its value.
  const filters = new Map<string, string>()
  for (let i = 0; i + 2 < said.length; i += 3) if (!['unspecified', 'unset'].includes(said[i + 2]!)) filters.set(said[i]!, said[i + 2]!)
  const known = (await git(top, ['config', '--name-only', '--get-regexp', '^filter\\..*\\.(clean|process)$'], { timeoutMs: GIT_MS, alsoFine: [1] })).split('\n')
  const hasOwn = known.some((name) => name !== '' && !name.startsWith('filter.lfs.'))
  return files.flatMap((f) => (hasOwn || filters.has(f.path) ? [{ ...f, filter: filters.get(f.path) ?? '' }] : []))
}

/**
 * The first of these files of which git does not have all, by its path. `top`: the real path of the worktree, in which git calls each of them clean. `seen`
 * gets what was compared.
 */
export async function lostByFilter(top: string, shared: string, files: readonly Tracked[], until: number, seen: Stamps): Promise<string | undefined> {
  for (const f of await mayBeFiltered(top, files.filter((x) => x.mode.startsWith('100')))) {
    mustBeInTime(until)
    const file = join(top, f.path)
    seen.set(file, await stampOf(file))
    const its = await lstat(file).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return undefined
      throw e
    })
    // Not there, as in a sparse checkout.
    if (its === undefined) continue
    if (!its.isFile()) return f.path
    const hashes = await hashesOf(file, its.size, f.id.length, until)
    if (hashes.id === f.id) continue
    const isSafe =
      f.filter === 'lfs'
        ? await isInStore(top, shared, f, { sha256: hashes.sha256, size: its.size })
        : (await written(top, f, until)) === hashes.sha256
    if (!isSafe) return f.path
  }
  return undefined
}
