// The state of a walk over the window (spec §5.12), shared by App (which shows the card), the guide, the card about what is new and
// Settings → About. A walk is the tour, or one feature of the guide. It is kept apart from the app's store: it only
// points at the screen and changes nothing in it but `onboarding.tourSeen`.
import { useEffect, useMemo, useState } from 'react'
import { create } from 'zustand'
import { WATCHER_TICKET_ID } from '@shared/ticket'
import { getApi } from '../api'
import { saveSettings } from '../settings/saveSettings'
import { useUi } from '../store'
import type { Feature } from './features'
import { newSince, shouldAutoStart, TOUR_VERSION, type Step } from './tourSteps'
import { WAY } from './way'

export type Walk = 'tour' | 'one'

interface TourState {
  open: boolean
  walk: Walk
  /** What it goes through. */
  steps: Step[]
  /** The step shown, from 0. */
  step: number
  /** The tour has started by itself in this launch, so it never does again before the next. */
  autoStarted: boolean
}

/** Exported for tests, which reset it between cases. */
export const tourStore = create<TourState>()(() => ({ open: false, walk: 'tour', steps: WAY, step: 0, autoStarted: false }))

/**
 * Saves `onboarding.tourSeen` alone (saveSettings), as the layout and theme switches save theirs, so every other field
 * stays as it is. A guide already seen saves nothing, and a lower number is never saved. A failed save is put back: at worst it
 * shows once more at the next launch.
 */
function markSeen(): void {
  const current = useUi.getState().settings
  if (!current || current.onboarding.tourSeen >= TOUR_VERSION) return
  saveSettings({ onboarding: { tourSeen: TOUR_VERSION } }).catch(() => undefined)
}

/** What is new was looked at. Who has seen no guide yet still gets the tour. */
export function newsSeen(): void {
  if (newNow().length > 0) markSeen()
}

/** What is new to this user now. */
const newNow = (): Feature[] => newSince(useUi.getState().settings?.onboarding.tourSeen ?? 0)
/** The same, for what shows it: the array is a new one only when the number changes. */
export function useNews(): Feature[] {
  const seen = useUi((s) => s.settings?.onboarding.tourSeen ?? 0)
  return useMemo(() => newSince(seen), [seen])
}

/** Ends the walk, wherever it is. */
export function closeWalk(): void {
  const { walk } = tourStore.getState()
  tourStore.setState({ open: false, walk: 'tour', steps: WAY, step: 0 })
  // The short tour has only some of what is new: who has seen an older guide is still told of the rest.
  if (walk === 'tour' && newNow().length === 0) markSeen()
}

const start = (walk: Walk, steps: Step[]): void => tourStore.setState({ open: true, walk, steps, step: 0 })

const actions = {
  start: (): void => start('tour', WAY),
  /** Shows where one feature is. */
  showOne: (feature: Feature): void => start('one', [feature]),
  /** On to the next step; nothing on the last one, where Done finishes. */
  next: (): void => tourStore.setState((s) => ({ step: Math.min(s.steps.length - 1, s.step + 1) })),
  back: (): void => tourStore.setState((s) => ({ step: Math.max(0, s.step - 1) })),
  skip: closeWalk,
  finish: closeWalk
}
export const { showOne } = actions

export interface Tour {
  open: boolean
  walk: Walk
  steps: Step[]
  step: number
  start(): void
  next(): void
  back(): void
  /** Closes the tour and saves it as seen. */
  skip(): void
  /** Done on the last step: closes the tour and saves it as seen. */
  finish(): void
}

export function useTour(): Tour {
  const { open, walk, steps, step } = tourStore()
  return { open, walk, steps, step, ...actions }
}

/** The tour shows, or will start by itself as soon as it can: whatever else wants to be asked comes after it. */
export function useTourIsNext(): boolean {
  const { open, autoStarted } = tourStore()
  const settings = useUi((s) => s.settings)
  const hasTicket = useUi((s) => Object.keys(s.tickets).some((id) => id !== WATCHER_TICKET_ID))
  // Before the settings are there nobody knows.
  return open || settings === null || (!autoStarted && shouldAutoStart(settings, settings.repos.length > 0 || hasTicket, false))
}

/** Whether this is a smoke, end-to-end or screenshot run, where nothing shows by itself. Null until main has said it; no answer counts as one. */
export function useTestRun(): boolean | null {
  const [testRun, setTestRun] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    getApi()
      .system.testRun()
      .then(
        (yes) => live && setTestRun(yes),
        () => live && setTestRun(true)
      )
    return () => {
      live = false
    }
  }, [])
  return testRun
}

/**
 * Starts the tour by itself, once, the first time the main view shows with a repo or a ticket to somebody who
 * has seen no guide. `ready`: App's main view is showing (the tickets view, not the welcome) and no dialog of App's own is
 * open. Main says whether this is a smoke, end-to-end or screenshot run; until it has, or if it cannot, the tour waits.
 */
export function useTourAutoStart(ready: boolean): void {
  const settings = useUi((s) => s.settings)
  const hasTicket = useUi((s) => Object.keys(s.tickets).some((id) => id !== WATCHER_TICKET_ID))
  const testRun = useTestRun()

  useEffect(() => {
    if (!ready || settings === null || testRun === null) return
    const { open, autoStarted } = tourStore.getState()
    // Another dialog (one App does not know of) keeps the focus it has; the tour waits for the next chance.
    if (open || autoStarted || document.querySelector('[aria-modal="true"]')) return
    if (!shouldAutoStart(settings, settings.repos.length > 0 || hasTicket, testRun)) return
    actions.start()
    tourStore.setState({ autoStarted: true })
  }, [ready, settings, hasTicket, testRun])
}
