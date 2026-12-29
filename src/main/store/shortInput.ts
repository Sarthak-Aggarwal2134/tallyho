// What the app keeps of the input of a tool call. A call that writes a file has all of it, and the app needs none of that.
import { createHash } from 'node:crypto'
import { FILE_KEYS } from '@shared/agents'
import type { TdEvent } from '@shared/events'
import { lineToKeep } from '@shared/testing/command'
import { clip } from '@shared/text'

/** Longer texts are cut. */
const MAX_TEXT = 2000
/** As much as any screen shows of one: a helper's report (HelperDetail). */
const KEPT = 600

/** The hash tells two texts apart that begin alike: a question about a call is matched by its input (openQuestions.ts). */
const shortText = (s: string): string =>
  s.length <= MAX_TEXT ? s : `${clip(s, KEPT)}… [${s.length} characters, SHA-256 ${createHash('sha256').update(s).digest('hex')}]`

function shortValue(v: unknown): unknown {
  if (typeof v === 'string') return shortText(v)
  if (Array.isArray(v)) return v.map(shortValue)
  if (typeof v !== 'object' || v === null) return v
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shortValue(x)]))
}

const WHOLE = new Set<string>(FILE_KEYS)

/**
 * The event with every long text in its input cut, but for paths and search patterns, which the Agents tab names. A call and the
 * question about it are cut alike, so they stay equal. What the user and Claude write to each other is no input, and stays whole.
 */
export function withShortInput(e: TdEvent): TdEvent {
  if ((e.kind !== 'tool-start' && e.kind !== 'permission-request') || e.input === undefined) return e
  const command = e.kind === 'tool-start' && e.tool === 'Bash' ? e.input['command'] : undefined
  const line = typeof command === 'string' ? lineToKeep(command) : undefined
  return { ...e, input: Object.fromEntries(Object.entries(e.input).map(([k, v]) => [k, WHOLE.has(k) ? v : shortValue(v)])), ...(line !== undefined && { line }) }
}
