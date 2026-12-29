// The commands that the app runs for the user and that can take minutes: such as a repo's setup command. Each one
// is a process group of its own, which ends with all that it has started: when it is cancelled, takes too long, or the app quits.
// Also a program that the app asks something over its input and output, such as `codex app-server` (usage/codex.ts).
import { spawn } from 'node:child_process'
import type { Readable, Writable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'

/**
 * Runs "$@", with a guard beside it that ends their group when the app is gone: killed or crashed, it can end nothing itself. The
 * system closes the app's side of the pipe then, and the guard reads its end. A line on it says that the command is over: what it
 * has left running on purpose stays.
 */
const GUARDED = '( (read -r _ <&3 || kill -KILL 0) >/dev/null 2>&1 & ); exec 3<&-; exec "$@"'

/** How long a group may tidy up after SIGTERM, and how long SIGKILL may take. A quit waits for both. */
const TERM_MS = 1000
const KILL_MS = 1000
const LOOK_MS = 20

export interface CommandEnd {
  /** Null when the app ended it, or when it could not be started. */
  code: number | null
  ended?: 'cancelled' | 'timeout'
  /** Why it could not be started. */
  error?: string
}

export interface Command {
  /** Settles once it is over, and never rejects. After a cancel or the timeout its group is gone then, or cannot be ended. */
  readonly done: Promise<CommandEnd>
  /** Ends it with all that it has started. */
  cancel(): void
  /** To the input of one that `isAsked`. Once that one is gone it goes nowhere. */
  write(text: string): void
}

const running = new Set<Command>()

export interface CommandOptions {
  file: string
  args: string[]
  cwd?: string
  env: NodeJS.ProcessEnv
  timeoutMs: number
  onOutput(text: string, from: 'stdout' | 'stderr'): void
  /** The app asks it something and wants nothing else of it: its input is open, and when it ends by itself nothing that it has started stays. */
  isAsked?: true
}

export function runCommand(o: CommandOptions): Command {
  // detached: a process group of its own.
  const child = spawn('/bin/sh', ['-c', GUARDED, 'sh', o.file, ...o.args], { cwd: o.cwd, env: o.env, detached: true, stdio: [o.isAsked ? 'pipe' : 'ignore', 'pipe', 'pipe', 'pipe'] })
  const [stdin, stdout, stderr, guard] = child.stdio as unknown as [Writable | null, Readable, Readable, Writable]
  let why: CommandEnd['ended']
  let isOver = false
  let settle: (end: CommandEnd) => void = () => undefined
  const done = new Promise<CommandEnd>((resolve) => (settle = resolve))

  const finish = (end: CommandEnd): void => {
    if (isOver) return
    isOver = true
    clearTimeout(timer)
    running.delete(command)
    settle(end)
  }
  /** False when there is nobody left in the group. */
  const signal = (s: NodeJS.Signals | 0): boolean => {
    if (child.pid === undefined) return false
    try {
      return process.kill(-child.pid, s)
    } catch {
      return false
    }
  }
  const isGoneIn = async (ms: number): Promise<boolean> => {
    for (let left = ms; signal(0); left -= LOOK_MS) {
      if (left <= 0) return false
      await sleep(LOOK_MS)
    }
    return true
  }
  const end = async (reason: NonNullable<CommandEnd['ended']>): Promise<void> => {
    if (isOver || why) return
    why = reason
    signal('SIGTERM')
    if (!(await isGoneIn(TERM_MS))) {
      signal('SIGKILL')
      await isGoneIn(KILL_MS)
    }
    finish({ code: null, ended: reason })
  }
  const command: Command = { done, cancel: () => void end('cancelled'), write: (text) => void stdin?.write(text) }
  const timer = setTimeout(() => void end('timeout'), o.timeoutMs)
  running.add(command)

  // Over when it has exited and nobody writes any more. Not `close`: that waits for the guard too, which waits for this.
  let open = 3
  let code: number | null = null
  const isOneLess = (): void => {
    if (--open > 0 || why) return
    // Without the line the guard ends what is left of the group.
    if (o.isAsked) guard.destroy()
    else guard.write('\n')
    finish({ code })
  }
  for (const [stream, from] of [[stdout, 'stdout'], [stderr, 'stderr']] as const) {
    stream.setEncoding('utf8')
    stream.on('data', (text: string) => o.onOutput(text, from))
    stream.on('close', isOneLess)
  }
  guard.on('error', () => undefined)
  // One that is gone reads no more, and that is no error of the app.
  stdin?.on('error', () => undefined)
  child.on('error', (e) => finish({ code: null, error: e.message }))
  child.on('exit', (c) => {
    code = c
    isOneLess()
  })
  return command
}

/** For a quit: ends every command that runs. Settles when they are gone; undefined when there is none. */
export function endCommands(): Promise<unknown> | undefined {
  if (running.size === 0) return undefined
  const all = [...running]
  for (const c of all) c.cancel()
  return Promise.all(all.map((c) => c.done))
}
