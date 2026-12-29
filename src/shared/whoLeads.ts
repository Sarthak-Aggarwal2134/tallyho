// Who leads when the user joins tickets (docs/specs/2026-12-28-joined-tickets-design.md): the window says it before the press, and main works it
// out again. By what the app itself knows alone: words of others never decide it.
import { isUnknownJoin, leadIdOf } from './sameWork'
import type { Ticket } from './ticket'

/**
 * `hides`: the keys of those that have a folder on the disk and do not lead. `pauses`: those that have a session too, which is ended by the join: that
 * is said by itself, so they are not in `hides`.
 */
export type Leads = { lead: Ticket; hides: string[]; pauses: Ticket[]; why: 'picked' | 'session' | 'folder' | 'oldest-folder' | 'jira' | 'oldest-jira' | 'oldest' }
/** Claude has worked in each of these, so the user says who goes on. */
export type Choice = { choose: Ticket[] }

/** What it says there would be written over by a join. */
export const JOINED_ELSEHOW = (key: string): string => `${key} is joined in a way that this version of the app does not know, as a newer one wrote it. So nothing was joined.`

const LIST = new Intl.ListFormat('en-GB')
const oldest = (list: readonly Ticket[]): Ticket | undefined => list.toSorted((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))[0]

/**
 * Of all that would be joined, those that are joined to either already among them. `isRunning`: a session of it runs, or is on its way. `picked`: the one
 * of several with a session that the user lets go on. One that was paused by an earlier join still has its session, and its lead speaks for it.
 */
export function whoLeads(tickets: readonly Ticket[], isRunning: (ticketId: string) => boolean, picked?: string): Leads | Choice | { refused: string } {
  const unknown = tickets.find(isUnknownJoin)
  if (unknown) return { refused: JOINED_ELSEHOW(unknown.key) }
  const begun = tickets.filter((t) => t.sessionId !== undefined || isRunning(t.id))
  const byThemselves = begun.filter((t) => !begun.some((x) => x.id === leadIdOf(t)))
  // In a ring each has a row of its own.
  const own = byThemselves.length > 0 ? byThemselves : begun
  const first = own.length > 1 ? own.find((t) => t.id === picked) : own[0]
  if (own.length > 1 && !first) return { choose: own }
  const pauses = own.filter((t) => t !== first)
  const folders = tickets.filter((t) => t.worktreePath !== undefined)
  const leads = (lead: Ticket, why: Leads['why']): Leads => ({ lead, why, pauses, hides: folders.filter((t) => t !== lead && !pauses.includes(t)).map((t) => t.key) })
  if (first) return leads(first, pauses.length > 0 ? 'picked' : 'session')
  // Given by hand, or left by a start that failed: under another lead its branch would be out of sight, and Start would make a second one.
  const withFolder = oldest(folders)
  if (withFolder) return leads(withFolder, folders.length > 1 ? 'oldest-folder' : 'folder')
  const jira = tickets.filter((t) => t.source === 'jira')
  const lead = oldest(jira)
  if (lead) return leads(lead, jira.length > 1 ? 'oldest-jira' : 'jira')
  const any = oldest(tickets)
  return any ? leads(any, 'oldest') : { refused: 'There is nothing to join.' }
}

const WHY: Record<Leads['why'], string> = { picked: 'it goes on', session: 'it has the session', folder: 'it has a folder already', 'oldest-folder': 'it is the oldest that has a folder', jira: 'it is the one from Jira', 'oldest-jira': 'it is the oldest from Jira', oldest: 'it is the oldest' }
export const leadWords = ({ lead, why }: Leads): string => `${lead.key} leads, as ${WHY[why]}.`
/** What comes of the folders of the others, which only their own page leads to. Undefined when there are none. */
export function hiddenWords({ hides }: Leads): string | undefined {
  if (hides.length === 0) return undefined
  const [keys, isOne] = [LIST.format(hides), hides.length === 1]
  return `The ${isOne ? 'folder' : 'folders'} of ${keys} ${isOne ? 'stays' : 'stay'} on the disk, and ${isOne ? 'is' : 'are'} out of sight until you press "Separate".`
}

/** What the join leaves of one that is paused. */
function staysWords({ folder, branch }: Pick<Worked, 'folder' | 'branch'>): string {
  if (folder === 'shared') return 'It has no folder of its own.'
  if (folder === 'gone') return branch ? 'Its folder is gone already, and its branch stays.' : 'Its folder is gone already.'
  return branch === null ? 'Its folder stays.' : 'Its folder and its branch stay.'
}
/** What becomes of the sessions that do not go on. Undefined when there are none. */
export function pauseWords({ pauses }: Pick<Leads, 'pauses'>, worked: readonly Worked[] = []): string | undefined {
  const [first] = pauses
  if (!first) return undefined
  const keys = LIST.format(pauses.map((t) => t.key))
  const its = pauses.map((t) => staysWords(worked.find((w) => w.ticketId === t.id) ?? { folder: 'own' }))
  if (pauses.length === 1) return `${keys} hands over what it knows, and its session is paused. ${its[0]!}`
  return `${keys} hand over what they know, and their sessions are paused. ${its.every((x) => x === staysWords({ folder: 'own' })) ? 'Their folders and their branches stay.' : 'What each has stays where it is.'}`
}

/** What a ticket with a session has, as main sees it now. What git could not say is not there: that is never the same as nothing. */
export interface Worked {
  ticketId: string
  /** `shared`: it has none of its own, so nobody can say which change is its. `unread`: git could not say. */
  folder: 'own' | 'gone' | 'shared' | 'unread'
  /** Changed files that are not committed, and those of which nobody can tell. */
  files?: number
  untold?: number
  /** The one that is checked out there now, null when none is. Of a folder that is gone: the one that the ticket had, when the repo still has it. */
  branch?: string | null
  /** Of its branch, and those of them that no server has, as far as this Mac knows. */
  commits?: number
  unpushed?: number
  /** Its branch was on a server and is deleted there, as after a squash merge: for the clean-up after "Mark done" too nothing is only here then. */
  isMerged?: true
  /** The user or Claude has done something in its session. */
  lastAt?: number
  /** All that an end of its session now would cut off. Not there when that is nothing. */
  busy?: readonly Busy[]
}
/**
 * One thing that an end of a session would cut off: it is on its way, Claude works, waits for an answer, there is text that was not sent, or a question
 * beside Why / Impact is being answered. `runs`: the names of commands that Claude has left running, '' for one without a name.
 */
export type Busy = 'starting' | 'works' | 'asks' | 'text' | 'side' | { runs: readonly string[] }
/** Of so many commands the name is said. */
const MAX_NAMED = 2
function runsWords(key: string, names: readonly string[]): string {
  const named = names.filter((x) => x !== '').slice(0, MAX_NAMED)
  const rest = names.length - named.length
  const which = named.length === 0 ? '' : ` (${LIST.format([...named, ...(rest > 0 ? [`${rest} more`] : [])])})`
  return names.length === 1 ? `${key} has a command running${which}. It ends with the session.` : `${key} has ${names.length} commands running${which}. They end with the session.`
}
/** Why its session is not ended without another word of the user's. */
export const busyWords = (key: string, busy: Busy): string =>
  typeof busy === 'object'
    ? runsWords(key, busy.runs)
    : {
        starting: `${key} is starting. Wait until it has started.`,
        works: `${key} is working. Wait for its turn, or end it now.`,
        asks: `Claude waits for your answer in ${key}. Give it first, or end it now.`,
        text: `There may be text in the prompt of ${key} that was not sent. Send it first, or end it now.`,
        side: `A question beside Why / Impact of ${key} is being answered. Wait for the answer, or end it now.`
      }[busy]

/** Each command counts by itself: of two with one name the word for one says nothing of the other. */
function hasAll(said: readonly string[], now: readonly string[]): boolean {
  const left = [...said]
  return now.every((name) => left.includes(name) && left.splice(left.indexOf(name), 1).length === 1)
}
/** Whether the user, who has said that the session may end although `said`, has said it of all that is in the way now. One that is starting never ends. */
export const covers = (said: readonly Busy[], now: readonly Busy[]): boolean =>
  now.every((b) => (typeof b === 'object' ? said.some((x) => typeof x === 'object' && hasAll(x.runs, b.runs)) : b !== 'starting' && said.includes(b)))

const hasOwnWork = ({ files = 0, unpushed = 0 }: Worked): boolean => files > 0 || unpushed > 0
/** Commits of which nobody can say whether they are anywhere else. */
const hasUnknown = ({ commits = 0, unpushed }: Worked): boolean => commits > 0 && unpushed === undefined
const rankOf = (w: Worked): number => (hasOwnWork(w) ? 2 : hasUnknown(w) || (w.untold ?? 0) > 0 ? 1 : 0)

/**
 * Who is marked when the user is asked who goes on: one with work that is only in its folder, then one of which nobody can say that, and of several
 * the one that was used last.
 */
export const markedOf = (worked: readonly Worked[]): string | undefined => worked.toSorted((a, b) => rankOf(b) - rankOf(a) || (b.lastAt ?? 0) - (a.lastAt ?? 0))[0]?.ticketId

/** That another one would be marked by now than the one that is: the mark stays where the user has seen it. Undefined when it would be the same one. */
export function newerWords(worked: readonly Worked[], marked: string, keyOf: (ticketId: string) => string): string | undefined {
  const id = markedOf(worked)
  if (id === undefined || id === marked) return undefined
  const [its, was] = [id, marked].map((x) => worked.some((w) => w.ticketId === x && hasOwnWork(w)))
  return its && !was ? `${keyOf(id)} has work by now that is only in its folder.` : `${keyOf(id)} was used last by now.`
}

const many = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`
const NOT_KNOWN = 'pushed or not is not known'
/** What it has, beside it. */
export function workWords(w: Worked): string {
  if (w.folder === 'shared') return 'no folder of its own, so its changes are not known'
  if (w.folder === 'unread' || (w.folder === 'own' && w.files === undefined && w.commits === undefined)) return 'git could not say what it has'
  const { files, untold = 0, commits, unpushed } = w
  const isGone = w.folder === 'gone'
  const parts = [
    ...(isGone ? ['its folder is gone'] : []),
    ...(unpushed !== undefined && unpushed > 0 ? [`${many(unpushed, 'commit')} not pushed`] : []),
    ...(commits !== undefined && commits > 0 && unpushed === undefined ? [`${many(commits, 'commit')}, ${NOT_KNOWN}`] : []),
    ...(isGone ? [] : files === undefined ? ['its changed files are not known'] : files > 0 ? [many(files, 'changed file')] : untold > 0 ? ['maybe changed files'] : []),
    ...(commits === undefined ? (isGone ? [] : ['its commits are not known']) : commits > 0 && unpushed === 0 ? [w.isMerged ? `${many(commits, 'commit')}, its branch is deleted on the server` : `${many(commits, 'commit')} pushed`] : [])
  ]
  return parts.join(', ') || 'no changes'
}

/** Of those whose session is paused: what the app leaves where it is. Undefined when there is nothing. */
export function onlyThereWords(worked: readonly Worked[], keyOf: (ticketId: string) => string): string | undefined {
  const lines = worked.flatMap((w) => {
    const key = keyOf(w.ticketId)
    if (w.folder === 'unread' || (w.folder === 'own' && (w.files === undefined || w.commits === undefined))) return [`What ${key} has in its folder stays there.`]
    const onBranch = (w.commits ?? 0) > 0 ? [`Its commits stay on the branch of ${key}.`] : []
    if (w.folder !== 'own') return onBranch
    const [n, files] = [w.unpushed ?? 0, w.files ?? 0]
    const what = [...(n > 0 ? [many(n, 'commit')] : []), ...(files > 0 ? [many(files, 'changed file')] : [])]
    const only = what.length > 0 ? [`${what.join(' and ')} of ${key} ${n + files === 1 ? 'is' : 'are'} only in its folder. ${n + files === 1 ? 'It stays' : 'They stay'} there.`] : []
    if (hasUnknown(w)) return [...only, `${many(w.commits!, 'commit')} of ${key}, ${NOT_KNOWN}: ${w.commits === 1 ? 'it stays' : 'they stay'} there${only.length > 0 ? ' too' : ''}.`]
    if (only.length > 0) return only
    return (w.untold ?? 0) > 0 ? [`What ${key} has in its folder stays there.`] : onBranch
  })
  return lines.length === 0 ? undefined : `${lines.join(' ')} The app merges nothing.`
}
