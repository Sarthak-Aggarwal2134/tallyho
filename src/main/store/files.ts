// Reading and replacing the app's own files. A file that is there but cannot be read is never written over: only ENOENT
// means that there is none. What the app writes is for this user alone: other accounts of the Mac can neither read nor list it.
import { randomBytes } from 'node:crypto'
import { chmod, mkdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/**
 * A file is there, but could not be read or does not hold what belongs there. The store never writes over such a file.
 * The message is for the user: it names the file, not its full path, and says that nothing was changed in it.
 */
export class UnreadableFileError extends Error {
  constructor(problem: string) {
    super(`${problem}, so nothing was changed in it.`)
    this.name = 'UnreadableFileError'
  }
}

export const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? String(e)

/** Undefined only when there is nothing at the path (ENOENT). Any other failure throws: what is there may be fine. */
export async function unlessMissing<T>(name: string, read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read()
  } catch (e) {
    if (codeOf(e) === 'ENOENT') return undefined
    throw new UnreadableFileError(`${name} could not be read (${codeOf(e)})`)
  }
}

export const PRIVATE_FILE = 0o600

/** Takes the rights of others away, as for what an older version made. Not every disk knows rights, and that keeps nothing from being saved. */
export async function closeToOthers(path: string): Promise<void> {
  try {
    const { mode } = await stat(path)
    if ((mode & 0o077) !== 0) await chmod(path, mode & 0o700)
  } catch {
    // Nothing is there yet, or it stays as it is.
  }
}

/** Makes the folder, or closes the one that is there. */
export async function privateDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await closeToOthers(dir)
}

/** `writeText` for what is read back as JSON. */
export const writeAtomic = (file: string, data: unknown): Promise<void> => writeText(file, JSON.stringify(data, null, 2))

/** Replaces the file in one step: it holds the old text or the new, whatever fails. */
export async function writeText(file: string, text: string): Promise<void> {
  await privateDir(dirname(file))
  const tmp = `${file}.tmp-${randomBytes(6).toString('hex')}`
  try {
    await writeFile(tmp, text, { mode: PRIVATE_FILE })
    await rename(tmp, file)
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => undefined)
    throw e
  }
}

/** One write at a time, each of what is there when it begins: many letters typed at once are few writes. */
export function createSaver(write: () => Promise<void>): () => Promise<void> {
  let wanted = 0
  let written = 0
  let last: Promise<void> = Promise.resolve()
  return () => {
    const mine = ++wanted
    const run = last.then(async () => {
      if (written >= mine) return
      const upTo = wanted
      await write()
      written = upTo
    })
    last = run.catch(() => undefined)
    return run
  }
}
