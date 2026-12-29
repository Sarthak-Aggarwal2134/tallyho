// The meetings as main tells of them, and the few things that somebody can press. In a store of its own: only the strip, its list and
// their part of Settings read it. Main has the addresses; the window names a meeting by its id.
import { create } from 'zustand'
import type { TdApi } from '@shared/ipc'
import type { MeetingPage, MeetingsFrom, MeetingsView } from '@shared/meetings'
import { errorMessage, getApi } from '../api'

const meetingsStore = create<{ view: MeetingsView | null }>(() => ({ view: null }))

/** Null until main has answered. */
export const useMeetings = (): MeetingsView | null => meetingsStore((s) => s.view)
/** For tests: as after a start of the app. */
export const setMeetings = (view: MeetingsView | null): void => meetingsStore.setState({ view })

/** Whether the strip was there when the app was last open: kept by the window alone, as main's answer comes only after the first drawing. */
const SHOWN = 'td.meetingsShown'
export const wasShown = (): boolean => {
  try {
    return localStorage.getItem(SHOWN) === '1'
  } catch {
    return false
  }
}
export function noteShown(isShown: boolean): void {
  try {
    if (isShown) localStorage.setItem(SHOWN, '1')
    else localStorage.removeItem(SHOWN)
  } catch {
    // Then the page moves down once at the next start.
  }
}

const listeners = new Set<(text: string, isError: boolean) => void>()
/** What came of a press, for the window to say: the strip has one line, and may be gone by then. */
export function onMeetingNews(cb: (text: string, isError: boolean) => void): () => void {
  listeners.add(cb)
  return () => void listeners.delete(cb)
}
export const tellOfMeetings = (text: string, isError = true): void => listeners.forEach((cb) => cb(text, isError))

/** The answer to `read` is worked out when it is sent, so it is never older than what was told before it came; and it alone has looked at the ways. */
export function listenForMeetings(api: Pick<TdApi, 'meetings'>): () => void {
  const off = api.meetings.onChanged(setMeetings)
  api.meetings.read().then(setMeetings, () => undefined)
  return off
}

/** Of Settings: whether a way can be chosen may be another thing by now. */
export async function lookAtWays(): Promise<void> {
  try {
    setMeetings(await getApi().meetings.read())
  } catch {
    // What is known stays: Settings is a page of many other things.
  }
}

export async function chooseWay(from: MeetingsFrom): Promise<boolean> {
  const answer = await getApi().meetings.use(from).catch((err: unknown) => ({ ok: false as const, reason: errorMessage(err) }))
  if (!answer.ok) tellOfMeetings(answer.reason)
  return answer.ok
}

export const readAgain = (): void => void getApi().meetings.again().catch((err: unknown) => tellOfMeetings(errorMessage(err)))

export async function openMeeting(id: string): Promise<void> {
  const answer = await getApi().meetings.open(id).catch((err: unknown) => ({ ok: false as const, reason: errorMessage(err) }))
  if (!answer.ok) tellOfMeetings(answer.reason)
}

export const leadTo = (page: MeetingPage): void => void getApi().meetings.goTo(page).catch((err: unknown) => tellOfMeetings(errorMessage(err)))
