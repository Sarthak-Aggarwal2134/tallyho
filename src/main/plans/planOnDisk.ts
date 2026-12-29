// Claude Code keeps the plan that it presents in a file of its own, and Ctrl+G in the terminal lets the user change that file while the
// question is on screen. No event tells of it. So whoever approves a plan here looks first whether the file still says the same.
import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, sep } from 'node:path'

/** Claude Code's own folder for plans. With `plansDirectory` in the user's settings they are elsewhere, and are approved in the terminal. */
export const claudePlansDir = (env: NodeJS.ProcessEnv = process.env): string => join(env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude'), 'plans')

/**
 * `same` only when the file at `path` holds this very text, byte for byte, as an unedited one does (measured with 2.1.358). The path is
 * what a request said, so nothing is read but a plain file inside `folder`, and none that has another size. `unread`: nobody can say.
 */
export async function planOnDisk(folder: string, path: unknown, plan: string): Promise<'same' | 'changed' | 'unread'> {
  if (typeof path !== 'string' || !isAbsolute(path)) return 'unread'
  try {
    const [root, dir] = await Promise.all([realpath(folder), realpath(dirname(path))])
    if (dir !== root && !dir.startsWith(root + sep)) return 'unread'
    // Not through a link, and without waiting at a pipe.
    const file = await open(join(dir, basename(path)), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const want = Buffer.from(plan)
      const found = await file.stat()
      if (!found.isFile()) return 'unread'
      return found.size === want.length && want.equals(await file.readFile()) ? 'same' : 'changed'
    } finally {
      await file.close()
    }
  } catch {
    return 'unread'
  }
}
