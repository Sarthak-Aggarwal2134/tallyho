import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { extendedPath, findBinary } from '../binaries'
import { parseClaudeVersion } from './capabilities'

export interface FindOptions {
  override?: string
  env: NodeJS.ProcessEnv
  home: string
  exists(p: string): Promise<boolean>
}

/** The Settings override, PATH, the usual install folders, then Claude Code's own local install. Checks existence only. */
export async function findClaudeBinary(opts: FindOptions): Promise<string | null> {
  return findBinary('claude', {
    pathVar: opts.env.PATH,
    home: opts.home,
    exists: opts.exists,
    ...(opts.override ? { first: [opts.override] } : {}),
    last: [join(opts.home, '.claude', 'local', 'claude')]
  })
}

const execFileAsync = promisify(execFile)

async function runWithTimeout(file: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  const { stdout } = await execFileAsync(file, args, { timeout: 5000, ...(env && { env }) })
  return stdout
}

/** Runs `--version` with the extended PATH, like every other process the app spawns: an npm-installed claude needs node on it (M6). */
export async function getClaudeVersion(
  binary: string,
  run: (file: string, args: string[], env: NodeJS.ProcessEnv) => Promise<string> = runWithTimeout,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir()
): Promise<string | null> {
  try {
    return parseClaudeVersion(await run(binary, ['--version'], { ...env, PATH: extendedPath(env.PATH, home) }))
  } catch {
    return null
  }
}
