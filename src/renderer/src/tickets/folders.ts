// The list "In folders": the folders in their order, their rows, and what of a closed one stays in sight. Pure. In which folder a ticket
// stands says `whereTicketsStand()` in shared/folders.ts, for the list and the page of a folder alike.
import { keyOf, whereTicketsStand, type OwnFolder, type Place, type Standing } from '@shared/folders'
import { isWaiting } from '@shared/slackThread'
import type { TicketStatus } from '@shared/status'
import type { Ticket } from '@shared/ticket'
import { rowTime } from '../util/time'
import { groupOf, type TicketGroups } from './searchTickets'

/** A heading in the list: a group's, a folder's, or that of the done tickets in a folder. A folder goes by the key of its epic, or by the id of one that the user has made. */
export type FolderId = `folder:${string}`
export type FolderDoneId = `folder-done:${string}`
export type HeadingId = keyof TicketGroups | FolderId | FolderDoneId
export const folderId = (key: string): FolderId => `folder:${key}`
export const folderDoneId = (key: string): FolderDoneId => `folder-done:${key}`

/** Worked out once for each state of the tickets: the list is drawn again for each event of a session, and each notice asks too. */
const known = new WeakMap<Record<string, Ticket>, { own: readonly OwnFolder[]; standing: Standing }>()
export function standingOf(tickets: Record<string, Ticket>, own: readonly OwnFolder[]): Standing {
  const found = known.get(tickets)
  if (found?.own === own) return found.standing
  const standing = whereTicketsStand(Object.values(tickets), own)
  known.set(tickets, { own, standing })
  return standing
}

/** What a closed folder never hides: Claude asks in it, or somebody waits for a reply. That Claude has finished is only counted. */
export const staysInSight = (t: Ticket, status?: TicketStatus): boolean => !t.done && (groupOf(t, status) === 'needsYou' || isWaiting(t))

/** In the order of the list, as `Map.groupBy` does it, which the app's TypeScript does not know yet. */
function grouped<T, K>(list: readonly T[], by: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>()
  for (const item of list) {
    const key = by(item)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}

export interface FolderRow {
  ticket: Ticket
  /** The key of the task that it stands under, one step in. */
  under?: string
}
export interface Folder {
  /** Of an epic; else the id of a folder that the user has made. */
  key: string
  /** The user has made it: it stays, whatever is in it. */
  isOwn: boolean
  /** That of an epic is text of others, as the tickets have it. Without one that is known the key is the name. */
  title: string
  /** All that are not done, as they stand in the open folder. */
  rows: FolderRow[]
  /** Those of them that stay when it is closed. */
  inSight: FolderRow[]
  done: Ticket[]
}

/** The ticket is the epic of this folder. One from Slack never is, whatever key the app gave it. */
const isEpicOf = (folder: string, t: Ticket): boolean => t.source !== 'slack' && keyOf(t) === folder

/** The rows with each subtask below its task, one step in however deep it is. One whose task is not among them stands by itself. */
function nested(list: readonly Ticket[], folder: string, places: ReadonlyMap<string, Place>): FolderRow[] {
  const byId = new Map(list.map((t) => [t.id, t]))
  const below = grouped(
    list.map((ticket) => ({ ticket, above: places.get(ticket.id)?.above.find((id) => byId.has(id)) })),
    (r) => r.above
  )
  const rowsFrom = ({ ticket, above }: { ticket: Ticket; above: string | undefined }): FolderRow[] => [
    { ticket, ...(above !== undefined && { under: byId.get(above)!.key }) },
    ...(below.get(ticket.id) ?? []).flatMap(rowsFrom)
  ]
  const isFolder = (r: { ticket: Ticket }): boolean => isEpicOf(folder, r.ticket)
  return (below.get(undefined) ?? []).toSorted((a, b) => Number(isFolder(b)) - Number(isFolder(a))).flatMap(rowsFrom)
}

/**
 * The tickets of the list in their folders, and those that have none. `list`: those that the filters let through, the newest first,
 * which is also the order of the folders. Where each belongs goes by all `tickets`, so no filter moves one into another folder. An epic
 * with nothing but done tickets is no folder any more.
 *
 * A folder of the user's own stays, also with nothing in it: then it stands where its making has its time. Only one whose tickets a
 * filter hides goes with them.
 */
export function inFolders(list: readonly Ticket[], tickets: Record<string, Ticket>, status: Record<string, TicketStatus>, own: readonly OwnFolder[]): { folders: Folder[]; rest: Ticket[] } {
  const { places, titles } = standingOf(tickets, own)
  const byFolder = grouped(list, (t) => places.get(t.id)?.folder)
  const ownIds = new Set(own.map((f) => f.id))
  const folders: Array<{ folder: Folder; at: number }> = []
  const rest = new Set(byFolder.get(undefined))
  for (const [key, all] of byFolder) {
    if (key === undefined) continue
    const open = all.filter((t) => !t.done)
    const isOwn = ownIds.has(key)
    if (open.length === 0 && !isOwn) {
      all.forEach((t) => rest.add(t))
      continue
    }
    const inSight = open.filter((t) => staysInSight(t, status[t.id]))
    folders.push({ folder: { key, isOwn, title: titles.get(key) ?? key, rows: nested(open, key, places), inSight: nested(inSight, key, places), done: all.filter((t) => t.done) }, at: rowTime(all[0]!).at })
  }
  const used = new Set([...places.values()].map((p) => p.folder))
  for (const f of own) if (!used.has(f.id)) folders.push({ folder: { key: f.id, isOwn: true, title: f.name, rows: [], inSight: [], done: [] }, at: f.madeAt })
  // The order of the list stands where two have the same time.
  return { folders: folders.toSorted((a, b) => b.at - a.at).map((f) => f.folder), rest: list.filter((t) => rest.has(t)) }
}

/** A heading and the rows that are drawn below it, as they stand in the list. */
export interface Block {
  heading: HeadingId
  rows: string[]
}
export function blocksOf(folders: readonly Folder[], openHeadings: Record<string, true>): Block[] {
  return folders.flatMap((f): Block[] => {
    const [heading, doneHeading] = [folderId(f.key), folderDoneId(f.key)]
    const isOpen = heading in openHeadings
    const block = { heading, rows: (isOpen ? f.rows : f.inSight).map((r) => r.ticket.id) }
    return isOpen && f.done.length > 0 ? [block, { heading: doneHeading, rows: doneHeading in openHeadings ? f.done.map((t) => t.id) : [] }] : [block]
  })
}

/** The heading of each ticket, by its id: where it leads to when its row cannot be seen. That of the done ones is only in an open folder. */
export function headingsOf(folders: readonly Folder[], groups: TicketGroups, openHeadings: Record<string, true>): Map<string, HeadingId> {
  const headings = new Map<string, HeadingId>()
  for (const f of folders) {
    const heading = folderId(f.key)
    for (const { ticket } of f.rows) headings.set(ticket.id, heading)
    for (const t of f.done) headings.set(t.id, heading in openHeadings ? folderDoneId(f.key) : heading)
  }
  for (const key of Object.keys(groups) as Array<keyof TicketGroups>) for (const t of groups[key]) headings.set(t.id, key)
  return headings
}

/** Of the list as it stands, the tickets in which Claude asks, and those in which somebody waits. One can be both. */
export function needsOf(folders: readonly Folder[], groups: TicketGroups, status: Record<string, TicketStatus>): { asks: Ticket[]; waits: Ticket[] } {
  const inOrder = [...folders.flatMap((f) => f.inSight.map((r) => r.ticket)), ...Object.values(groups).flat()]
  return { asks: inOrder.filter((t) => groupOf(t, status[t.id]) === 'needsYou'), waits: inOrder.filter(isWaiting) }
}

/**
 * How many open tickets are in folders, and in how many epics and folders of the user's own, once two of them share an epic or one is in a
 * folder that the user has made; else null. An epic that is a ticket here is in none.
 */
export function sharedEpics(folders: readonly Folder[]): { tickets: number; epics: number; own: number } | null {
  const counts = folders.map((f) => ({ isOwn: f.isOwn, n: f.rows.filter((r) => !isEpicOf(f.key, r.ticket)).length })).filter(({ n }) => n > 0)
  if (!counts.some(({ n, isOwn }) => isOwn || n > 1)) return null
  const own = counts.filter((c) => c.isOwn).length
  return { tickets: counts.reduce((sum, { n }) => sum + n, 0), epics: counts.length - own, own }
}

/** The folder of a ticket, or undefined: none, or an epic with nothing but done tickets, which stand in "Done". */
export function folderOf(tickets: Record<string, Ticket>, id: string, own: readonly OwnFolder[]): string | undefined {
  const { places } = standingOf(tickets, own)
  const folder = places.get(id)?.folder
  if (folder === undefined || !tickets[id]?.done || own.some((f) => f.id === folder)) return folder
  return [...places].some(([other, p]) => p.folder === folder && tickets[other]?.done === false) ? folder : undefined
}

/**
 * What the heading counts: of an open folder all that is in it, of a closed one what is not in sight, "3 more, 1 working, 2 done". It
 * counts the tickets of the list alone. A folder of the user's own can be empty, or have only done ones.
 */
export function countWords(folder: Folder, isOpen: boolean, status: Record<string, TicketStatus>): string {
  if (folder.rows.length === 0) return folder.done.length === 0 ? 'Empty' : `${folder.done.length} done`
  const seen = new Set(isOpen ? [] : folder.inSight.map((r) => r.ticket.id))
  const counted = folder.rows.filter((r) => !seen.has(r.ticket.id))
  const inGroup = (group: keyof TicketGroups): number => counted.filter(({ ticket }) => groupOf(ticket, status[ticket.id]) === group).length
  const [working, yourTurn] = [inGroup('working'), inGroup('yourTurn')]
  const open = seen.size === 0 ? `${counted.length} open` : counted.length > 0 ? `${counted.length} more` : `${seen.size} open`
  return [open, working > 0 && `${working} working`, yourTurn > 0 && `${yourTurn} your turn`, !isOpen && folder.done.length > 0 && `${folder.done.length} done`].filter(Boolean).join(', ')
}
