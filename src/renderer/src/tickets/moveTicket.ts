// The window's side of the folders that the user has made: main keeps them, and tells of each change.
import { create } from 'zustand'
import type { FolderTarget, OwnFolder } from '@shared/folders'
import type { Refusal, TdApi } from '@shared/ipc'
import { errorMessage, getApi } from '../api'
import { say } from '../notices/noticeStore'
import { useUi, type UiState } from '../store'
import { standingOf } from './folders'

export function listenForFolders(api: Pick<TdApi, 'folders'>): () => void {
  const { setOwnFolders } = useUi.getState()
  let isTold = false
  const off = api.folders.onChanged((all) => {
    isTold = true
    setOwnFolders(all)
  })
  // What was told meanwhile is newer.
  api.folders
    .list()
    .then((all) => !isTold && setOwnFolders(all))
    .catch(() => undefined)
  return off
}

/** What main answers, or why it did not do it. */
async function ask<T extends object>(work: () => Promise<T | Refusal>): Promise<T | { reason: string }> {
  try {
    const r = await work()
    return 'refused' in r ? { reason: r.refused } : (r as T)
  } catch (err) {
    return { reason: errorMessage(err) }
  }
}

/** The name of the folder that a ticket stands in now, for words about it. */
export function nameOfFolder({ tickets, ownFolders }: Pick<UiState, 'tickets' | 'ownFolders'>, ticketId: string): string | undefined {
  const { places, titles } = standingOf(tickets, ownFolders)
  return titles.get(places.get(ticketId)?.folder ?? '')
}

/**
 * Puts a ticket, or its whole conversation (`all`), into a folder, or takes it out. Gives why it did not go, or undefined. Whoever makes
 * their first folder is taken to the list in folders, or they would not see what they have made.
 */
export async function moveTicket(ticketId: string, to: FolderTarget, all = false): Promise<string | undefined> {
  const isFirst = to !== null && 'name' in to && useUi.getState().ownFolders.length === 0
  const r = await ask(() => getApi().folders.put(ticketId, to, all))
  if ('reason' in r) return r.reason
  const ui = useUi.getState()
  ui.setOwnFolders(r.folders)
  ui.upsertTicket(r.ticket)
  if (isFirst) ui.setListView('folders')
  const name = nameOfFolder(useUi.getState(), ticketId)
  const out = name === undefined ? 'Taken out of its folder' : all ? `All of its conversation is taken out. This ticket stays in ${name}` : `Now in ${name}`
  say([to === null ? out : `Moved to ${name ?? 'a folder'}`])
  return undefined
}

const take = (r: readonly OwnFolder[] | { reason: string }): string | undefined => {
  if ('reason' in r) return r.reason
  useUi.getState().setOwnFolders(r)
  return undefined
}
/** Gives why it did not go, or undefined. */
export const renameFolder = async (id: string, name: string): Promise<string | undefined> => take(await ask(() => getApi().folders.rename(id, name)))

/** What stands over the list about folders (FolderNews.tsx), in two lines: neither takes the place of the other. */
export interface FolderNewsLines {
  /** The folder that was deleted last, while there is a way back. Another deletion has another number. */
  deleted?: { id: string; name: string; n: number } | undefined
  /** Why something did not go since; a later one takes its place. */
  problem?: string | undefined
}
const folderNews = create<FolderNewsLines>(() => ({}))
export const useFolderNews = (): FolderNewsLines => folderNews()
const tellProblem = (problem: string): void => folderNews.setState({ problem })
/** One of the lines, or both. */
export const putAwayNews = (line?: keyof FolderNewsLines): void => folderNews.setState(line === undefined ? { deleted: undefined, problem: undefined } : { [line]: undefined })

let deletions = 0
/** Asks nothing, as it takes no ticket along: the line has the way back. Only another folder that is gone takes that away. */
export async function deleteFolder(folder: { id: string; name: string }): Promise<void> {
  const problem = take(await ask(() => getApi().folders.remove(folder.id)))
  if (problem !== undefined) return tellProblem(`“${folder.name}” was not deleted: ${problem}`)
  folderNews.setState({ deleted: { ...folder, n: ++deletions }, problem: undefined })
}

/** Gives the id of the folder that is back; undefined when it is not, and then a line says why and the way back stays. */
export async function undoDelete(): Promise<string | undefined> {
  const { deleted } = folderNews.getState()
  if (!deleted) return undefined
  const problem = take(await ask(() => getApi().folders.putBack(deleted.id)))
  if (problem !== undefined) return void tellProblem(`“${deleted.name}” is not back: ${problem}`)
  // Another one may have been deleted meanwhile: its way back stays.
  if (folderNews.getState().deleted?.n === deleted.n) putAwayNews()
  say([`${deleted.name} is back`])
  return deleted.id
}

/** For a row that was dropped on a heading, which has no place of its own to say why it did not go. */
export async function dropTicket(ticketId: string, folder: string): Promise<void> {
  const problem = await moveTicket(ticketId, { folder })
  if (problem !== undefined) tellProblem(`${useUi.getState().tickets[ticketId]?.key ?? 'The ticket'} was not moved: ${problem}`)
}
