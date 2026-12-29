// The process of one side conversation: a `claude -p` that takes one message after the other. It is a process group of its own, and it
// always ends: with `end()`, by itself, and when the app is killed or crashes, for which a small guard stands beside it.
import { spawn } from 'node:child_process'
import { plainText } from '@shared/sanitize'
import { guardFor, killGroup } from '../claude/crashGuard'

/** After it has exited, or was killed: a stray child could hold its pipes open. */
const CLOSE_MS = 1000
/** A process that was killed and is not gone by then never will be, and nobody waits for it any longer. */
const KILL_MS = 5000
const SAID_CHARS = 2000
const MAX_LINE = 16 * 1024 * 1024

export interface SideEnd {
  code: number | null
  signal: NodeJS.Signals | null
  /** The last of what it wrote to stderr, on one line. */
  said: string
  /** It could not be started. */
  error?: string
}

export interface SideProcess {
  /** `id`: a UUID, by which the answer says what it belongs to. */
  ask(message: string, id: string): void
  /** Ends it with all that it has started. Nothing of it is heard any more but `onEnd`. Settles when it is gone; never rejects. */
  end(): Promise<void>
}

export interface SideProcessOptions {
  binary: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  onLine(line: string): void
  /** Once, however it ends. */
  onEnd(end: SideEnd): void
}

/** Throws when it cannot be spawned at all. */
export function startSide(o: SideProcessOptions): SideProcess {
  const child = spawn(o.binary, o.args, { cwd: o.cwd, env: o.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true })
  const callOff = guardFor(child.pid)
  let pending = ''
  let said = ''
  let isEnding = false
  let isOver = false
  /** How it went, once it has: only its pipes can still be open. */
  let exited: Pick<SideEnd, 'code' | 'signal'> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let settle = (): void => undefined
  const gone = new Promise<void>((resolve) => (settle = resolve))

  const finish = (end: Omit<SideEnd, 'said'>): void => {
    if (isOver) return
    isOver = true
    clearTimeout(timer)
    callOff()
    for (const s of [child.stdin, child.stdout, child.stderr]) s.destroy()
    pending = ''
    o.onEnd({ ...end, said: plainText(said) })
    settle()
  }

  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    let from = pending.length
    pending += chunk
    for (let at; !isEnding && (at = pending.indexOf('\n', from)) !== -1; from = 0) {
      const line = pending.slice(0, at)
      pending = pending.slice(at + 1)
      o.onLine(line)
    }
    // One runaway line is dropped rather than held in memory.
    if (isEnding || pending.length > MAX_LINE) pending = ''
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => (said = (said + chunk).slice(-SAID_CHARS)))
  // A message to a process that has just ended.
  child.stdin.on('error', () => undefined)
  child.on('error', (e) => {
    // With a process id it runs, and only a signal could not be sent.
    if (child.pid === undefined) finish({ code: null, signal: null, error: e.message })
  })
  child.on('exit', (code, signal) => {
    exited = { code, signal }
    // What it has started goes with it.
    killGroup(child)
    clearTimeout(timer)
    if (isEnding) finish({ code, signal })
    else timer = setTimeout(() => finish({ code, signal }), CLOSE_MS)
  })
  child.on('close', (code, signal) => finish({ code, signal }))

  return {
    ask(message, id) {
      if (isEnding || isOver) return
      child.stdin.write(`${JSON.stringify({ type: 'user', uuid: id, message: { role: 'user', content: message } })}\n`)
    },
    end() {
      if (isEnding || isOver) return gone
      isEnding = true
      // No second `exit` comes, and its number may be another's by now.
      if (exited) finish(exited)
      else {
        killGroup(child)
        timer = setTimeout(() => finish({ code: null, signal: 'SIGKILL' }), KILL_MS)
      }
      return gone
    }
  }
}
