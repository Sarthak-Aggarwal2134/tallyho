// Looks whether git and Claude Code are there and somebody is signed in, for the first screen and Settings → About. It runs two commands, and
// both only read: `xcode-select -p` and `claude auth status`. What is missing the user installs in their own terminal (@shared/setupCheck).
import { execFile } from 'node:child_process'
import { mkdir, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import { IPC, type ClaudeInfo } from '@shared/ipc'
import { isSetupCommand, SETUP_COMMANDS, type SetupCheck } from '@shared/setupCheck'
import { findBinary } from './binaries'
import { buildClaudeEnv } from './claude/args'
import type { ClaudeInfoSource } from './claude/info'
import type { IpcMainLike } from './ipc'

/** On every Mac, and nothing but a door: without Apple's tools behind it, it opens a window to install them. So it is never run to find out. */
const APPLE_GIT = '/usr/bin/git'
const XCODE_SELECT = '/usr/bin/xcode-select'
const LIMIT_MS = 10_000

/** `code`: null when it was ended for its time, or could not be started. */
export interface Ran {
  code: number | null
  out: string
}
export type RunProgram = (file: string, args: string[], o: { env: NodeJS.ProcessEnv; cwd?: string; timeoutMs: number }) => Promise<Ran>

/** Never rejects, and says nothing of what the program has said beside its answer: a name can stand in it. */
export const runProgram: RunProgram = async (file, args, { env, cwd, timeoutMs }) => {
  if (cwd !== undefined) await mkdir(cwd, { recursive: true, mode: 0o700 }).catch(() => undefined)
  return new Promise((resolve) => {
    const child = execFile(file, args, { env, ...(cwd !== undefined && { cwd }), timeout: timeoutMs, killSignal: 'SIGKILL' }, (err, out) => {
      const code = err ? err.code : 0
      resolve({ code: typeof code === 'number' && !err?.killed ? code : null, out })
    })
    child.on('error', () => undefined)
    // It is asked nothing.
    child.stdin?.on('error', () => undefined)
    child.stdin?.end()
  })
}

export interface SetupCheckDeps {
  claude: ClaudeInfoSource
  /** As `os.platform()` says it. */
  platform: string
  env?: NodeJS.ProcessEnv
  home: string
  /** A folder of the app: Claude Code looks at the settings of where it runs. */
  cwd: string
  /** A run of the app for a test or a picture: neither program is started, as it would be the user's own. */
  isHeld?: boolean
  /** Tests have others in the place of these three. */
  isFile?(path: string): Promise<boolean>
  realPath?(path: string): Promise<string>
  run?: RunProgram
}

/** The one word that is read. The answer also holds the address and the organisation of the user: they are never kept, logged or shown. */
const answer = z.object({ loggedIn: z.boolean() })
function readSignedIn({ code, out }: Ran): SetupCheck['signedIn'] {
  // It ends with 1 when nobody is signed in (code.claude.com/docs/en/cli-reference).
  if (code === null) return 'unknown'
  try {
    const { data } = answer.safeParse(JSON.parse(out))
    return data === undefined ? 'unknown' : data.loggedIn ? 'yes' : 'no'
  } catch {
    return 'unknown'
  }
}

function claudeOf({ binary, version, caps }: ClaudeInfo): SetupCheck['claude'] {
  if (binary === null) return { is: 'missing' }
  if (version === null || caps === null) return { is: 'unreadable' }
  return caps.supported ? { is: 'found', version } : { is: 'old', version, needs: caps.floor }
}

/** `again`: Claude Code is looked for anew, and not taken from what is known since a moment ago. It never rejects for what is missing. */
export function createSetupCheck(d: SetupCheckDeps): (again?: boolean) => Promise<SetupCheck> {
  const base = d.env ?? process.env
  const run: RunProgram = d.isHeld ? async () => ({ code: null, out: '' }) : (d.run ?? runProgram)
  const isFile = d.isFile ?? ((p) => stat(p).then((s) => s.isFile(), () => false))
  const realPath = d.realPath ?? ((p) => realpath(p).catch(() => p))
  const isMac = d.platform === 'darwin'

  /** The one that the app and Claude Code would run: the first on their PATH. */
  async function git(): Promise<SetupCheck['git']> {
    const first = await findBinary('git', { pathVar: base['PATH'], home: d.home, exists: isFile })
    if (first === null) return 'missing'
    if (!isMac || (await realPath(first)) !== APPLE_GIT) return 'found'
    const { code, out } = await run(XCODE_SELECT, ['-p'], { env: base, timeoutMs: LIMIT_MS })
    if (code === null) return 'unknown'
    const folder = out.trim()
    return code === 0 && folder !== '' && (await isFile(join(folder, 'usr', 'bin', 'git'))) ? 'found' : 'missing'
  }

  async function signedIn(binary: string): Promise<SetupCheck['signedIn']> {
    const env = buildClaudeEnv(base, { token: '' })
    delete env['TD_TOKEN']
    return readSignedIn(await run(binary, ['auth', 'status'], { env, cwd: d.cwd, timeoutMs: LIMIT_MS }))
  }

  return async (again = false) => {
    if (again) d.claude.invalidate()
    const ofClaude = async (): Promise<Pick<SetupCheck, 'claude' | 'signedIn'>> => {
      const info = await d.claude.info()
      const claude = claudeOf(info)
      return { claude, signedIn: claude.is === 'found' ? await signedIn(info.binary!).catch(() => 'unknown' as const) : 'later' }
    }
    const [its, ofGit] = await Promise.all([ofClaude(), git().catch(() => 'unknown' as const)])
    return { isMac, git: ofGit, ...its }
  }
}

const newLook = z.boolean().optional()

/** The window's side: a look, and one of the commands on the clipboard. It names which one, and never a text of its own. */
export function registerSetupIpc({ ipcMain, look, copy }: { ipcMain: IpcMainLike; look: ReturnType<typeof createSetupCheck>; copy(text: string): Promise<void> | void }): void {
  ipcMain.handle(IPC.setupLook, (_event, again) => look(newLook.parse(again)))
  ipcMain.handle(IPC.setupCopy, async (_event, command) => {
    if (!isSetupCommand(command)) throw new Error('There is no such command.')
    await copy(SETUP_COMMANDS[command])
  })
}
