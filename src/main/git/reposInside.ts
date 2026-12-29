// Repos of their own inside a worktree, with commits and edits that the repo around them never hears of: what `pip install -e git+…` or CMake clones into
// a folder that is made again, or a `git init` of the user's around files that this repo has too. git says nothing of them. It only looks, and an error or
// the end of the time rejects.
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { mustBeInTime } from './inTime'

/** On a Mac's disk `.GIT` is the same. */
const isGit = (name: string): boolean => name.toLowerCase() === '.git'
/** What git keeps in a repo without a folder around it, as `git clone --bare` makes one. */
const BARE = ['HEAD', 'objects', 'refs']

/** The first folder below `top` with a repo of its own in which git has one of `files`, or a folder of them. `top` itself has the worktree's own `.git`. */
export async function repoAround(top: string, files: readonly string[], until: number): Promise<string | undefined> {
  const seen = new Set<string>()
  for (const file of files) {
    for (let end = file.lastIndexOf('/'); end > 0; end = file.lastIndexOf('/', end - 1)) {
      const folder = file.slice(0, end)
      if (seen.has(folder)) break
      seen.add(folder)
      mustBeInTime(until)
      const hasOne = await lstat(join(top, folder, '.git')).then(
        () => true,
        (e: NodeJS.ErrnoException) => {
          // A folder that is not there, as in a sparse checkout, has none.
          if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return false
          throw e
        }
      )
      if (hasOne) return folder
    }
  }
  return undefined
}

/**
 * The first folder with a repo of its own in or below `folders`, by its path from `top`. It reads folders and opens no file: 60,000 files in 8,700 folders,
 * as a big `node_modules`, took 0.8 s on 28 December 2026. More at a time make it no faster. A link is not followed, as only the link itself goes.
 */
export async function repoBelow(top: string, folders: readonly string[], until: number): Promise<string | undefined> {
  const open = [...folders].reverse()
  for (let at = open.pop(); at !== undefined; at = open.pop()) {
    mustBeInTime(until)
    const all = await readdir(join(top, at), { withFileTypes: true })
    if (all.some((e) => isGit(e.name)) || BARE.every((name) => all.some((e) => e.name === name))) return at
    for (const e of all) if (e.isDirectory()) open.push(join(at, e.name))
  }
  return undefined
}
