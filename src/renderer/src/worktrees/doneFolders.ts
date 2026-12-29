// What main tells of the folders of tickets that were just marked done. Main has all of it; this only keeps its last word on each ticket.
import { create } from 'zustand'
import type { DoneFolder } from '@shared/doneFolder'
import type { TdApi } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { say } from '../notices/noticeStore'
import { cameByItself } from '../popout/front'
import { useUi } from '../store'

export const useDoneFolders = create<Record<string, DoneFolder>>(() => ({}))
/** For tests: as after a start of the app. */
export const resetDoneFolders = (): void => useDoneFolders.setState({}, true)

function put(ticketId: string, state: DoneFolder | null): void {
  if (state) useDoneFolders.setState({ [ticketId]: state })
  else useDoneFolders.setState((all) => Object.fromEntries(Object.entries(all).filter(([id]) => id !== ticketId)), true)
}
/** `ticketId`: of a window that is for this one alone, with those that are joined to it. */
export function listenForDoneFolders(api: Pick<TdApi, 'doneFolder'>, ticketId?: string): () => void {
  /** What was told meanwhile is newer than the first answer. */
  const told = new Set<string>()
  const off = api.doneFolder.onChanged((id, state) => {
    told.add(id)
    put(id, state)
  })
  const first = ticketId === undefined ? api.doneFolder.list() : api.doneFolder.read(ticketId)
  void first
    .then((all) => {
      // This window may have heard something before it showed the page, and nothing since.
      for (const id of Object.keys(useDoneFolders.getState())) if (!told.has(id) && !all.some((x) => x.ticketId === id)) put(id, null)
      for (const x of all) if (!told.has(x.ticketId)) put(x.ticketId, x.state)
    })
    .catch(() => undefined)
  return off
}

/** Each of these gives what went wrong, or undefined. */
const tried = async (work: () => Promise<unknown>): Promise<string | undefined> => {
  try {
    await work()
    return undefined
  } catch (err) {
    return errorMessage(err)
  }
}
export const undoDone = (ticketId: string): Promise<string | undefined> =>
  tried(async () => {
    const ticket: Ticket = await getApi().doneFolder.undo(ticketId)
    useUi.getState().upsertTicket(ticket)
    say(['Reopened'])
  })
export const answerDone = async (ticketId: string, isYes: boolean): Promise<string | undefined> => (isYes && cameByItself() ? undefined : tried(() => getApi().doneFolder.answer(ticketId, isYes)))
export const putDoneAway = (ticketId: string): Promise<string | undefined> => tried(() => getApi().doneFolder.putAway(ticketId))
