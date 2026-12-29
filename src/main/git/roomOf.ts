// How much room a folder takes on the disk, for the button in Worktrees. It only reads, behind everything else that the Mac has to do.
import { execFile } from 'node:child_process'

const LIMIT_MS = 30_000

/** In bytes. Undefined when it cannot be read to its end, or not in time: then no number is better than a wrong one. */
export function roomOf(path: string, limitMs = LIMIT_MS): Promise<number | undefined> {
  if (limitMs <= 0) return Promise.resolve(undefined)
  return new Promise((resolve) => {
    execFile('/usr/bin/nice', ['-n', '19', '/usr/bin/du', '-sk', path], { timeout: limitMs, killSignal: 'SIGKILL' }, (err, stdout) => {
      const kilobytes = /^(\d+)\t/.exec(stdout)?.[1]
      resolve(err || kilobytes === undefined ? undefined : Number(kilobytes) * 1024)
    })
  })
}
