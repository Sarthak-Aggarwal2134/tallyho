// The Watcher tab's log: the last runs in memory, and every finished run appended to <appData>/watcher-log.jsonl.
import { readFile } from 'node:fs/promises'
import * as z from 'zod'
import { isUnknownForm, TOLD_FROM } from '@shared/checkWays'
import type { WatcherRun } from '@shared/ipc'
import { writeText } from '../store/files'
import { movesWindow } from './runner'

export const LOG_MEMORY_RUNS = 20
export const LOG_FILE_LINES = 500
const DAY_MS = 24 * 60 * 60_000

const leftOutMessages = z.object({ messages: z.number(), names: z.array(z.string()) }).optional().catch(undefined)
const connectorList = z.array(z.enum(['slack', 'jira'])).optional()
// A field that is not named here is lost on a restart: whether a run read Slack, and up to where, must be.
const runSchema = z.object({
  id: z.string(),
  startedAt: z.number(),
  durationMs: z.number().optional(),
  outcome: z.enum(['running', 'success', 'ok-with-denials', 'failed', 'timeout', 'cancelled']),
  tools: z.array(z.string()),
  slackItems: z.number(),
  jiraTickets: z.number(),
  result: z.string().optional(),
  error: z.string().optional(),
  warning: z.string().optional(),
  denied: z.array(z.string()).optional(),
  connectors: z
    .object({ slack: z.boolean(), jira: z.boolean(), loading: connectorList, signedOut: connectorList, notAllowed: z.string().optional(), notAllowedThread: z.string().optional(), publicOnly: z.string().optional(), noPublicSearch: z.string().optional() })
    .optional(),
  slackRead: z.boolean().optional(),
  slackError: z.string().optional(),
  readUpTo: z.number().optional(),
  jiraSynced: z.boolean().optional(),
  lookedBack: z.boolean().optional(),
  way: z.object({ slack: z.string().max(200).optional(), jira: z.string().max(200).optional() }).optional().catch(undefined),
  refusedModel: z.string().max(200).optional().catch(undefined),
  reportFailed: z.boolean().optional(),
  leftOut: z.number().optional(),
  fromApps: leftOutMessages,
  byHand: leftOutMessages,
  closed: z.array(z.string()).optional().catch(undefined)
})

export interface RunLog {
  /** Reads the last runs back from the file; call once at launch. */
  load(): Promise<void>
  /** Adds a run, or replaces the record with the same id. Finished runs are also appended to the file. */
  record(run: WatcherRun): void
  /** Newest first. */
  list(): WatcherRun[]
  onChange(cb: (runs: WatcherRun[]) => void): () => void
  /** Resolves when every write so far has reached the file. */
  settled(): Promise<void>
  /** Where the newest check that finished and read Slack stopped, from the whole file and this run (M12): the next window begins there. */
  lastSuccessAt(): number | undefined
  /** Start of the newest check whose Jira list was taken. */
  lastJiraSyncAt(): number | undefined
  /** Whose answers the app could not read twice or more in the day up to `now`. More checks than the panel shows run in a day. */
  copies(now: number): Array<'slack' | 'jira'>
  /**
   * When the last check began, whatever came of it; `saved` is what watcher-state.json says, which also knows of one that was cut
   * off. Undefined while no check has ended by itself: the very first one is not kept waiting. A time later than `now` is of a clock
   * that was ahead, and says nothing; with no other one it is now.
   */
  lastBeganAt(saved: number | undefined, now: number): number | undefined
}

/** A run of version 1.1 does not say whether its list was taken: it was, if there was one and the run finished. */
const syncedJira = (r: WatcherRun): boolean => r.jiraSynced ?? (r.slackRead === undefined && movesWindow(r) && r.jiraTickets > 0)

function parseRun(line: string): WatcherRun | undefined {
  try {
    return runSchema.safeParse(JSON.parse(line)).data
  } catch {
    // a torn line
    return undefined
  }
}

/** The last 500 lines. The newest one that moved the window stays, whatever its age, or a restart would forget where to go on. */
function trimmed(lines: string[]): string[] {
  const kept = lines.slice(-LOG_FILE_LINES)
  const moves = (line: string): boolean => {
    const run = parseRun(line)
    return run !== undefined && movesWindow(run)
  }
  if (kept.length === lines.length || kept.findLast(moves) !== undefined) return kept
  const newest = lines.findLast(moves)
  return newest === undefined ? kept : [newest, ...kept.slice(1)]
}

export function createRunLog(o: { file: string; onError?(err: unknown): void }): RunLog {
  let runs: WatcherRun[] = []
  let lastSuccess: number | undefined
  let lastJiraSync: number | undefined
  let hasEnded = false
  let copied: Array<{ of: 'slack' | 'jira'; at: number }> = []
  const note = (r: WatcherRun): void => {
    // The newest line decides, not the latest time: a clock that was wrong once must not hold the window in the future.
    if (movesWindow(r)) lastSuccess = r.readUpTo ?? r.startedAt
    if (syncedJira(r)) lastJiraSync = Math.max(lastJiraSync ?? 0, r.startedAt)
    if (r.outcome !== 'running' && r.outcome !== 'cancelled') hasEnded = true
    for (const of of ['slack', 'jira'] as const) if (isUnknownForm(r.way?.[of])) copied = [...copied, { of, at: r.startedAt }].slice(-LOG_FILE_LINES)
  }
  const listeners = new Set<(runs: WatcherRun[]) => void>()
  let writes: Promise<void> = Promise.resolve()

  const emit = (): void => {
    const copy = [...runs]
    for (const cb of [...listeners]) {
      try {
        cb(copy)
      } catch {
        // a broken listener must not stop the log
      }
    }
  }

  async function readLines(): Promise<string[]> {
    try {
      return (await readFile(o.file, 'utf8')).split('\n').filter((l) => l.trim() !== '')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw e
    }
  }

  /** Rewrites the file with the last 500 lines, through a temporary file so a crash never leaves half a log. */
  async function append(run: WatcherRun): Promise<void> {
    const lines = trimmed([...(await readLines()), JSON.stringify(run)])
    await writeText(o.file, `${lines.join('\n')}\n`)
  }

  return {
    async load() {
      const lines = await readLines().catch((e: unknown) => (o.onError?.(e), []))
      // The whole file: the newest check that read Slack may be older than the last 20 runs.
      const all = lines.map(parseRun).filter((r) => r !== undefined)
      all.forEach(note)
      const loaded = all.filter((r) => r.outcome !== 'running').slice(-LOG_MEMORY_RUNS).reverse()
      const known = new Set(runs.map((r) => r.id))
      runs = [...runs, ...loaded.filter((r) => !known.has(r.id))].slice(0, LOG_MEMORY_RUNS)
      emit()
    },

    record(run) {
      note(run)
      const at = runs.findIndex((r) => r.id === run.id)
      if (at === -1) runs = [run, ...runs].slice(0, LOG_MEMORY_RUNS)
      else runs = runs.map((r, i) => (i === at ? run : r))
      emit()
      if (run.outcome === 'running') return
      writes = writes.then(() => append(run)).catch((e: unknown) => o.onError?.(e))
    },

    list: () => [...runs],

    onChange(cb) {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    },

    settled: () => writes,

    lastSuccessAt: () => lastSuccess,

    lastJiraSyncAt: () => lastJiraSync,

    copies: (now) => (['slack', 'jira'] as const).filter((of) => copied.filter((c) => c.of === of && c.at > now - DAY_MS && c.at <= now).length >= TOLD_FROM),

    lastBeganAt(saved, now) {
      const past = [saved, runs[0]?.startedAt].filter((at) => at !== undefined && at <= now) as number[]
      return !hasEnded ? undefined : past.length === 0 ? now : Math.max(...past)
    }
  }
}
