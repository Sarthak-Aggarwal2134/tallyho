// Everybody's tasks under an epic, as the window shows them. A question outlasts the page, as it can take half a minute. What was found is main's
// until the app closes (src/main/search/outsideSearch.ts), so a window that is opened again has it too.
import { create } from 'zustand'
import type { EpicAsked, EpicLook, EpicResult } from '@shared/epicTasks'
import type { JiraVia } from '@shared/jiraMoves'
import type { OutsideWay } from '@shared/outsideSearch'
import { errorMessage, getApi } from '../api'

export interface EpicState {
  /** Whether and how it could be asked, as main said last. */
  way?: OutsideWay
  look: EpicLook | null
  /** Since when a question is on its way. */
  askedAt?: number
  /** Why the last one brought nothing. */
  problem?: string
}
/** By the key of the epic. */
export const epicStore = create<Partial<Record<string, EpicState>>>()(() => ({}))

/** A question about any epic is on its way: no search can begin meanwhile. */
export const isAnyAsked = (s: ReturnType<typeof epicStore.getState>): boolean => Object.values(s).some((e) => e?.askedAt !== undefined)

const put = (key: string, over: Partial<EpicState>): void => epicStore.setState((s) => ({ [key]: { ...(s[key] ?? { look: null }), ...over } }))

/**
 * What the app has of an epic already, and whether it could ask. Asks nobody and starts nothing, but with `again`, for a press: then Claude Code is
 * looked at anew. An answer that a question has overtaken takes nothing back.
 */
export async function lookAtEpic(key: string, again = false): Promise<void> {
  const failed = (e: unknown): EpicAsked => ({ way: { ok: false, reason: errorMessage(e) }, look: null })
  const { way, look } = await getApi().search.epicLook(key, again).catch(failed)
  const known = epicStore.getState()[key]?.look ?? null
  put(key, { way, look: look && look.at >= (known?.at ?? 0) ? look : known })
}

/** One question to Jira. Only the user's press on the button that says what it takes may call this. `via`: what that said. */
export async function askForTasks(key: string, via: JiraVia): Promise<void> {
  if (epicStore.getState()[key]?.askedAt !== undefined) return
  put(key, { askedAt: Date.now(), problem: undefined })
  const result = await getApi()
    .search.askEpic(key, via)
    .catch((e: unknown): EpicResult => ({ ok: false, reason: errorMessage(e) }))
  if (result.ok) return put(key, { askedAt: undefined, look: result.look })
  // Nothing was asked: why not stands there as long as it is so, and is no failure of a question.
  const { way } = result
  const isFailure = !result.isStopped && (way === undefined || way.ok)
  put(key, { askedAt: undefined, ...(way && { way }), ...(isFailure && { problem: result.reason }) })
}
