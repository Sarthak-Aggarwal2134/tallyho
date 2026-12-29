// Whether a place that Claude names is in the ticket's folder. What is not there is not shown, and nothing outside of the folder is looked at.
import { realpath } from 'node:fs/promises'
import { isAbsolute, normalize, relative, resolve } from 'node:path'
import type { BoardPlace } from '@shared/board'
import { linePrint } from '@shared/linePrint'
import { showUnseenName } from '@shared/sanitize'
import { insideFolder, isOfGit, readCappedText } from '../untrustedFile'

/** Of a larger file nobody counts the lines. */
const MAX_BYTES = 5 * 1024 * 1024
const MAX_NAME = 1000

/** Empty when the file is not there, or has no such line. */
export interface PlaceLook {
  (file: unknown, line: unknown): Promise<BoardPlace>
  /** The fingerprint of a line that is there. */
  printAt?(place: { file: string; line: number }): Promise<string | undefined>
}

/** Each file is read once. */
export function createPlaceLook(folder: string): PlaceLook {
  const root = realpath(folder).catch(() => undefined)
  const known = new Map<string, Promise<string[] | 'too large' | undefined>>()

  /** From the root of the folder; undefined for anything that is not in it by its name. */
  async function nameIn(given: string): Promise<string | undefined> {
    const top = await root
    if (top === undefined || given === '' || given.length > MAX_NAME || showUnseenName(given) !== given) return undefined
    const names = isAbsolute(given) ? [relative(folder, given), relative(top, given)] : [normalize(given)]
    return names.find((name) => insideFolder(top, resolve(top, name)) && !isOfGit(name))
  }

  /** Undefined when there is none. */
  async function linesOf(name: string): Promise<string[] | 'too large' | undefined> {
    const top = await root
    // Where it really is: a link can lead anywhere.
    const real = top === undefined ? undefined : await realpath(resolve(top, name)).catch(() => undefined)
    if (top === undefined || real === undefined || !insideFolder(top, real) || isOfGit(relative(top, real))) return undefined
    const read = await readCappedText(real, MAX_BYTES, 'too large')
    if (!read.ok) return read.reason === 'too large' ? 'too large' : undefined
    const lines = read.text.split('\n')
    return lines.at(-1) === '' ? lines.slice(0, -1) : lines
  }

  const look: PlaceLook = async (file, line) => {
    const name = typeof file === 'string' ? await nameIn(file) : undefined
    if (name === undefined) return {}
    const count = known.get(name) ?? linesOf(name)
    known.set(name, count)
    const lines = await count
    if (lines === undefined) return {}
    // The file is there. Whether it has that line, nobody can say.
    if (line === undefined || line === null || lines === 'too large') return { file: name }
    return Number.isSafeInteger(line) && (line as number) >= 1 && (line as number) <= lines.length ? { file: name, line: line as number } : {}
  }
  look.printAt = async ({ file, line }) => {
    const lines = await known.get(file)
    return typeof lines === 'object' ? linePrint(lines[line - 1] ?? '') : undefined
  }
  return look
}
