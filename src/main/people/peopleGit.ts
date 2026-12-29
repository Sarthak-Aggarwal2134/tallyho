// What git and the folder say for "What people get": the words that came with the change, whether quoted words stand in the code, and by a print of each file
// whether it has changed since it was read.
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { git, GitError } from '../git/git'
import { quietly } from '../same/changedIn'

const MAX_MESSAGE_CHARS = 5000
/** Lines that name who worked on it, and say nothing of the change. */
const TRAILER = /^(?:co-authored-by|signed-off-by|reviewed-by|claude-session):.*$/gim

/** The messages of the ticket's own commits, the last one first. Empty when nothing is committed yet. */
export async function messagesOf(folder: string, since: string): Promise<string> {
  const out = await git(folder, ['log', '--no-merges', '--format=%B%x00', '--max-count=50', '--end-of-options', `${since}..HEAD`])
  const all = out.split('\0').flatMap((m) => m.replace(TRAILER, '').trim() || [])
  return all.join('\n\n').slice(0, MAX_MESSAGE_CHARS)
}

/** Whether these words stand so in a file of the folder that git knows or does not ignore. Undefined: git could not look. */
export type WordLook = (words: string) => Promise<boolean | undefined>
const LOOK_MS = 10_000
export function createWordLook(folder: string): WordLook {
  let quiet: ReturnType<typeof quietly> | undefined
  return async (words) => {
    try {
      // No pathspec, no pattern: the words are looked for as they are. A line break in them can stand in no line.
      const out = await git(folder, ['grep', '--untracked', '-I', '-l', '-F', '-e', words], { ...(await (quiet ??= quietly(folder))), timeoutMs: LOOK_MS })
      return out !== ''
    } catch (err) {
      // It ends with 1 when there is none.
      return err instanceof GitError && err.exitCode === 1 ? false : undefined
    }
  }
}

/** Larger ones are told by their size and time. */
const MAX_BYTES = 5 * 1024 * 1024
/** The same text only for the same file. Undefined: it is not there, or was written after `before`, so that nobody knows which of the two was read. */
export async function printOf(folder: string, file: string, before = Infinity): Promise<string | undefined> {
  const path = resolve(folder, file)
  try {
    const its = await stat(path)
    if (!its.isFile() || its.ctimeMs >= before) return undefined
    if (its.size > MAX_BYTES) return `${its.size}:${its.mtimeMs}`
    return createHash('sha256').update(await readFile(path)).digest('hex').slice(0, 24)
  } catch {
    return undefined
  }
}
