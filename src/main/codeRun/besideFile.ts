// What a run made of a ticket, in a file of its folder. One that cannot be read is never written over: the next one goes into a file beside it.
import { join } from 'node:path'
import type * as z from 'zod'
import { ticketDir } from '../paths'
import { readJson } from '../plans/planFiles'
import { createSaver, UnreadableFileError, writeAtomic } from '../store/files'

/** The first that can be read, or is not there yet, is the one. */
const namesOf = (name: string): string[] => [`${name}.json`, ...Array.from({ length: 8 }, (_, i) => `${name}-${i + 2}.json`)]

export interface BesideFile<T> {
  readonly kept: T | undefined
  /** A file is there that cannot be used, and nothing was kept since. */
  readonly isUnreadable: boolean
  /** From here on it is the one that is kept, also when it cannot be written. */
  save(next: T): Promise<void>
}

/** `write`: what goes into the file. `read`: all that stood in it, so that the fields of a newer version stay. Rejects with an UnreadableFileError when there is no file that could be written either. */
export async function openBesideFile<T, S extends z.ZodType>(root: string, ticketId: string, name: string, schema: S, { of, write }: { of(read: z.output<S>): T; write(kept: T, read: z.output<S> | undefined): unknown }): Promise<BesideFile<T>> {
  const names = namesOf(name)
  for (const [at, file] of names.entries()) {
    let read: z.output<S> | undefined
    try {
      read = await readJson(root, ticketId, file, schema)
    } catch (err) {
      if (err instanceof UnreadableFileError && at < names.length - 1) continue
      throw err
    }
    let kept = read === undefined ? undefined : of(read)
    const save = createSaver(() => writeAtomic(join(ticketDir(root, ticketId), file), write(kept!, read)))
    return {
      get kept() {
        return kept
      },
      get isUnreadable() {
        return at > 0 && kept === undefined
      },
      save(next) {
        kept = next
        return save()
      }
    }
  }
  throw new Error('There is always a last name')
}
