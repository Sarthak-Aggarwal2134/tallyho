// Whether the guide is open, and how it leads into a walk and back.
import { flushSync } from 'react-dom'
import { create } from 'zustand'
import { useUi } from '../store'
import type { Feature } from './features'
import { newSince } from './tourSteps'
import { closeWalk, newsSeen, showOne } from './useTour'

interface GuideState {
  open: boolean
  /** What is typed in its filter. */
  typed: string
  /** The feature that was shown last: back in the guide, the keyboard is at its "Show me". */
  at: string | null
  /** What was new in this launch. It stays marked, though it counts as seen once somebody has looked. */
  news: string[]
  /** Only those are shown. */
  isOnlyNew: boolean
}

/** Exported for tests, which reset it between cases. */
export const guideStore = create<GuideState>()(() => ({ open: false, typed: '', at: null, news: [], isOnlyNew: false }))

export const newThings = (count: number): string => (count === 1 ? '1 new thing' : `${count} new things`)

/** Notes what is new now, before it counts as seen. */
function noteNews(): void {
  const news = newSince(useUi.getState().settings?.onboarding.tourSeen ?? 0).map((f) => f.id)
  if (news.length > 0) guideStore.setState({ news })
}

export function openGuide(): void {
  noteNews()
  guideStore.setState({ open: true, typed: '', at: null, isOnlyNew: false })
}

/** The guide at what is new. */
export function showNews(): void {
  openGuide()
  guideStore.setState({ isOnlyNew: true })
}

export function closeGuide(): void {
  guideStore.setState({ open: false })
  newsSeen()
}

/** The guide goes first and gives the keyboard back to where it was: from there the walk takes it, and gives it back there. */
function leaveFor(walk: () => void): void {
  flushSync(closeGuide)
  walk()
}

export function showFromGuide(feature: Feature): void {
  guideStore.setState({ at: feature.id })
  leaveFor(() => showOne(feature))
}

export const tourFromGuide = (start: () => void): void => leaveFor(start)

/** From the card of one feature back to its line, with what was typed there. */
export function backToGuide(): void {
  flushSync(closeWalk)
  guideStore.setState({ open: true })
}
