// A copy of the tickets folder, made before the app changes tickets by itself. Of the complete ones the oldest and the three newest
// stay: the first is from before the app ever changed anything.
import { constants } from 'node:fs'
import { cp, lstat, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

/** The time in milliseconds, which has 13 digits from 2001 to 2286: a folder with another number is somebody else's. */
const BACKUP = /^tickets\.bak-\d{13}$/
/** One that was cut off before it was complete. */
const PART = /^tickets\.bak-\d+\.part$/
const NEWEST_KEPT = 3

const isSame = async (a: string, b: string): Promise<boolean> => (await readFile(a)).equals(await readFile(b))

/** Throws unless `to` has every file of `from`, with the same bytes. */
async function compare(from: string, to: string): Promise<void> {
  for (const name of await readdir(from)) {
    const [a, b] = [join(from, name), join(to, name)]
    // Not the entry's own type: a link stands for what it leads to, and that is what was copied.
    if ((await stat(a)).isDirectory()) await compare(a, b)
    else if (!(await isSame(a, b))) throw new Error('a file differs in the copy')
  }
}

/** The complete copies that the app made, oldest first. A link or a file is none, whatever its name. */
async function copiesIn(root: string): Promise<string[]> {
  const names = (await readdir(root)).filter((n) => BACKUP.test(n)).sort()
  const isFolder = await Promise.all(names.map((n) => lstat(join(root, n)).then((s) => s.isDirectory(), () => false)))
  return names.filter((_, i) => isFolder[i])
}

/**
 * Removes the copies that are neither the oldest nor among the newest (D6), and never `made`, the one that a merge now relies on: after
 * the clock was set back its time is not the latest. What fails here is only a folder too many.
 */
async function removeOldCopies(root: string, made: string): Promise<void> {
  for (const name of (await copiesIn(root)).slice(1, -NEWEST_KEPT).filter((n) => n !== made)) {
    try {
      // Not in its place: one that was cut off halfway must not pass for a complete copy, and goes before the next.
      const part = join(root, `${name}.part`)
      await rename(join(root, name), part)
      await rm(part, { recursive: true, force: true })
    } catch (e) {
      console.error(`${name} was not removed`, e)
    }
  }
}

/**
 * Copies `<root>/tickets` to `tickets.bak-<now>` and gives that name. The newest copy will do when it has the `ticket.json` of each
 * of these tickets as it is now, which is all that a merge changes: one that can never be merged costs no copy at each launch.
 * Rejects without a complete copy. It has another name until it was compared, so half of one never counts. Once it is complete, older
 * ones go, before the caller changes anything.
 */
export async function backUpTickets(root: string, now: number, ids: readonly string[]): Promise<string> {
  const newest = (await copiesIn(root)).at(-1)
  if (newest !== undefined) {
    const has = ids.map((id) => isSame(join(root, 'tickets', id, 'ticket.json'), join(root, newest, id, 'ticket.json')).catch(() => false))
    if ((await Promise.all(has)).every(Boolean)) return newest
  }
  // Only one copy of the app runs on this folder, so none of these is still being made.
  for (const n of (await readdir(root)).filter((n) => PART.test(n))) await rm(join(root, n), { recursive: true, force: true }).catch(() => undefined)
  const name = `tickets.bak-${now}`
  const part = join(root, `${name}.part`)
  try {
    // `dereference`: of a tickets folder that is a link, a copy would be only another link to the same files.
    await cp(join(root, 'tickets'), part, { recursive: true, dereference: true, errorOnExist: true, force: false, preserveTimestamps: true, mode: constants.COPYFILE_FICLONE })
    await compare(join(root, 'tickets'), part)
    await rename(part, join(root, name))
  } catch (e) {
    await rm(part, { recursive: true, force: true }).catch(() => undefined)
    throw e
  }
  await removeOldCopies(root, name).catch((e: unknown) => console.error('Old copies were not removed', e))
  return name
}
