import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { programEnv } from '../binaries'

export class GitError extends Error {
  constructor(
    message: string,
    readonly stderr: string,
    readonly exitCode: number | null,
    /** git was stopped as it wrote more than `maxBuffer`. */
    readonly isTooLong = false
  ) {
    super(message)
    this.name = 'GitError'
  }
}

/**
 * In front of every call: the settings of a repo can name a program that git starts whenever it looks at the folder, and nobody has asked for
 * that by opening a ticket. Whoever has git's own watcher on loses only its speed here.
 */
const NO_PROGRAM = ['-c', 'core.fsmonitor=false']

const READS = new Set(['status', 'diff', 'rev-list', 'ls-files'])

/** True for a command that only looks: the first word after any `-c name=value` pairs says which command it is. */
function isRead(args: string[]): boolean {
  let i = 0
  while (args[i] === '-c') i += 2
  return READS.has(args[i] ?? '')
}

export interface GitOptions {
  /** Written to git's standard input. */
  input?: string
  /** Set for this call on top of the usual environment. */
  env?: NodeJS.ProcessEnv
  /** The most output accepted, in bytes; more is an error. Default 10 MB. */
  maxBuffer?: number
  /** git is stopped after this many milliseconds, and the call rejects once it is gone. */
  timeoutMs?: number
  /** Exit codes other than 0 that are an answer too, such as the 1 of a merge that clashes. */
  alsoFine?: readonly number[]
  /** A warning is a failure too: git ends well, and says there that it could not read all. */
  isWhole?: true
}

/**
 * Runs git without a shell. Never prompts for credentials. Resolves with stdout. A read takes no optional lock, so that
 * the app looking at a folder does not make a commit in it fail; commands that write keep git's normal locking. `diff` does
 * not obey that: on a real worktree it also needs `-c diff.autoRefreshIndex=false`.
 */
export function git(cwd: string, args: string[], o: GitOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      [...NO_PROGRAM, ...args],
      {
        cwd,
        maxBuffer: o.maxBuffer ?? 10 * 1024 * 1024,
        ...(o.timeoutMs !== undefined && { timeout: Math.max(1, Math.ceil(o.timeoutMs)) }),
        env: { ...programEnv(), GIT_TERMINAL_PROMPT: '0', ...(isRead(args) && { GIT_OPTIONAL_LOCKS: '0' }), ...o.env }
      },
      (err, stdout, stderr) => {
        const code = (err as (NodeJS.ErrnoException & { code?: number | string }) | null)?.code
        const isShort = o.isWhole && stderr.trim() !== ''
        if (!isShort && (!err || (typeof code === 'number' && o.alsoFine?.includes(code)))) {
          resolve(stdout)
          return
        }
        const exitCode = typeof code === 'number' ? code : null
        reject(new GitError(`git ${args.join(' ')} failed: ${stderr.trim() || err?.message}`, stderr, exitCode, code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'))
      }
    )
    if (o.input !== undefined) {
      // git may stop before it has read everything; its exit code says why.
      child.stdin?.on('error', () => undefined)
      child.stdin?.end(o.input)
    }
  })
}

/** The sha256 of all that git writes, byte for byte and however long it is. Rejects when git fails, and when the time is up. */
export function sha256Of(cwd: string, args: string[], o: { env?: NodeJS.ProcessEnv; timeoutMs: number }): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', [...NO_PROGRAM, ...args], { cwd, timeout: Math.max(1, Math.ceil(o.timeoutMs)), env: { ...programEnv(), GIT_TERMINAL_PROMPT: '0', ...o.env }, stdio: ['ignore', 'pipe', 'ignore'] })
    const hash = createHash('sha256')
    child.stdout.on('data', (piece: Buffer) => hash.update(piece))
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve(hash.digest('hex')) : reject(new GitError(`git ${args.join(' ')} failed`, '', code))))
  })
}
