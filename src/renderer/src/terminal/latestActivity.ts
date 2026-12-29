import { describeActivity } from '@shared/agents'
import { clip } from '@shared/text'
import type { TdEvent } from '@shared/events'
import { deriveStatus, type TicketStatus } from '@shared/status'
import { statusWords } from '../util/statusWords'

/** Long enough for a path or a short command; the bar ellipsises whatever does not fit. */
const MAX_ACTIVITY = 160

/**
 * The collapsed terminal's line (spec §5.0): the status in words, then the newest tool call as `describeActivity` words it,
 * e.g. "Working · Edit src/payments/webhook.ts". Calls that say nothing about the work (`describeActivity` gives null)
 * are skipped. Null before the session has made a tool call. Commands can span lines; the bar shows one. `isDone` as in statusWords().
 */
export function latestActivityLine(events: readonly TdEvent[], status: TicketStatus = deriveStatus(events), isDone = false): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]
    if (e?.kind !== 'tool-start') continue
    const activity = describeActivity(e.tool, e.input)
    if (activity === null) continue
    return `${statusWords(status, events, isDone)} · ${clip(activity.replace(/\s+/g, ' ').trim(), MAX_ACTIVITY)}`
  }
  return null
}
