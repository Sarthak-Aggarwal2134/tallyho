// Where a ticket stands in the list "In folders", and the folders that the user has made. The list and the page of a folder both ask here,
// so that they never say two things. Pure. Who is whose parent is all that it goes by of Jira, never the type of an issue: an
// administrator can change the names of those.
import { othersIn } from './joined'
import { plainText } from './sanitize'
import { appOf, isDirectMessage } from './slackLink'
import { DIRECT_MESSAGE, slackAbout, threadOf } from './slackThread'
import type { Ticket } from './ticket'

/** A conversation of Slack or of Teams: a channel, a direct message or a chat, with all of its threads. */
export interface Chat {
  app: 'slack' | 'teams'
  id: string
  /** What it was called when it was put into a folder; empty when nobody knew. Text of others: only to be shown. */
  name: string
}

/** A folder that the user has made (folders.json). Its tickets are not in it: each knows its own folder. */
export interface OwnFolder {
  /** Never that of an issue, and never given twice. */
  id: string
  name: string
  madeAt: number
  /** Whatever comes from these stands in it, unless the user has put the ticket elsewhere. */
  conversations: Chat[]
}

/**
 * Where the user puts a ticket: a folder that is there or an epic, a new one by its name, or null, back to where it belongs by itself. Null for
 * a whole conversation takes that out of its folder, and leaves every ticket that was put somewhere by hand, also the one that names it.
 */
export type FolderTarget = { folder: string } | { name: string } | null
/** What came of it. `folder`: where it was put, null when it was taken out. */
export interface FolderMoved {
  ticket: Ticket
  folder: string | null
  /** All that there are now. */
  folders: OwnFolder[]
}

export interface Place {
  /** The id of a folder of the user's own, or the key of the issue that is the folder. */
  folder: string
  /** The tickets that this one can stand under there, by id, the nearest first. Some may be in another folder. */
  above: string[]
  /** What has brought it there. */
  by: 'choice' | 'conversation' | 'parents'
}

export interface Standing {
  /** Of each ticket that is in a folder, by its id. */
  places: Map<string, Place>
  /** The name of each folder, by its id or key. That of an epic is text of others. */
  titles: Map<string, string>
  /** The epics that a ticket can be put into: each that is a folder and has something open, or would have it by Jira alone. */
  epics: string[]
}

export const keyOf = (t: Pick<Ticket, 'key'>): string => t.key.trim().toUpperCase()

const sameChat = (a: Pick<Chat, 'app' | 'id'>, b: Pick<Chat, 'app' | 'id'>): boolean => a.app === b.app && a.id === b.id

/** The folder of a conversation; the first, should a file have it in two. */
export const folderOfChat = (own: readonly OwnFolder[], chat: Pick<Chat, 'app' | 'id'>): OwnFolder | undefined => own.find((f) => f.conversations.some((c) => sameChat(c, chat)))

/** Its own conversation, and not that of a thread which is attached to it. Undefined for a ticket that is from neither app, and while nobody knows where it was. */
function placeOfChat({ source, slack }: Pick<Ticket, 'source' | 'slack'>): Pick<Chat, 'app' | 'id'> | undefined {
  if (source !== 'slack' || !slack) return undefined
  const id = threadOf(slack)?.channelId ?? slack.channelId
  return id === undefined ? undefined : { app: appOf(slack), id }
}

/** The conversation of a ticket, with its name. */
export function chatOf(t: Ticket): Chat | undefined {
  const place = placeOfChat(t)
  const about = place && slackAbout(t)
  if (!place || !about) return undefined
  const isNamed = about.direct ? about.where !== DIRECT_MESSAGE : plainText(t.slack!.channel) !== ''
  return { ...place, name: isNamed ? about.where : about.direct ? (about.author ?? '') : '' }
}

/** "All of #payments", "All with Ivo Brandt". */
export const chatWords = (chat: Chat): string => (chat.name === '' ? 'All of this conversation' : `All ${isDirectMessage(chat.id) ? 'with' : 'of'} ${chat.name}`)

/** The folder that the user chose for a ticket. What another version of the app has noted in a form of its own is none. */
export const choiceOf = ({ inFolder }: Pick<Ticket, 'inFolder'>): string | undefined => (typeof inFolder === 'string' ? inFolder : undefined)

interface ByJira {
  /** By the ids of the tickets: the key of the issue on top, and the user's own tickets on the way there, the nearest first. */
  tops: Map<string, { top: string; above: string[] }>
  /** The user's own ticket for an issue. */
  byKey: Map<string, Ticket>
  /** The keys that are a folder: somebody else than the issue itself stands in it. */
  folders: Set<string>
}

/**
 * What Jira's parents alone say. The folder is found by going up from parent to parent, as far as the user's own tickets lead: the first
 * issue that is none of them, or that has nothing above it. So a subtask is in the folder of its task, and in one named by that task when
 * nobody knows what is above it. When tickets name each other in a ring, the first of them by its key is the folder, and each still has
 * one place.
 */
function byJira(tickets: readonly Ticket[]): ByJira {
  const byKey = new Map<string, Ticket>()
  // A ticket that the user made for an issue stands for it, as it does for a sync (main/watcher/inbox.ts). Not one from Slack: the
  // app gives those their keys.
  for (const source of ['manual', 'jira'] as const) for (const t of tickets) if (t.source === source) byKey.set(keyOf(t), t)
  const parentOf = (t: Ticket): string | undefined => (t.parent && t.parent.key !== keyOf(t) ? t.parent.key : undefined)

  const tops: ByJira['tops'] = new Map()
  const folders = new Set<string>()
  for (const t of tickets) {
    if (t.source === 'slack') continue
    const path = [keyOf(t)]
    const ids: string[] = []
    let next = parentOf(t)
    while (next !== undefined && !path.includes(next)) {
      path.push(next)
      const its = byKey.get(next)
      if (its) ids.push(its.id)
      next = its && parentOf(its)
    }
    // `path` leads back into itself: its first key in that ring, by the alphabet, takes the place of the top.
    const ring = next === undefined ? [] : path.slice(path.indexOf(next))
    const top = ring.length > 0 ? ring.toSorted()[0]! : path.at(-1)!
    const steps = path.indexOf(top)
    // Never beyond the top: so nobody is ever above himself.
    tops.set(t.id, { top, above: ids.slice(0, steps) })
    if (steps > 0) folders.add(top)
  }
  return { tops, byKey, folders }
}

/** Whether there is such an epic to put a ticket into: it is a ticket of the user's own, or one of these names it. */
export function isEpicThere(tickets: readonly Ticket[], key: string): boolean {
  const { byKey, folders } = byJira(tickets)
  return folders.has(key) || byKey.has(key)
}

/**
 * The folder of each ticket that has one, of all the tickets there are: the one that the user chose for this ticket, else the one that its
 * conversation belongs to, else what Jira's parents say. It is asked for each ticket by itself, so a task that is moved by hand goes alone.
 *
 * A choice counts while there is such a folder. An epic is one as long as it is a ticket of the user's own, or a ticket names it. When it
 * was a task without an epic and has got one since, what was put into it goes along, and stands below it.
 *
 * A row stands where its lead does. The tickets that are joined to it have no place, but what they say of Jira's parents counts: the way from a
 * subtask to its epic can lead over a task that is joined to another ticket.
 */
export function whereTicketsStand(tickets: readonly Ticket[], own: readonly OwnFolder[]): Standing {
  const files = tickets.flatMap((t) => [t, ...othersIn(t)])
  const { tops, byKey, folders } = byJira(files)
  const ownIds = new Set(own.map((f) => f.id))
  const chatId = ({ app, id }: Pick<Chat, 'app' | 'id'>): string => `${app} ${id}`
  const folderOfEach = new Map(own.toReversed().flatMap((f) => f.conversations.map((c) => [chatId(c), f.id] as const)))
  const topOf = (t: Ticket): string | undefined => {
    const top = tops.get(t.id)?.top
    return top !== undefined && folders.has(top) ? top : undefined
  }

  const chosen = (t: Ticket): Omit<Place, 'by'> | undefined => {
    const folder = choiceOf(t)
    if (folder === undefined) return undefined
    const above = tops.get(t.id)?.above ?? []
    if (ownIds.has(folder)) return { folder, above }
    if (folders.has(folder)) return folder === keyOf(t) && t.source !== 'slack' ? undefined : { folder, above }
    const its = byKey.get(folder)
    if (!its || its.id === t.id) return undefined
    // Only one from Slack can go below it: two issues could each have been put into the other.
    return { folder: topOf(its) ?? folder, above: t.source === 'slack' ? [its.id, ...tops.get(its.id)!.above] : above }
  }

  const places = new Map<string, Place>()
  for (const t of tickets) {
    const at = chosen(t)
    const chat = placeOfChat(t)
    const its = chat && folderOfEach.get(chatId(chat))
    const top = tops.get(t.id)
    if (at) places.set(t.id, { ...at, by: 'choice' })
    else if (its !== undefined) places.set(t.id, { folder: its, above: [], by: 'conversation' })
    else if (top) places.set(t.id, { folder: top.top, above: top.above, by: 'parents' })
  }
  // An issue in which nobody else stands is no folder. And in its own folder it is the first of all, with nobody below it.
  const used = new Set(tickets.flatMap((t) => {
    const at = places.get(t.id)
    return !at || (at.by === 'parents' && at.folder === keyOf(t)) ? [] : [at.folder]
  }))
  for (const [id, at] of places) {
    if (used.has(at.folder)) places.set(id, { ...at, above: at.above.filter((x) => x !== byKey.get(at.folder)?.id) })
    else places.delete(id)
  }

  // The name of an epic is the title of its own ticket, or else what the tickets in it say. Of those the open ones were read last.
  const said = new Map<string, string>()
  const lastRead = files.toSorted((a, b) => Number(b.done) - Number(a.done) || a.updatedAt - b.updatedAt)
  for (const { parent } of lastRead) if (parent?.title !== undefined) said.set(parent.key, parent.title)
  const titles = new Map(own.map((f) => [f.id, f.name]))
  for (const key of [...folders, ...used]) if (!ownIds.has(key)) titles.set(key, byKey.get(key)?.title ?? said.get(key) ?? key)

  const open = files.filter((t) => !t.done)
  const epics = new Set(open.flatMap((t) => [places.get(t.id)?.folder, topOf(t)]).filter((key) => key !== undefined && !ownIds.has(key)) as string[])
  return { places, titles, epics: [...epics] }
}

/** The ticket with this choice of the user's, or with none. */
export function withFolder<T extends Pick<Ticket, 'inFolder'>>(t: T, folder: string | undefined): T {
  const next = { ...t }
  if (folder === undefined) delete next.inFolder
  else next.inFolder = folder
  return next
}

/**
 * `into` with the folder that the user chose for it, or else for `from`, which goes into it. A folder that is gone (`isThere`) does not
 * stand before one that is there, and stays noted when nothing better is known: its deletion can be undone. The same goes for what only
 * another version of the app understands.
 */
export function withFolderOf<T extends Pick<Ticket, 'inFolder'>>(into: T, from: Pick<Ticket, 'inFolder'>, isThere: (folder: string) => boolean = () => true): T {
  const counts = (t: Pick<Ticket, 'inFolder'>): boolean => {
    const folder = choiceOf(t)
    return folder !== undefined && isThere(folder)
  }
  const isBetter = from.inFolder !== undefined && (into.inFolder === undefined || (!counts(into) && counts(from)))
  return isBetter ? { ...into, inFolder: from.inFolder } : into
}

export const MAX_FOLDER_NAME = 60
export const cleanFolderName = (typed: string): string => plainText(typed)
const sameName = (a: string, b: string): boolean => a.normalize('NFKC').toLowerCase() === b.normalize('NFKC').toLowerCase()
export const folderNamed = (own: readonly OwnFolder[], name: string): OwnFolder | undefined => own.find((f) => sameName(f.name, name))

/** Something that can be seen. */
const VISIBLE = /[^\s\p{Default_Ignorable_Code_Point}\u2800]/u
/** Why a folder cannot have this name, which is cleaned already; undefined when it can. `id`: the folder that has it, when it is one that is there. */
export function folderNameProblem(name: string, own: readonly OwnFolder[], id?: string): string | undefined {
  if (!VISIBLE.test(name)) return 'Give it a name.'
  if (Array.from(name).length > MAX_FOLDER_NAME) return `A name has at most ${MAX_FOLDER_NAME} characters.`
  const other = folderNamed(own.filter((f) => f.id !== id), name)
  return other && `You have a folder "${other.name}" already.`
}
