// Main's side of the process that reads code: one for the app. It starts with the first question, gets one question after another, and ends when
// one takes too long, when nobody asked for some minutes, and with the app.
import { type ChildProcess, fork } from 'node:child_process'
import type { Question, Questions } from './answers'
import type { Asked, Said, Setup } from './process'

export interface IndexClient {
  ask<Q extends Question>(question: Q, ask: Questions[Q]['ask']): Promise<Questions[Q]['answer']>
  close(): Promise<void>
}

/** Room for the facts of some 20,000 files. Past it the process ends, and says so to whoever asked. */
const MEMORY_MB = 2_048
/**
 * `--liftoff-only`: V8 compiles the large functions of the grammars twice, and never gives back what the second time takes: up to 100 MB in Electron,
 * and 500 in Node 25. A first reading takes a quarter longer without it. The index is a process of Node (Electron starts itself as one), as these
 * flags have no effect on Electron's `utilityProcess`, nor in a thread. `--stack-size`: code can lie deep.
 */
const FLAGS = ['--liftoff-only', '--expose-gc', '--optimize-for-size', '--max-semi-space-size=4', '--stack-size=3900']
/** The first reading of a very large repo on a busy Mac. */
const TIMEOUT_MS = 180_000
/** A folder that took too long, or too much, is not tried again for so long: each try would cost as much as the last one. */
const REST_MS = 10 * 60_000
/** A file that breaks a grammar costs a new start each. So many in one folder. */
const MAX_AVOIDED = 20
/** Nobody asked for so long: the memory is given back. */
const IDLE_MS = 5 * 60_000

const NO_ROOM = 'This folder has more code than the index has memory for.'

/** All that the process and the git below it need: where programs and settings are, the language, and the temporary folder. No token and no key. */
const NEEDED = /^(?:PATH|HOME|LANG|LANGUAGE|LC_\w+|TMPDIR|TMP|TEMP)$/
const envOf = (all: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({ ...Object.fromEntries(Object.entries(all).filter(([name]) => NEEDED.test(name))), ELECTRON_RUN_AS_NODE: '1' })

interface Waiting {
  asked: Asked
  /** The process was ended from outside while it worked on this. */
  wasEnded?: true
  resolve(value: unknown): void
  reject(e: Error): void
}

export function createIndexClient(o: { processFile: string; grammars: readonly string[]; timeoutMs?: number; idleMs?: number; restMs?: number; memoryMb?: number }): IndexClient {
  let child: ChildProcess | undefined
  let next = 0
  let isClosed = false
  let timer: NodeJS.Timeout | undefined
  /** The first is the one that is being worked on. */
  const queue: Waiting[] = []
  /** By folder: contents that a grammar broke on, by git's name for them. */
  const avoid = new Map<string, Set<string>>()
  /** By folder: why it is left alone, and until when. */
  const resting = new Map<string, { until: number; why: string }>()

  const end = async (): Promise<void> => {
    const old = child
    child = undefined
    clearTimeout(timer)
    if (!old || old.exitCode !== null || old.signalCode !== null) return
    const gone = new Promise((resolve) => old.once('exit', resolve))
    // It can be in the middle of something that never ends.
    old.kill('SIGKILL')
    await gone
  }

  const answered = (settle: (w: Waiting) => void): void => {
    clearTimeout(timer)
    const first = queue.shift()
    if (first) settle(first)
    turn()
  }
  /** The question fails, and what comes after it gets a process that is not worn out. */
  const giveUp = (why: string, isForGood: boolean): void => {
    const dir = queue[0]?.asked.ask.dir
    void end()
    if (isForGood && dir !== undefined) resting.set(dir, { until: Date.now() + (o.restMs ?? REST_MS), why })
    answered((w) => w.reject(new Error(why)))
  }

  /** Somebody ended it, or the system did: that says nothing of the folder, and another one gets the question. When it happens again with the same one, it does. */
  const isTriedAgain = (): boolean => {
    const [first] = queue
    if (!first || first.wasEnded) return false
    first.wasEnded = true
    void end().then(turn)
    return true
  }

  const start = (): ChildProcess => {
    const setup: Setup = { grammars: o.grammars, avoid: [...avoid.values()].flatMap((blobs) => [...blobs]) }
    const own = fork(o.processFile, [JSON.stringify(setup)], {
      execArgv: [...FLAGS, `--max-old-space-size=${o.memoryMb ?? MEMORY_MB}`],
      env: envOf(process.env),
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc']
    })
    // The app can end while it works, and it ends with the app.
    own.unref()
    own.channel?.unref()
    own.on('message', (said: Said) => {
      if (child !== own) return
      if ('broke' in said) {
        const { dir } = queue[0]!.asked.ask
        const own = avoid.get(dir) ?? new Set()
        avoid.set(dir, own.add(said.broke))
        if (own.size > MAX_AVOIDED) giveUp('Too many files of this folder cannot be read.', true)
        else void end().then(turn)
      } else if ('full' in said) giveUp(NO_ROOM, true)
      else if (said.id === queue[0]?.asked.id) answered((w) => ('error' in said ? w.reject(new Error(said.error)) : w.resolve(said.answer)))
    })
    own.on('error', () => {
      // It can be gone already when the next question comes, before that is known here.
      if (child === own && !isTriedAgain()) giveUp('The code index stopped.', false)
    })
    own.on('exit', (_, signal) => {
      if (child !== own) return
      // V8 ends a process so when there was no room left for a single step.
      const isFull = signal === 'SIGABRT' || signal === 'SIGTRAP'
      if (signal !== null && !isFull && isTriedAgain()) return
      giveUp(isFull ? NO_ROOM : 'The code index stopped.', signal !== null)
    })
    return own
  }

  /** The next question; or without one, the end after a while. */
  const turn = (): void => {
    clearTimeout(timer)
    const [first] = queue
    if (!first) {
      if (child) timer = setTimeout(() => void end(), o.idleMs ?? IDLE_MS)
    } else {
      const rest = resting.get(first.asked.ask.dir)
      if (rest && rest.until > Date.now()) {
        answered((w) => w.reject(new Error(rest.why)))
        return
      }
      child ??= start()
      timer = setTimeout(() => giveUp('Reading the code took too long and was stopped.', true), o.timeoutMs ?? TIMEOUT_MS)
      child.send(first.asked)
    }
    timer?.unref()
  }

  return {
    ask<Q extends Question>(question: Q, ask: Questions[Q]['ask']) {
      return new Promise<Questions[Q]['answer']>((resolve, reject) => {
        if (isClosed) {
          reject(new Error('The app is closing.'))
          return
        }
        queue.push({ asked: { id: next++, question, ask }, resolve: resolve as (value: unknown) => void, reject })
        if (queue.length === 1) turn()
      })
    },
    async close() {
      isClosed = true
      for (const { reject } of queue.splice(0)) reject(new Error('The app is closing.'))
      await end()
    }
  }
}
