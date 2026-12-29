// Whether files are still what they were when somebody read them, without reading them again.
import type { BigIntStats } from 'node:fs'
import { lstat, stat } from 'node:fs/promises'

const words = (s: BigIntStats): string => [s.mode, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(' ')

/**
 * Which file stands at a path, its size and its times of change. An editor can set back one of the times, and not the other. Of a link also what the file
 * is to which it leads, as that is what was read.
 */
export async function stampOf(path: string): Promise<string> {
  try {
    const its = await lstat(path, { bigint: true })
    if (!its.isSymbolicLink()) return words(its)
    const to = await stat(path, { bigint: true }).catch(() => undefined)
    return to?.isFile() ? `${words(its)} ${words(to)}` : words(its)
  } catch (e) {
    if (['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) return 'nothing'
    throw e
  }
}

/** By path. */
export type Stamps = Map<string, string>
export async function areStill(stamps: Stamps): Promise<boolean> {
  for (const [path, was] of stamps) if ((await stampOf(path)) !== was) return false
  return true
}
