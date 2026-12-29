// The search in all of Slack or Jira, as the window shows it. It outlasts the list and the panel, as it takes half a minute, but not the
// window: nothing of it is written down.
import { create } from 'zustand'
import type { OutsideResult, OutsideSource, OutsideWays } from '@shared/outsideSearch'
import type { SlackScope } from '@shared/settings'
import { errorMessage, getApi } from '../api'
import { useUi } from '../store'

export interface LastSearch {
  source: OutsideSource
  /** What stood in the field. */
  typed: string
  startedAt: number
  /** What the user let the app read of Slack then. */
  scope: SlackScope | undefined
  /** The Jira site that main named before the click. */
  site?: string
  /** Absent while it runs. */
  result?: OutsideResult
}

export interface OutsideState {
  /** Whether each can be searched, and how. Null until main has said it. */
  ways: OutsideWays | null
  /** The one that runs, or the last one until it is cleared. */
  last: LastSearch | null
  /** The panel with it is on screen. */
  isShown: boolean
}

export const outsideStore = create<OutsideState>()(() => ({ ways: null, last: null, isShown: false }))

/** A search is on its way. */
export const isSearching = (s: OutsideState): boolean => s.last !== null && !s.last.result

export const OUTSIDE_NAME: Record<OutsideSource, string> = { slack: 'Slack', jira: 'Jira' }

export async function loadWays(): Promise<void> {
  try {
    outsideStore.setState({ ways: await getApi().search.ways() })
  } catch {
    // Without an answer the lines stay as they are, and main decides at the click.
  }
}

/** One search. Only a click or an Enter of the user on the line that says what it takes may call this. */
export async function searchOutside(source: OutsideSource, typed: string): Promise<void> {
  const way = outsideStore.getState().ways?.[source]
  const site = way?.ok ? way.site : undefined
  const last: LastSearch = { source, typed, startedAt: Date.now(), scope: useUi.getState().settings?.slackScope, ...(site !== undefined && { site }) }
  outsideStore.setState({ last, isShown: true })
  const result = await getApi()
    .search.run(source, typed)
    .catch((e: unknown): OutsideResult => ({ ok: false, reason: errorMessage(e) }))
  // Cleared meanwhile, or another one has its place.
  if (outsideStore.getState().last !== last) return
  if (!result.ok && result.isStopped) clearOutside()
  else outsideStore.setState({ last: { ...last, result } })
}

export const showOutside = (isShown: boolean): void => outsideStore.setState({ isShown })
export const clearOutside = (): void => outsideStore.setState({ last: null, isShown: false })

const hits = (n: number): string => (n === 1 ? '1 hit' : `${n} hits`)

/** What there is to say of it, for a screen reader and for the button in the field. */
export function outsideWords({ source, result }: LastSearch): string {
  const all = `all of ${OUTSIDE_NAME[source]}`
  if (!result) return `Searching ${all}`
  return `All of ${OUTSIDE_NAME[source]}: ${result.ok ? hits(result.hits.length) : result.reason}`
}
