// Whether dropped files are there. A file on a network volume that no longer answers holds its thread for as long as that
// lasts, and Node has four for all the file work of the app: so two files at most are looked at at once, in all drops together.
import { stat } from 'node:fs/promises'

const AT_ONCE = 2
export const FILE_CHECK_LIMIT_MS = 3000

export type FileCheck = (paths: string[]) => Promise<'there' | 'missing' | 'unreachable'>

/** `look` rejects for a file that is not there. A file is never read or opened. */
export function createFileCheck(look: (path: string) => Promise<unknown> = stat, limitMs = FILE_CHECK_LIMIT_MS): FileCheck {
  let looking = 0
  /** Each starts to look at one file, or returns undefined when its drop has its answer by now. */
  const waiting: Array<() => Promise<void> | undefined> = []

  function lookOn(): void {
    while (looking < AT_ONCE) {
      const next = waiting.shift()
      if (!next) return
      const work = next()
      if (!work) continue
      looking++
      void work.finally(() => {
        looking--
        lookOn()
      })
    }
  }

  return (paths) =>
    new Promise((resolve) => {
      let answered = false
      let left = paths.length
      const answer = (found: Awaited<ReturnType<FileCheck>>): void => {
        answered = true
        clearTimeout(limit)
        resolve(found)
      }
      const limit = setTimeout(() => answer('unreachable'), limitMs)
      for (const path of paths) {
        waiting.push(() =>
          answered
            ? undefined
            : look(path).then(
                () => void (--left === 0 && !answered && answer('there')),
                () => void (!answered && answer('missing'))
              )
        )
      }
      lookOn()
    })
}
