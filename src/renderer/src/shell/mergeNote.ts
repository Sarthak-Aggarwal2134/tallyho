import { MERGED_NOTICE } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'
import { shownFor, type UiState } from '../store'

/** Main names the tickets after this sentence, by their keys, and then the folder with the copy (mergeDuplicates.ts). */
const NOTHING_LOST = 'Nothing was deleted.'

export interface MergeNote {
  /** How many were merged, and that nothing is lost. */
  text: string
  /** Each ticket that took others in, and those. In main's order. */
  homes: Array<{ home: Ticket; from: Ticket[] }>
}

/** The short form of main's notice about merged tickets. Undefined for any other: that is shown as it is. */
export function mergeNote(notice: string, s: Pick<UiState, 'tickets' | 'merged'>): MergeNote | undefined {
  const at = notice.indexOf(NOTHING_LOST)
  if (!notice.startsWith(MERGED_NOTICE) || at < 0) return undefined
  const end = at + NOTHING_LOST.length
  // Only merged tickets are looked up, and none that is only joined to another one, so a home among the words is not one of them, nor is one merged in an earlier launch.
  const byKey = new Map(Object.values(s.merged).flatMap((t) => (t.mergedInto === undefined ? [] : [[t.key, t] as const])))
  const homes = new Map<string, MergeNote['homes'][number]>()
  for (const word of new Set(notice.slice(end).split(/[\s,.]+/))) {
    const t = byKey.get(word)
    const home = t && s.tickets[shownFor(s, t.id) ?? '']
    if (home) homes.set(home.id, { home, from: [...(homes.get(home.id)?.from ?? []), t] })
  }
  return { text: notice.slice(0, end), homes: [...homes.values()] }
}
