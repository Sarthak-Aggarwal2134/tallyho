// The process that reads code. Main asks it (`client.ts`), one question after another, and is never busy with it. It is a process and not a
// thread, as only the end of a process gives back all that WebAssembly took.
import { getHeapStatistics } from 'node:v8'
import { answer, type Question, type Questions } from './answers'
import { Indexer } from './indexer'
import { forgetKept } from './read/flatTree'
import { createReader, ReaderCrash } from './read/reader'

export interface Asked {
  id: number
  question: Question
  ask: Questions[Question]['ask']
}
/** `broke`: the content that a grammar broke on. `full`: there is no room for more. This process is of no use after either. */
export type Said = { id: number; answer: unknown } | { id: number; error: string } | { broke: string } | { full: true }
/** What it is started with, as its only argument. */
export interface Setup {
  grammars: readonly string[]
  /** Contents that broke a grammar before, by git's name for them. */
  avoid: readonly string[]
}

const { grammars, avoid } = JSON.parse(process.argv[2] ?? '{}') as Setup
const say = (said: Said): void => void process.send?.(said)
/**
 * Started with `--expose-gc`: what reading and linking took is given back at once, and to the system. `last-resort` does that: the usual way keeps
 * the room for later, which was 100 MB of 200 for the app's own repo.
 */
const collect = (globalThis as { gc?: (o: object) => void }).gc
const gc = (): void => collect?.({ type: 'major', execution: 'sync', flavor: 'last-resort' })

// The app is gone, however it ended.
process.on('disconnect', () => process.exit())
const app = process.ppid

class Full extends Error {}
/** A process that runs out of memory is ended by the system, with a report as of a crash. So it stops by itself before that. */
const FULL = 0.9
/** Asked between two files, as nothing else is heard while it works. */
const isFine = (): void => {
  if (process.ppid !== app) process.exit()
  const isShort = (): boolean => {
    const { used_heap_size, heap_size_limit } = getHeapStatistics()
    return used_heap_size > FULL * heap_size_limit
  }
  if (!isShort()) return
  gc()
  if (isShort()) throw new Full()
}

const indexer = createReader(grammars).then((reader) => new Indexer(reader, { avoid: new Set(avoid), betweenFiles: isFine }))
// Said to whoever asks, and not to nobody.
indexer.catch(() => undefined)

let last: Promise<unknown> = Promise.resolve()
process.on('message', ({ id, question, ask }: Asked) => {
  last = last.then(async () => {
    try {
      const own = await indexer
      say({ id, answer: await answer(own, question, ask) })
      if (own.took.linked > 0) {
        forgetKept()
        gc()
      }
    } catch (e) {
      if (e instanceof Full) say({ full: true })
      else if (e instanceof ReaderCrash && e.blob !== undefined) say({ broke: e.blob })
      else say({ id, error: e instanceof Error ? e.message : String(e) })
    }
  })
})
