// One way to find the programs the app runs, such as claude, and the PATH they run with (M6).
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { withPort } from '@shared/port'

/** Folders a GUI-launched app may not have on PATH: Finder gives apps a short one. */
export function extraBinDirs(home: string): string[] {
  return [join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']
}

/** The PATH plus those folders (each once, after its own entries), for the processes the app spawns. */
export function extendedPath(pathVar: string | undefined, home: string): string {
  const dirs = (pathVar ?? '').split(delimiter).filter(Boolean)
  for (const d of extraBinDirs(home)) if (!dirs.includes(d)) dirs.push(d)
  return dirs.join(delimiter)
}

/**
 * The app's environment with that PATH, the one Claude Code gets: for git, the setup command and the editor. Without the port of a session that the app
 * itself was started from.
 */
export function programEnv(): NodeJS.ProcessEnv {
  return { ...withPort(process.env, undefined), PATH: extendedPath(process.env['PATH'], process.env['HOME'] ?? homedir()) }
}

/**
 * The first place `name` exists: `first` (e.g. a path from Settings), then PATH (absolute entries only, so the app's
 * working folder never counts), then the folders above, then `last`. Checks existence only; never runs anything.
 */
export async function findBinary(
  name: string,
  o: { pathVar: string | undefined; home: string; exists(p: string): Promise<boolean>; first?: string[]; last?: string[]; extraDirs?: readonly string[] }
): Promise<string | null> {
  const fromPath = (o.pathVar ?? '').split(delimiter).filter((d) => d && isAbsolute(d))
  const candidates = [...(o.first ?? []), ...[...fromPath, ...(o.extraDirs ?? extraBinDirs(o.home))].map((d) => join(d, name)), ...(o.last ?? [])]
  for (const c of [...new Set(candidates)]) {
    if (await o.exists(c)) return c
  }
  return null
}
