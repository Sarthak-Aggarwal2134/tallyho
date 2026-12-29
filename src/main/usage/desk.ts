// The desk for usage: it keeps the last answer of each provider in <appData>/usage.json, so that the rings are there after a start, and tells
// the window. Claude's numbers come by themselves (claude.ts); the others are asked when the card is opened, and now and then while
// somebody looks at the app. Nothing here can make a check fail or wait.
import { readFile } from 'node:fs/promises'
import * as z from 'zod'
import { PROVIDERS, type Provider, type ProviderUsage } from '@shared/usage'
import { UnreadableFileError, unlessMissing, writeAtomic } from '../store/files'
import { usedUpAt, withReading, type Known } from './pace'
import { FIRST_TIME, LAST_TIME, type UsageAnswer, type UsageReader, type UsageReading } from './reading'

/** Between two readings that nobody asked for. */
export const EVERY_MS = 10 * 60_000
/** Between two that somebody asked for by opening the card. */
export const AGAIN_MS = 60_000
/** While nobody uses the Mac: no event tells that somebody is back, so the desk looks. That starts nothing. */
export const LOOK_AGAIN_MS = 60_000

// Nobody can tell what is damaged from what a newer version has written. So one limit that is not as here is left as it stands in the
// file, and so is all of a provider whose list is not. Neither is shown. A field that is not known stays.
const time = z.number().min(FIRST_TIME).max(LAST_TIME)
const share = z.number().min(0).max(1)
const keptWindow = z.looseObject({
  name: z.string().min(1).max(60),
  left: share,
  at: time,
  isUsedUp: z.literal(true).optional(),
  resetsAt: time.optional(),
  lasts: z.number().positive().optional(),
  earlier: z.array(z.looseObject({ at: time, left: share })).default([])
})
const kept = z.looseObject({
  windows: z.array(z.unknown()),
  unnamed: z.number().int().positive().optional(),
  stopped: z.looseObject({ at: time, hasCredits: z.literal(true).optional() }).optional()
})
/** What this version writes, so that a field that is no longer told goes from the file too. */
const OWN_FIELDS = Object.keys(kept.shape)
const OWN_WINDOW_FIELDS = Object.keys(keptWindow.shape)

const windowsIn = (part: z.infer<typeof kept>): Array<z.infer<typeof keptWindow>> => part.windows.flatMap((w) => keptWindow.safeParse(w).data ?? [])
const without = (o: object, fields: string[]): object => Object.fromEntries(Object.entries(o).filter(([name]) => !fields.includes(name)))

/** What is known now, with all that the file holds beside it. */
function joined(before: z.infer<typeof kept>, now: Known): z.infer<typeof kept> {
  const old = windowsIn(before)
  const windows = now.windows.map((w) => ({ ...without(old.find((o) => o.name === w.name) ?? {}, OWN_WINDOW_FIELDS), ...w }))
  return { ...without(before, OWN_FIELDS), ...now, windows: [...windows, ...before.windows.filter((w) => !keptWindow.safeParse(w).success)] }
}

export interface UsageDesk {
  /** All providers, in their order. */
  read(): Promise<ProviderUsage[]>
  /** What a run of Claude Code has said. */
  heard(reading: UsageReading): void
  /** The card was opened: whoever can be asked is asked. */
  look(): void
  /** The app came to the front, or the screen was unlocked. */
  front(): void
  stop(): void
  /** When all that was heard so far is kept. */
  settled(): Promise<void>
}

export interface UsageDeskDeps {
  file: string
  readers: UsageReader[]
  /** `idle`: the app is in front, but nobody uses the Mac. */
  whoLooks(): 'somebody' | 'idle' | 'nobody'
  now(): number
  setTimer(fn: () => void, ms: number): () => void
  onChanged(all: ProviderUsage[]): void
  onError(err: unknown): void
}

export function createUsageDesk(d: UsageDeskDeps): UsageDesk {
  const known = new Map<Provider, Known>()
  /** What the last answer of a provider was, when it had no numbers. */
  const silent = new Map<Provider, { problem: string } | { missing: true }>()
  /** A file that could not be read is never replaced: the numbers are then there until the app is closed. */
  let file: Record<string, unknown> | undefined
  /** Of these it holds something in another shape, which is not replaced either. */
  const foreign = new Set<Provider>()
  let queue: Promise<unknown> = load()
  let askedAt: number | undefined
  let isAsking = false
  let isStopped = false
  let cancelTimer: (() => void) | undefined

  async function load(): Promise<void> {
    try {
      const text = await unlessMissing('usage.json', () => readFile(d.file, 'utf8'))
      let json: unknown
      try {
        json = JSON.parse(text ?? '{}')
      } catch {
        // Below.
      }
      if (typeof json !== 'object' || json === null || Array.isArray(json)) throw new UnreadableFileError('usage.json is damaged')
      file = json as Record<string, unknown>
      for (const provider of PROVIDERS) {
        if (!(provider in file)) continue
        const { data } = kept.safeParse(file[provider])
        if (data) known.set(provider, { windows: windowsIn(data), unnamed: data.unnamed, stopped: data.stopped })
        else {
          foreign.add(provider)
          d.onError(new UnreadableFileError(`What usage.json holds of "${provider}" is damaged or from a newer version of the app`))
        }
      }
    } catch (err) {
      d.onError(err)
    }
  }
  const inTurn = (run: () => void | Promise<void>): void => void (queue = queue.then(run).catch(d.onError))

  const view = (): ProviderUsage[] =>
    PROVIDERS.map((provider) => {
      const { windows, unnamed, stopped } = known.get(provider) ?? { windows: [] }
      const why = silent.get(provider)
      // Claude Code is what the app is made around, so whether it is there is said elsewhere.
      if (why && 'missing' in why) return { provider, isThere: false, windows: [] }
      const shown = windows.map((w) => {
        const end = usedUpAt(w)
        return { name: w.name, left: w.left, at: w.at, ...(w.isUsedUp && { isUsedUp: w.isUsedUp }), ...(w.resetsAt !== undefined && { resetsAt: w.resetsAt }), ...(w.lasts !== undefined && { lasts: w.lasts }), ...(end !== undefined && { usedUpAt: end }) }
      })
      return { provider, isThere: true, windows: shown, ...(unnamed !== undefined && { unnamed }), ...(stopped && { stopped: { at: stopped.at, ...(stopped.hasCredits && { hasCredits: stopped.hasCredits }) } }), ...(why && { problem: why.problem }) }
    })

  async function take(answer: UsageAnswer): Promise<void> {
    if ('problem' in answer || 'missing' in answer) silent.set(answer.provider, 'problem' in answer ? { problem: answer.problem } : { missing: true })
    else {
      silent.delete(answer.provider)
      known.set(answer.provider, withReading(known.get(answer.provider), answer))
    }
    d.onChanged(view())
    const now = known.get(answer.provider)
    if (file === undefined || now === undefined || 'problem' in answer || 'missing' in answer || foreign.has(answer.provider)) return
    file = { ...file, [answer.provider]: joined(kept.safeParse(file[answer.provider]).data ?? { windows: [] }, now) }
    await writeAtomic(d.file, file)
  }

  /** `gap`: not when the last time is no longer ago than that. */
  function ask(gap: number): void {
    // A clock that was set back does not hold it up.
    if (isStopped || isAsking || (askedAt !== undefined && Math.abs(d.now() - askedAt) < gap)) return
    isAsking = true
    askedAt = d.now()
    lookIn(EVERY_MS)
    void Promise.all(d.readers.map((r) => r.read().then((answer) => inTurn(() => take(answer)), d.onError))).finally(() => (isAsking = false))
  }

  function lookIn(ms: number): void {
    cancelTimer?.()
    cancelTimer = d.setTimer(() => {
      cancelTimer = undefined
      const who = d.whoLooks()
      if (who === 'somebody') ask(0)
      else if (who === 'idle') lookIn(LOOK_AGAIN_MS)
    }, ms)
  }

  /** Without a timer its time has come while nobody looked. With one the clock counts, as a timer stands still while the Mac sleeps. */
  function front(): void {
    if (d.whoLooks() === 'somebody') ask(cancelTimer ? EVERY_MS : 0)
    // Right after an unlock the screen can still be called locked. So it looks once more, also when the app is behind another.
    else if (!cancelTimer && !isStopped) lookIn(LOOK_AGAIN_MS)
  }

  return {
    read: () => queue.then(view),
    heard: (reading) => inTurn(() => take(reading)),
    look: () => ask(AGAIN_MS),
    front,
    stop() {
      isStopped = true
      cancelTimer?.()
    },
    settled: () => queue.then(() => undefined)
  }
}
