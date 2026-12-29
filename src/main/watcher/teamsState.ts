// What the Teams checks remember across restarts, in <appData>/teams-state.json. A file of its own: watcher-state.json loses what an
// older version of the app does not know, and a Teams check in the watcher's log would move the window of Slack. Without this file
// the next check reads the last 24 hours once more.
import { readFile } from 'node:fs/promises'
import * as z from 'zod'
import { UnreadableFileError, unlessMissing, writeAtomic } from '../store/files'
import { DAY_MS } from './checkPrompt'
import { isToolName, MAX_KEPT_TOOLS, type WatcherState } from './watcherState'
import type { KeptTries } from './teamsTries'
import { isTeamsWhy } from './teamsWhy'
import type { Stretch, Trouble } from './windows'

/** With what was read with something missing: see teamsTries.ts. */
export interface KeptTeams extends KeptTries {
  /** The tools that Claude Code showed to a Teams check, the latest at the end. */
  tools: string[]
  /** When the last check began, whatever came of it. */
  beganAt?: number
  /** Start of the last one that read all of its time. */
  readAt?: number
  /** Where the next window begins, what was read before its turn, and what could not be read: see windows.ts. */
  start?: number
  ahead: Stretch[]
  trouble?: Trouble
  /** The user had Teams turned off since the last check. */
  wasOff?: boolean
}

export interface TeamsState {
  read(): Promise<KeptTeams>
  /** Changes these fields. Rejects, and writes nothing, over a file that cannot be read. */
  save(part: Partial<KeptTeams>): Promise<void>
}

const time = z.number().positive()
const count = z.number().int().min(0).max(1000)
const optional = <T extends z.ZodType>(of: T) => of.optional().catch(undefined)
const stretch = { from: time, to: time }
const stateSchema = z.object({
  tools: z.array(z.string().catch('')).catch([]),
  beganAt: optional(time),
  readAt: optional(time),
  start: optional(time),
  ahead: z.array(z.object(stretch).refine((s) => s.from < s.to)).max(50).catch([]),
  tried: optional(z.array(z.object(stretch).refine((s) => s.from < s.to)).max(50)),
  // A newer version may know other reasons.
  missing: optional(z.array(z.object({ ...stretch, whys: z.array(z.unknown()).transform((all) => all.filter(isTeamsWhy)) }).refine((s) => s.from < s.to)).max(50)),
  trouble: optional(z.object({ misses: count, missedUntil: z.number().min(0), span: time.max(DAY_MS), heavyUntil: z.number().min(0), unanswered: count })),
  wasOff: optional(z.boolean())
})

export function createTeamsState(file: string): TeamsState {
  /** One at a time, so that two changes at once do not lose each other. */
  let queue: Promise<unknown> = Promise.resolve()
  function inTurn<T>(run: () => Promise<T>): Promise<T> {
    const next = queue.then(run)
    queue = next.catch(() => undefined)
    return next
  }

  /** The file as it is, also with fields of a newer version. */
  async function load(): Promise<object> {
    const text = await unlessMissing('teams-state.json', () => readFile(file, 'utf8'))
    try {
      const json: unknown = JSON.parse(text ?? '{}')
      if (typeof json === 'object' && json !== null && !Array.isArray(json)) return json
    } catch {
      // Below.
    }
    throw new UnreadableFileError('teams-state.json is damaged')
  }

  return {
    read: () =>
      inTurn(async () => {
        const { tools, ...others } = stateSchema.parse(await load().catch(() => ({})))
        const known = Object.fromEntries(Object.entries(others).filter(([, v]) => v !== undefined)) as Omit<KeptTeams, 'tools'>
        return { tools: tools.filter(isToolName).slice(-MAX_KEPT_TOOLS), ...known }
      }),
    save: (part) => inTurn(async () => writeAtomic(file, { ...(await load()), ...part }))
  }
}

/** The tools that Claude Code has shown to any check, the latest at the end. What a Teams check saw stays in its own file. */
export function createKnownTools(watcher: Pick<WatcherState, 'read'>, teams: TeamsState): { known(): Promise<string[]>; saw(tools: string[]): Promise<void> } {
  return {
    async known() {
      const [{ tools: others }, { tools: own }] = await Promise.all([watcher.read(), teams.read()])
      return [...others.filter((t) => !own.includes(t)), ...own]
    },
    async saw(tools) {
      const { tools: own } = await teams.read()
      const shown = [...new Set(tools.filter(isToolName))]
      await teams.save({ tools: [...own.filter((t) => !shown.includes(t)), ...shown].slice(-MAX_KEPT_TOOLS) })
    }
  }
}
