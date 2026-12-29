// The runs of Claude Code that the app itself has made, one line for each, in <appData>/app-usage.jsonl. A line is added after each run, and
// one that is damaged or of a newer version is stepped over and stays.
import { appendFile, readFile } from 'node:fs/promises'
import * as z from 'zod'
import { appUsage, RUN_KINDS, type AppRun, type AppUsage } from '@shared/appUsage'
import { PRIVATE_FILE, unlessMissing, writeText } from '../store/files'

/** About a megabyte. A check every five minutes, day and night, with two runs each, makes some 4,000 lines in a week. */
export const MAX_LINES = 6000
/** So many more are let come before the file is written anew. */
const SLACK = 500

const n = z.number().int().min(0)
const runSchema = z.object({
  at: n,
  ms: n,
  kind: z.enum(RUN_KINDS),
  model: z.string().max(200).optional().catch(undefined),
  input: n,
  output: n,
  read: n,
  written: n,
  usd: z.number().min(0).optional().catch(undefined),
  end: z.enum(['done', 'ended', 'failed'])
})
function parsed(line: string): AppRun | undefined {
  try {
    return runSchema.safeParse(JSON.parse(line)).data
  } catch {
    return undefined
  }
}

export interface AppRuns {
  /** After a run. Nobody waits for it. */
  add(run: AppRun): void
  read(): Promise<AppUsage>
  settled(): Promise<void>
}

export function createAppRuns(o: { file: string; now(): number; onError(err: unknown): void }): AppRuns {
  let runs: AppRun[] = []
  /** The lines as they stand in the file. */
  let lines = 0
  /** Of the last line of the file, which was cut off: the next one must not stand behind it. */
  let gap = ''
  /** The file is there and cannot be read: it is left alone, and this start of the app counts for itself. */
  let isClosed = false

  const load = async (): Promise<void> => {
    try {
      const text = (await unlessMissing('app-usage.jsonl', () => readFile(o.file, 'utf8'))) ?? ''
      const all = text.split('\n').filter((l) => l.trim() !== '')
      gap = text === '' || text.endsWith('\n') ? '' : '\n'
      lines = all.length
      runs = all.flatMap((l) => parsed(l) ?? [])
    } catch (err) {
      isClosed = true
      o.onError(err)
    }
  }
  /** The newest lines. Not by their age: a clock that is ahead for a moment would take all of them. */
  async function shorten(): Promise<void> {
    const all = (await readFile(o.file, 'utf8')).split('\n').filter((l) => l.trim() !== '')
    const kept = all.slice(-MAX_LINES)
    await writeText(o.file, `${kept.join('\n')}\n`)
    lines = kept.length
    runs = kept.flatMap((l) => parsed(l) ?? [])
  }

  let queue: Promise<void> = load()
  const next = (fn: () => Promise<void>): void => void (queue = queue.then(fn).catch(o.onError))

  return {
    add: (run) =>
      next(async () => {
        runs.push(run)
        if (isClosed) return
        await appendFile(o.file, `${gap}${JSON.stringify(run)}\n`, { mode: PRIVATE_FILE })
        gap = ''
        if (++lines > MAX_LINES + SLACK) await shorten()
      }),
    read: () => queue.then(() => appUsage(runs, o.now())),
    settled: () => queue
  }
}
