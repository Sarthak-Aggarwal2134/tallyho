// Settings of Claude Code that go before the user's own: those of the repo and of an organisation. They are only looked at for whether they say
// anything of the shortening. If they do, or cannot be read, the user's own settings are not certain any more. Nothing of them is used or kept.
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { readCappedText } from '../untrustedFile'
import { isJson, SHORTENING_VARIABLES } from './limit'

export interface Organisation {
  /** With managed-settings.json, and with more of them in managed-settings.d. */
  folder: string
  /** Profiles of a managed Mac. That one is there is all that is seen of it. */
  profiles: readonly string[]
}
/** As Claude Code's page "Managed settings" names them for a Mac. What comes from Anthropic's server for an organisation nobody can see here. */
export const organisationOf = (user: string): Organisation => ({
  folder: '/Library/Application Support/ClaudeCode',
  profiles: [join('/Library/Managed Preferences', 'com.anthropic.claudecode.plist'), join('/Library/Managed Preferences', user, 'com.anthropic.claudecode.plist')]
})

const MAX_BYTES = 1024 * 1024
const isThere = (path: string): Promise<boolean> => stat(path).then(() => true, (err: NodeJS.ErrnoException) => err.code !== 'ENOENT' && err.code !== 'ENOTDIR')

function saysSomething(settings: unknown): boolean {
  if (!isJson(settings)) return true
  const { env = {}, modelSettings = {}, autoCompactWindow, autoCompactEnabled } = settings
  if (autoCompactWindow !== undefined || autoCompactEnabled !== undefined || !isJson(env) || !isJson(modelSettings)) return true
  return SHORTENING_VARIABLES.some((name) => name in env) || Object.values(modelSettings).some((s) => !isJson(s) || 'autoCompactWindow' in s)
}

async function fileSays(path: string): Promise<boolean> {
  if (!(await isThere(path))) return false
  const read = await readCappedText(path, MAX_BYTES, 'Too large.')
  if (!read.ok) return true
  try {
    return saysSomething(JSON.parse(read.text))
  } catch {
    return true
  }
}

/** The files in a folder; undefined when it is there and cannot be read. */
const namesIn = (dir: string): Promise<string[] | undefined> => readdir(dir).catch((err: NodeJS.ErrnoException) => (err.code === 'ENOENT' || err.code === 'ENOTDIR' ? [] : undefined))

/** `cwd`: where the session works. `repo`: the main checkout, from which Claude Code takes the local settings for a worktree. */
export async function othersMaySet({ cwd, repo }: { cwd: string; repo?: string | undefined }, { folder, profiles }: Organisation): Promise<boolean> {
  const parts = await namesIn(join(folder, 'managed-settings.d'))
  if (parts === undefined) return true
  const files = [
    join(cwd, '.claude', 'settings.json'),
    join(cwd, '.claude', 'settings.local.json'),
    ...(repo === undefined ? [] : [join(repo, '.claude', 'settings.local.json')]),
    join(folder, 'managed-settings.json'),
    ...parts.filter((name) => name.endsWith('.json')).map((name) => join(folder, 'managed-settings.d', name))
  ]
  const found = await Promise.all([...files.map(fileSays), ...profiles.map(isThere)])
  return found.includes(true)
}
