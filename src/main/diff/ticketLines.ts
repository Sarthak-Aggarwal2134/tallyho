// The lines of one file of a ticket, as git has them: from the branch point to the folder as it is now, committed or not. It reads what
// the Graph tab counts (graph/changes.ts), one file at a time, and writes nothing.
import type { Stats } from 'node:fs'
import { lstat, readlink } from 'node:fs/promises'
import { join } from 'node:path'
import { allNew, boundedBody, LARGE, linesOf, MOST, parsePatch, pictureKind, type DiffBody, type DiffFile } from '@shared/diff'
import { git, GitError } from '../git/git'
import { diffIn, headOf, LITERAL } from '../graph/changes'

/** Of a file on disk; a larger one has no lines between its parts to unfold. */
const MAX_AFTER_BYTES = 2 * 1024 * 1024
/** A new file that git does not know has to be read whole to be shown. */
const MAX_NEW_BYTES = 10 * 1024 * 1024

const SHOWN = ['-U3', '--no-textconv', '--submodule=short', '--inter-hunk-context=0', '--src-prefix=a/', '--dst-prefix=b/']

/** Where the file is, or undefined when a folder on the way to it is a link by now: git lists nothing behind one, and it can lead anywhere. */
async function placeIn(worktree: string, path: string): Promise<string | undefined> {
  const names = path.split('/')
  for (let i = 1; i < names.length; i++) {
    const info = await lstat(join(worktree, ...names.slice(0, i))).catch(() => undefined)
    if (!info?.isDirectory()) return undefined
  }
  return join(worktree, path)
}
const infoOf = async (worktree: string, path: string): Promise<{ at: string; info: Stats } | undefined> => {
  const at = await placeIn(worktree, path)
  const info = at === undefined ? undefined : await lstat(at).catch(() => undefined)
  return info && { at: at!, info }
}
const sizeNow = async (worktree: string, path: string): Promise<number | undefined> => (await infoOf(worktree, path))?.info.size
const sizeAt = (worktree: string, since: string, path: string): Promise<number | undefined> =>
  git(worktree, ['cat-file', '-s', `${since}:${path}`]).then((out) => Number(out), () => undefined)

async function binary(worktree: string, since: string, file: DiffFile): Promise<DiffBody> {
  const picture = pictureKind(file.path)
  const [bytes, bytesBefore] = await Promise.all([
    file.state === 'deleted' ? undefined : sizeNow(worktree, file.path),
    file.state === 'new' && file.was === undefined ? undefined : sizeAt(worktree, since, file.was ?? file.path)
  ])
  return { is: 'binary', ...(picture && { picture }), ...(bytes !== undefined && { bytes }), ...(bytesBefore !== undefined && { bytesBefore }) }
}

/** The file as it is now, when it is a text that is not too large. */
async function textNow(worktree: string, path: string, most: number): Promise<string | 'binary' | undefined> {
  const found = await infoOf(worktree, path)
  if (!found || found.info.size > most) return undefined
  const bytes = await headOf(found.at, most)
  if (!bytes) return undefined
  return bytes.includes(0) ? 'binary' : bytes.toString('utf8')
}

/** A new file that git was not told of. Of a link it is where it leads to, as git has it; it is never followed. */
async function untrackedBody(worktree: string, since: string, file: DiffFile, whole: boolean): Promise<DiffBody> {
  const found = await infoOf(worktree, file.path)
  if (!found) return { is: 'nothing', why: 'gone' }
  const { at, info } = found
  const text = info.isSymbolicLink() ? await readlink(at) : info.isFile() ? await textNow(worktree, file.path, MAX_NEW_BYTES) : undefined
  if (text === undefined) return { is: 'too-large' }
  if (text === 'binary') return binary(worktree, since, file)
  if (text === '') return { is: 'nothing', why: 'empty' }
  const lines = linesOf(text)
  return boundedBody(allNew(lines), whole, { after: lines, ...(!text.endsWith('\n') && !info.isSymbolicLink() && { noEnd: 'new' }) })
}

/** `since`: the commit that the list was counted against. `file`: of that list, never what the window says. */
export async function ticketBody(worktree: string, since: string, file: DiffFile, whole: boolean): Promise<DiffBody> {
  if (file.untracked && file.state === 'new') return untrackedBody(worktree, since, file, whole)
  // By what is counted already, before anything is read.
  const count = (file.added ?? 0) + (file.removed ?? 0)
  if (file.was === undefined && count > MOST.lines) return { is: 'too-large' }
  if (file.was === undefined && !whole && count > LARGE.lines) return { is: 'held', why: 'lines', count }
  // One that git was told to forget and that is still there: git would call it deleted.
  const what = file.untracked ? [`${since}:${file.path}`, '--', file.path] : file.was === undefined ? [since, '--', file.path] : ['-M', since, '--', file.was, file.path]
  let patch: string
  try {
    patch = await diffIn(worktree, [...SHOWN, ...what], LITERAL)
  } catch (e) {
    if (e instanceof GitError && e.isTooLong) return { is: 'too-large' }
    throw e
  }
  const parts = parsePatch(patch)
  const found = parts.find((p) => p.path === file.path) ?? parts[0]
  if (!found) return { is: 'nothing', why: 'gone' }
  if (found.isBinary) return binary(worktree, since, file)
  if (found.hunks.length === 0) return { is: 'nothing', why: found.was !== undefined ? 'renamed' : found.hasOtherMode ? 'rights' : 'empty' }
  const after = found.state === 'deleted' ? undefined : await textNow(worktree, file.path, MAX_AFTER_BYTES)
  return boundedBody(found.hunks, whole, { ...(after !== undefined && after !== 'binary' && { after: linesOf(after) }), noEnd: found.noEnd })
}
