// What the Testing tab, its mark and the columns know of a ticket beside its log: the last look at the code, the plan and the ticks.
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { create } from 'zustand'
import type { TdEvent } from '@shared/events'
import type { Findings } from '@shared/exploration'
import type { TestingNotes } from '@shared/ipc'
import { judgeTesting, lastChangeAt, type Testing } from '@shared/testing/judge'
import type { CodeLook } from '@shared/testing/look'
import { getApi } from '../api'
import { useSummaryUpdates } from '../dashboard/useSummary'
import { selectRunning, useUi } from '../store'

export const LOOK_EVERY_MS = 10_000
const NO_EVENTS: TdEvent[] = []

interface TestingStore {
  /** Only of tickets whose code is being watched now: an older look says nothing. */
  looks: Record<string, CodeLook>
  notes: Record<string, TestingNotes>
}
export const useTestingStore = create<TestingStore>()(() => ({ looks: {}, notes: {} }))

export const setNotes = (id: string, notes: TestingNotes): void => useTestingStore.setState((s) => ({ notes: { ...s.notes, [id]: notes } }))
const NO_NOTES: TestingNotes = { plan: null, ticks: [], findings: null }

const setLook = (id: string, look: CodeLook | undefined): void =>
  useTestingStore.setState((s) => {
    const looks = { ...s.looks }
    if (look) looks[id] = look
    else delete looks[id]
    return { looks }
  })

const watched = new Map<string, { users: number; stop(): void }>()

/**
 * Looks at the code of a ticket as long as somebody shows something of it that needs that: at once, after each call that could
 * have changed the code and each turn, when the window comes back, and every 10 seconds. In a hidden window it rests, and what it
 * knew is forgotten.
 */
function watchCode(id: string): () => void {
  const known = watched.get(id)
  if (known) known.users++
  else watched.set(id, { users: 1, stop: startWatch(id) })
  return () => {
    const entry = watched.get(id)
    if (!entry || --entry.users > 0) return
    watched.delete(id)
    entry.stop()
  }
}

function startWatch(id: string): () => void {
  let isOver = false
  let isLooking = false
  let isAsked = false
  const isVisible = (): boolean => document.visibilityState === 'visible'
  const ask = (): void => {
    if (isOver || !isVisible()) return
    if (isLooking) return void (isAsked = true)
    isLooking = true
    isAsked = false
    getApi()
      .testing.look(id)
      .catch((): CodeLook => ({ at: Date.now(), problem: 'failed' }))
      .then((look) => {
        isLooking = false
        if (isOver || !isVisible()) return
        setLook(id, look)
        if (isAsked) ask()
      })
  }
  const onVisibility = (): void => (isVisible() ? ask() : setLook(id, undefined))
  const timer = setInterval(ask, LOOK_EVERY_MS)
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('focus', ask)
  const unsubscribe = useUi.subscribe((s, before) => {
    const events = s.events[id] ?? NO_EVENTS
    const old = before.events[id] ?? NO_EVENTS
    if (events === old) return
    if (lastChangeAt(events) > lastChangeAt(old) || events[events.length - 1]?.kind === 'turn-stop') ask()
  })
  ask()
  return () => {
    isOver = true
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('focus', ask)
    unsubscribe()
    setLook(id, undefined)
  }
}

/** What Claude has written down, read again each time it writes. With the switch in Settings off it is none, whatever was written before. */
function useNotes(ticketId: string): TestingNotes {
  const isStarted = useUi((s) => s.tickets[ticketId]?.sessionId !== undefined)
  const isOn = useUi((s) => s.settings?.claudeNotes) !== false
  const written = useSummaryUpdates(ticketId)
  const notes = useTestingStore((s) => s.notes[ticketId])
  useEffect(() => {
    if (!isStarted || !isOn) return
    let isOver = false
    const read = async (): Promise<void> => {
      const next = await getApi().testing.read(ticketId)
      if (!isOver) setNotes(ticketId, next)
    }
    // Without them the tab shows what the app saw, which is never more than the truth.
    read().catch(() => undefined)
    return () => {
      isOver = true
    }
  }, [ticketId, isStarted, isOn, written])
  return (isOn && notes) || NO_NOTES
}

/** What `useTesting` has read of Claude's findings; null without any. */
export function useFindings(ticketId: string): Findings | null {
  const isOn = useUi((s) => s.settings?.claudeNotes) !== false
  return useTestingStore((s) => (isOn ? s.notes[ticketId]?.findings : undefined)) ?? null
}

const onVisibility = (changed: () => void): (() => void) => {
  document.addEventListener('visibilitychange', changed)
  return () => document.removeEventListener('visibilitychange', changed)
}

/**
 * What the judge says of a ticket's steps. It goes through the whole log at each event, so it rests where nobody sees what it says: without
 * `isShown`, and in a hidden window. There it says once more what is left without a look, which is never green.
 */
function useJudged(ticketId: string, isShown: boolean): Testing {
  const now = useUi((s) => (isShown ? s.events[ticketId] : undefined)) ?? NO_EVENTS
  const isVisible = useSyncExternalStore(onVisibility, () => document.visibilityState === 'visible')
  /** The log as it was when the window was hidden. */
  const [atHiding, setAtHiding] = useState<{ ticketId: string; events: TdEvent[] } | null>(null)
  if (isVisible ? atHiding !== null : atHiding?.ticketId !== ticketId) setAtHiding(isVisible ? null : { ticketId, events: now })
  const events = isVisible ? now : (atHiding?.events ?? now)
  const isAlive = useUi((s) => selectRunning(s, ticketId)) === true
  const folder = useUi((s) => s.tickets[ticketId]?.worktreePath)
  const look = useTestingStore((s) => (isVisible ? s.looks[ticketId] : undefined))
  const { plan, ticks } = useNotes(ticketId)
  return useMemo(
    () => judgeTesting({ events, plan: isShown ? plan : null, ticks, look, isAlive, ...(folder !== undefined && { folder }) }),
    [events, plan, ticks, look, isAlive, folder, isShown]
  )
}

/** The states of a ticket's steps, kept true while it is on screen. */
export function useTesting(ticketId: string, isShown = true): Testing {
  const testing = useJudged(ticketId, isShown)
  const { needsLook } = testing
  useEffect(() => (needsLook ? watchCode(ticketId) : undefined), [ticketId, needsLook])
  return testing
}

/** The same for a place that starts no look at the code, as that runs git: the page of a folder. So it is never green there, but for a look that somebody else has asked for. */
export const useTestingAtRest = (ticketId: string): Testing => useJudged(ticketId, true)
