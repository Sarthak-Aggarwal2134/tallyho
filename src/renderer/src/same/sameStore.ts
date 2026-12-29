// What main tells of tickets that change one file. Main looks, and this only keeps the last word on each ticket.
import { useEffect } from 'react'
import { create } from 'zustand'
import type { TdApi } from '@shared/ipc'
import { linesWords, type SameFile } from '@shared/sameFile'
import { hasOwnFolder, type Ticket } from '@shared/ticket'
import { getApi } from '../api'

const sameStore = create<Record<string, SameFile>>(() => ({}))
/** For tests: as after a start of the app. */
export const resetSame = (): void => sameStore.setState({}, true)

const put = (known: SameFile): void => sameStore.setState({ [known.ticketId]: known })
export const listenForSame = (api: Pick<TdApi, 'sameFile'>): (() => void) => api.sameFile.onChanged(put)
/** For the list of the app, whose page can begin anew while main knows of some. */
export async function loadSame(api: Pick<TdApi, 'sameFile'>): Promise<void> {
  const all = await api.sameFile.list().catch(() => [])
  // What was told meanwhile is newer.
  for (const known of all) if (sameStore.getState()[known.ticketId] === undefined) put(known)
}
/** Main tells a window that shows the terminal alone nothing of the page. */
export const forgetSame = (ticketId: string): void => sameStore.setState((s) => Object.fromEntries(Object.entries(s).filter(([id]) => id !== ticketId)), true)

const NONE: SameFile['others'] = []
export const useSame = (ticketId: string): SameFile['others'] => sameStore((s) => s[ticketId]?.others) ?? NONE

/** Who steps through the list with the arrow keys opens none of these. */
const ON_SCREEN_MS = 300
/** Main looks again once the ticket has been open for a moment, and when it has a folder to work in, or another one, or is open again after it was done. */
export function useSameLook(ticket: Ticket | undefined): void {
  const id = ticket?.id
  const folder = ticket && !ticket.done && hasOwnFolder(ticket) ? ticket.worktreePath : undefined
  useEffect(() => {
    if (id === undefined || folder === undefined) return
    const timer = setTimeout(() => getApi().sameFile.look(id), ON_SCREEN_MS)
    return () => clearTimeout(timer)
  }, [id, folder])
}

/** For a file of the ticket: "SHOP-198 also changes it, on the same lines." for each that does. Nothing for one that is this ticket's alone. */
export function useSameWords(ticketId: string): ReadonlyMap<string, string> {
  const others = useSame(ticketId)
  const words = new Map<string, string>()
  for (const { key, files } of others) for (const { path, lines } of files) words.set(path, `${words.has(path) ? `${words.get(path)!} ` : ''}${key} also changes it${linesWords(lines)}.`)
  return words
}
