// What the dialog "Move to folder" offers, in its order: Enter takes the first. Pure.
import { chatOf, chatWords, cleanFolderName, folderNamed, folderNameProblem, folderOfChat, keyOf, whereTicketsStand, withFolder, type FolderTarget, type OwnFolder } from '@shared/folders'
import type { Ticket } from '@shared/ticket'
import { standingOf } from './folders'

export interface MoveOption {
  /** Its own among these. */
  id: string
  label: string
  /** The key of an epic. */
  key?: string
  /** What it does beside that, or why it cannot be taken (`isOff`). */
  note?: string
  isOff?: true
  /** What main is asked for; undefined when the ticket is there already. */
  goes?: { to: FolderTarget; all: boolean }
}

/** The name begins with what was typed, or has all of its words. The whole name goes first of all. */
function rankOf(typed: string, ...names: string[]): number {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean)
  const all = names.map((n) => n.toLowerCase())
  if (!words.every((w) => all.some((n) => n.includes(w)))) return -1
  return all.includes(typed.toLowerCase()) ? 0 : all.some((n) => n.startsWith(typed.toLowerCase())) ? 1 : 2
}
const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })

/**
 * The folders of the user's own, then the epics that are here, then a new one with the name that was typed, and last the way out of the
 * folder that the user has put it into. Where it stands already comes after the others and goes nowhere. What would leave it where it is is
 * not offered: an epic itself, or a way out to the same folder. `all`: the whole conversation goes, so there are no epics.
 */
export function moveOptions(ticket: Ticket, { tickets, own, typed, all }: { tickets: Record<string, Ticket>; own: readonly OwnFolder[]; typed: string; all: boolean }): MoveOption[] {
  const { places, titles, epics } = standingOf(tickets, own)
  const place = places.get(ticket.id)
  const chat = chatOf(ticket)
  const chatFolder = chat && folderOfChat(own, chat)
  const here = all ? chatFolder?.id : place?.folder
  const name = cleanFolderName(typed)
  /** Where it would stand with this choice, or with none. */
  const wouldStand = (choice: string | undefined): string | undefined =>
    whereTicketsStand(Object.values({ ...tickets, [ticket.id]: withFolder(ticket, choice) }), own).places.get(ticket.id)?.folder
  const isTarget = (key: string): boolean => key !== keyOf(ticket) || key === here || wouldStand(key) === key

  const offered = [
    ...own.map((f) => ({ id: f.id, name: f.name, rank: rankOf(name, f.name) })).sort(byName),
    ...(all ? [] : epics.filter(isTarget).map((key) => ({ id: key, name: titles.get(key) ?? key, key, rank: rankOf(name, titles.get(key) ?? key, key) })).sort(byName))
  ]
    .filter((o) => o.rank >= 0)
    // The own ones stay before the epics, but for one that has the very name.
    .sort((a, b) => Number(b.rank === 0) - Number(a.rank === 0) || Number('key' in a) - Number('key' in b) || a.rank - b.rank)
    .sort((a, b) => Number(a.id === here) - Number(b.id === here))
    .map(({ id, name: label, ...o }): MoveOption => ({
      id,
      label,
      ...('key' in o && o.key !== label && { key: o.key as string }),
      ...(id === here ? { note: all ? 'All of it is here already' : 'It is here already' } : { goes: { to: { folder: id }, all } })
    }))

  if (name !== '') {
    if (folderNamed(own, name)) return offered
    const problem = folderNameProblem(name, own)
    return [...offered, { id: 'new', label: `New folder “${name}”`, ...(problem === undefined ? { goes: { to: { name }, all } } : { note: problem, isOff: true }) }]
  }
  // What the user has put somewhere can be taken out: the ticket, or all of its conversation.
  const isAll = all || place?.by === 'conversation'
  const from = isAll ? chatFolder?.name : place?.by === 'choice' && wouldStand(undefined) !== place.folder ? titles.get(place.folder) : undefined
  if (from === undefined) return offered
  const what = isAll && chat ? `${chatWords(chat).replace('All', 'Take all')} out of` : 'Take out of'
  return [...offered, { id: 'out', label: `${what} ${from}`, note: isAll ? 'Its tickets go back to where they belong by themselves, but for those that you have put somewhere by hand' : 'It goes back to where it belongs by itself', goes: { to: null, all: isAll } }]
}

/** How many more open tickets a move of the whole conversation takes along, and how many stay where the user has put them. */
export function chatTickets(ticket: Ticket, tickets: Record<string, Ticket>, own: readonly OwnFolder[]): { go: number; stay: number } {
  const chat = chatOf(ticket)
  const { places } = standingOf(tickets, own)
  const others = Object.values(tickets).filter((t) => {
    const its = t.id === ticket.id || t.done ? undefined : chatOf(t)
    return its !== undefined && its.app === chat?.app && its.id === chat.id
  })
  const stay = others.filter((t) => places.get(t.id)?.by === 'choice').length
  return { go: others.length - stay, stay }
}
