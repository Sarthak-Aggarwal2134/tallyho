import * as z from 'zod'
import { formName, MAX_BRANCH_LENGTH, type BranchForm } from './branchForm'
import { EFFORTS, MODEL_PATTERN, type ModelChoice } from './modelChoice'
import { ISSUE_KEY_PATTERN } from './jiraMoves'
import type { NewIssueMark, NoteMark } from './newTicket'
import { isSessionId } from './sessionId'
import { CHANNEL_ID_PATTERN, MESSAGE_TS_PATTERN, PLACE_ID_PATTERN } from './slackLink'
import type { ReplyMark } from './slackReply'
import type { SourceTime } from './sourceTime'

export type TicketSource = 'manual' | 'jira' | 'slack'
/** What a Start can be asked for. */
export type NewStartMode = 'new-branch' | 'existing-branch' | 'no-copy'
/**
 * `taken-over`: the session was begun by the user himself, in a folder that is not the app's. The app goes on in it there, and never removes that folder,
 * makes it again or cleans it up. Every version before this one refuses the whole ticket for the value, and so leaves the file and the folder alone.
 */
export type StartMode = NewStartMode | 'taken-over'

/** Of a ticket that was made from a session of Claude Code's own list (main/sessions/takeOver.ts). It stays, whatever is started later. */
export interface TakenOver {
  at: number
  /** The user's folder, or the top of its checkout. It is his for good, also when the ticket works elsewhere by now. */
  folder: string
  /** Where the session was begun, when that is below `folder`. */
  cwd?: string | undefined
  /** Of a worktree: git's own folder for it (`entryOf()` in main/git/worktrees.ts), which stays when the worktree is moved. */
  entry?: string | undefined
  /** `main`: the checkout of a repo itself. `none`: no repo. Read it through `takenPlace()`. */
  place: (typeof TAKEN_PLACES)[number]
}
export const TAKEN_PLACES = ['main', 'worktree', 'none'] as const

export interface SlackMessage {
  ts: string
  author: string
  text: string
  /** Written by the user. */
  mine?: boolean
  /** Mentions the user. Until 29 December 2026 also one of the user's Slack groups. */
  mentionsMe?: boolean
  /** Tags these Slack groups of the user's, by their ids (slackGroups.ts). Only the app sets it, from the text. It asks nobody by name. */
  groups?: string[]
  /**
   * An app wrote it, as Slack itself says (main/watcher/slackApps.ts): the id of that app. It asks nobody and answers nothing. Once that
   * id turns out to be a person's, the mark is taken back. False when the user made a ticket of it all the same: then it counts like one
   * of a person, for good. Only the app sets it, never a report.
   */
  byApp?: string | false
  /** The first message of its thread, for a reply inside one; absent outside. */
  threadTs?: string
  /** Teams gave only the beginning of its text, which then ends in "…". */
  cut?: true
}

/** A thread or a conversation, of Slack or of Microsoft Teams: which one says `appOf` (slackLink.ts). */
export interface SlackRef {
  /** It is from Microsoft Teams. Without it, it is from Slack. An older version keeps it, but does not know it. */
  app?: 'teams'
  /** The channel's name as the model wrote it: a label. `channelId` says which channel it is. */
  channel: string
  author: string
  permalink: string
  threadTs: string
  channelId?: string
  /** Never empty. Not a sign that the thread was read: a report of one message is saved here too. See `readAt`. */
  messages?: SlackMessage[]
  /** When a report last brought the thread's messages, and something new. It was read when this and `messages` are both there. */
  readAt?: number
  /** The ts of the messages left out when there were too many, the latest 200 of them: one that comes again is not new. */
  leftOut?: string[]
  /** When the app saved the latest text that came without a time: only a later answer is one to it. */
  textAt?: number
  /** The latest message the ticket had when it was last marked done. In a thread of a channel, older ones are finished with it. */
  doneUpTo?: string
  /**
   * A report about another thread opened the done ticket again: what the user had finished in this one, up to `doneUpTo`, stays
   * finished. It goes with the next ask here, and when the ticket is marked done. A ticket opened by hand has it nowhere.
   */
  finished?: true
  /** The user has said "Not for me": no tag of a group in this thread is shown to him any more. One of himself is. */
  notForMe?: true
}

/** The user's mark for "look at it later" (todo.ts). Nothing else sets or clears it. */
export interface Todo {
  /** When the first of its tags was set. */
  at: number
  /** The ts of the tagged Slack messages, in the order they were tagged, never empty. Without any the ticket itself is tagged. */
  messages?: string[]
  /** With `messages`: the ticket itself is tagged as well. */
  whole?: true
}

/** What was checked out in a ticket's worktree when the app last looked: after a turn, and before "Remove worktree". */
export interface LastSeen {
  commit: string
  /** Absent: no branch was checked out. */
  branch?: string
}

export interface MadeAgain {
  /** The branch it should be on. Only when it was on another one at the end, by a hook of the repo: nothing starts in it before that is put right. */
  expects?: string
  /** The same for one that should be on no branch: the commit that it has to have then. */
  expectsCommit?: string
}

/** What Jira has right above an issue: the epic of a task, the task of a subtask. Its title is text of others. */
export interface JiraParent {
  key: string
  title?: string
}

/** Only in the window: what a row of the list is made of (joined.ts). A symbol, so that it is never in a file, nor in a message between main and the window. */
export const ROW: unique symbol = Symbol('row')
export interface RowParts {
  /** The lead as its file has it: the row itself says of it what counts for all. */
  file: Ticket
  /** The tickets that are joined to it, whole, the oldest first. */
  others: readonly Ticket[]
}

/** `model` and `effort`: what its Claude Code is asked for at each Start and Resume. Absent: Claude Code's own choice. */
export interface Ticket extends ModelChoice {
  id: string
  source: TicketSource
  key: string
  title: string
  url?: string
  description?: string
  sourceStatus?: string
  /** As the last list said that asked for it. Its folder in the list goes by this (tickets/folders.ts of the window). */
  parent?: JiraParent
  /**
   * Where the user has put it in the list "In folders": the id of a folder of their own, or the key of an epic. Only they set it. Without
   * it, or when there is no such folder, it stands where it belongs by itself (folders.ts). Not called `folder`: versions before this one
   * take a started ticket with such a field for the answer that its worktree is gone (tickets/startTicket.ts of the window). Another
   * version may write it in another form: that stays in the file and is no choice here (`choiceOf()` in folders.ts).
   */
  inFolder?: unknown
  /** A change of its Jira status that was made from the app (main/jira/recentChange.ts). */
  jiraChange?: {
    /** When Jira gave the new status; while `isOpen`, when the change was sent. */
    at: number
    /** The statuses that it and those shortly before it replaced, in Jira's words. */
    from: string[]
    /** It was sent, and the issue was not read since: `sourceStatus` may be old, and is not to be shown as Jira's (isStatusKnown). */
    isOpen?: true
    /** While `isOpen`: how often the app began to read the issue for this. */
    tries?: number
    /** The app gave that up, and asks no more by itself. What Jira says is not known until the issue, or a later list, was read. */
    isLost?: true
  }
  repoPath?: string
  /** The folder it works in, or worked in last: it may be gone, so ask whether it is there. */
  worktreePath?: string
  branch?: string
  startMode?: StartMode
  sessionId?: string
  permissionMode?: 'plan' | 'default'
  /** Its last start was "with a plan". It holds until the first message was sent; then the conversation goes on as Claude Code has it. */
  plansFirst?: true | undefined
  /** A worktree made for this ticket whose setup command has not succeeded yet: a start in it, of any ticket, runs the command. */
  setupPendingFor?: string
  /** Its title is the name that the session had: Claude wrote it, so it is text of others. */
  takenOver?: TakenOver | undefined
  /** For a server of this ticket (port.ts). Given at its first start, and its own from then on. */
  port?: number | undefined
  /** The one that it had before: something else listened there at the last launch. Gone with the next one. */
  portWas?: number | undefined
  /** With `portWas`: nothing listened there, but another ticket had the same number. */
  wasShared?: true | undefined
  /** In `worktreePath`. `branch` is the one the ticket was started on; the user or Claude can have switched since. */
  lastSeen?: LastSeen
  /** "Remove worktree" took its folder away, and nothing has begun in it since: Jira's news can mark it done, as one that never started. */
  folderRemoved?: true
  /** The app has made `worktreePath` again, and Claude has not been told yet: what it remembers of the folder may be gone. */
  madeAgain?: MadeAgain
  slack?: SlackRef
  /** Slack threads that are about this ticket and have none of their own (sameWork.ts). */
  linked?: SlackRef[]
  /** Answers in Slack from the app (slackReply.ts), one for each place: drafts that wait there, and what may have gone through. */
  replies?: ReplyMark[]
  /** The note to oneself in Slack that was made with it (newTicket.ts). */
  note?: NoteMark
  /** An issue that was asked of Jira for it. Once it is known which one Jira made, the ticket is that one, and this is gone. */
  jiraNew?: NewIssueMark
  /** Of an issue in Jira that was made for a ticket of the user's own: the key that it had until then. No other ticket gets it. */
  firstKey?: string
  /** The id of the ticket that the user has had this issue made for: when the two are not joined, the app asks about them (matches.ts). */
  madeFor?: string
  /** The ticket this one went into: it is kept, and hidden. Read it through `homeOf` or `visibleTickets`, as the other may be gone. */
  mergedInto?: string
  /**
   * The user has joined it to another ticket, by their own press: the id of that one, which leads. It keeps its file whole, and has no row of its
   * own as long as that one is there. Read it through `whereRowsStand()` in joined.ts. Another version may write it in another form: that stays in
   * the file and is no lead here (`leadIdOf()`).
   */
  joinedTo?: unknown
  /** With `joinedTo`: in which conversation of the lead Claude was told of it, and when. Read it through `toldOf()` in joined.ts. */
  toldIn?: unknown
  /** The ids of tickets that are the same work and have a session of their own, as the user has kept both. Read it through `areBeside()` in beside.ts. */
  besides?: unknown
  /** By the id of each of these: what Claude was told of it here. Read it through `toldBesideOf()`. */
  toldBesides?: unknown
  /** The user gave this thread a ticket of its own: it is never attached or merged again. */
  ownTicket?: true
  /** With `ownTicket`, for a thread of a direct message: the first message of that thread, which alone this ticket is about. */
  ownThread?: string
  /** When the message was sent, or the issue created or assigned. createdAt and updatedAt are the app's own clocks. */
  sourceTime?: SourceTime
  todo?: Todo
  /** What was tagged when the user marked the ticket done: a tick that is undone gives it back. */
  ticked?: Todo
  /**
   * The tagged messages of an open ticket that the user took out of To do with one press: the next press gives them back. Only while
   * its `updatedAt` is still `ticketAt`: after news it is about something else that the user tags the ticket.
   */
  takenOut?: Todo & { ticketAt: number }
  /**
   * Of a done Jira ticket: the last list that says something of its issue did not have it, or had it as done. So once a list has it
   * as open, it is back (watcher/inbox.ts): reopened there, or for a search by date or sprint only in the list again.
   */
  jiraClosed?: true
  /** A Jira ticket that the user opened again: a sync does not close it while Jira still says what it said then, that it is done. */
  reopened?: true
  createdAt: number
  updatedAt: number
  done: boolean
  [ROW]?: RowParts
}

export const isTakenOver = (t: Pick<Ticket, 'startMode'>): boolean => t.startMode === 'taken-over'
/** Where its session runs. `worktreePath` is the top of the checkout, and what everything else goes by. */
export const sessionFolder = (t: Pick<Ticket, 'startMode' | 'takenOver' | 'worktreePath'>): string | undefined =>
  isTakenOver(t) && typeof t.takenOver?.cwd === 'string' ? t.takenOver.cwd : t.worktreePath
/** Undefined for one that this version does not know, and without a mark. */
export const takenPlace = (t: Pick<Ticket, 'takenOver'>): TakenOver['place'] | undefined => TAKEN_PLACES.find((p) => p === t.takenOver?.place)
/** It works in a folder without a repo, so there is no branch, no change and no graph. */
export const hasNoRepo = (t: Pick<Ticket, 'startMode' | 'repoPath'>): boolean => isTakenOver(t) && t.repoPath === undefined
/** It works in a worktree of the user's own. A place that this version does not know counts as one, as that is looked at most closely. */
export const isInUsersWorktree = (t: Pick<Ticket, 'startMode' | 'takenOver'>): boolean => isTakenOver(t) && !['main', 'none'].includes(takenPlace(t) ?? '')
/** The folder of the user that came with it, if any. */
export const usersFolder = (t: Pick<Ticket, 'startMode' | 'takenOver' | 'worktreePath'>): string | undefined => t.takenOver?.folder ?? (isTakenOver(t) ? t.worktreePath : undefined)

export interface NewTicketInput {
  title: string
  key?: string
  description?: string
  repoPath?: string
  /** It is in To do from the start. */
  todo?: true
}

/**
 * It can have a worktree for itself, the app's or one of the user's own. In the main checkout nobody can say which change is the ticket's and which the
 * user's, so there it shares no file with another ticket, and the app says nothing of what is committed. Neither at a place that this version does not
 * know. Whether a folder is a worktree, its files say.
 */
export const hasOwnFolder = (t: Pick<Ticket, 'worktreePath' | 'startMode' | 'takenOver'>): boolean =>
  t.worktreePath !== undefined && t.startMode !== 'no-copy' && (!isTakenOver(t) || takenPlace(t) === 'worktree')

/** The local day, as in 2026-12-23. */
function dayOf(at: number): string {
  const d = new Date(at)
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
}

const branchSlug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

/** The template with its longest own word shorter by `by` letters. What divides the words from the key and the title stays. */
function shorterTemplate(template: string, by: number): string {
  const parts = template.split(/(\{key\}|\{title\})/)
  const words = parts.map((part, i) => (i % 2 === 1 ? '' : part.replace(/[^a-z0-9]+$/i, '')))
  const longest = words.reduce((best, w, i) => (w.length > words[best]!.length ? i : best), 0)
  const word = words[longest]!
  parts[longest] = word.slice(0, Math.max(0, word.length - by)) + parts[longest]!.slice(word.length)
  return parts.join('')
}

/** The user's own template goes before all; the stored usual one counts as not chosen, unless they said that they want it. */
export const isOwnTemplate = (template: string, own = false): boolean => own || template !== '{key}-{title}'

/**
 * The new branch of a ticket when the user names none, for the Start window, which shows it, and for main. Whoever can open the repo
 * sees a pushed branch, so a Slack ticket's holds nothing of a message: the day stands for the title. Its name always has the key and
 * the day, as the numbers of two people are the same, and begin again with a new data folder. It is the day on which the ticket was
 * made: the time that its row shows moves with each new request. `inOwnFolder`: it works in its own folder of the repo, which is
 * there. That folder can be on no other branch than the one it has, so the ticket keeps it, however it is named. `form`: how the branches
 * of this repo are named (shared/branchForm.ts); never for a Slack ticket.
 */
export function branchNameFor(
  t: Pick<Ticket, 'source' | 'key' | 'title' | 'createdAt' | 'branch'>,
  { template = '{key}-{title}', inOwnFolder = false, own = false, form }: { template?: string; inOwnFolder?: boolean; own?: boolean; form?: BranchForm | undefined } = {}
): string {
  const cut = (slug: string): string => slug.slice(0, MAX_BRANCH_LENGTH).replace(/-+$/, '') || 'ticket'
  const filled = (pattern: string, key: string, title: string): string => branchSlug(pattern.replaceAll('{key}', key).replaceAll('{title}', title))
  if (t.source !== 'slack') {
    return (isOwnTemplate(template, own) || !form ? undefined : formName(form, t.key, t.title)) ?? cut(filled(template, t.key, t.title))
  }
  if (inOwnFolder && t.branch !== undefined) return t.branch

  const [hasKey, hasTitle, day] = [template.includes('{key}'), template.includes('{title}'), dayOf(t.createdAt)]
  const both = `${t.key}-${day}`
  // The one that the template leaves out goes with the other.
  const [key, title] = hasKey && hasTitle ? [t.key, day] : [both, both]
  let pattern = hasKey || hasTitle ? template : '{key}'
  // Too long, it loses words of the template, and never the key or the day.
  for (;;) {
    const slug = filled(pattern, key, title)
    const next = shorterTemplate(pattern, slug.length - MAX_BRANCH_LENGTH)
    if (slug.length <= MAX_BRANCH_LENGTH || next === pattern) return cut(slug)
    pattern = next
  }
}

/**
 * The new branch of a ticket with another key than its own, as "Use KEY" of the Start window names it: in the form of the team where that has
 * a place for a key. A Slack ticket's holds nothing of a message here either: the day stands for the title. The key is always in the name.
 */
export function branchNameWithKey(t: Parameters<typeof branchNameFor>[0], key: string, { template = '{key}-{title}', own = false, form }: { template?: string; own?: boolean; form?: BranchForm | undefined } = {}): string {
  const named = { ...t, key }
  if (!isOwnTemplate(template, own) && (form?.key === 'first' || form?.key === 'last')) {
    const name = formName(form, key, t.source === 'slack' ? dayOf(t.createdAt) : t.title)
    if (name !== undefined) return name
  }
  const name = branchNameFor(named, { template, own })
  return name.includes(key.toLowerCase()) ? name : branchNameFor(named)
}

/** Key for manual tickets created without one. */
export function manualKey(n: number): string {
  return `TD-${n}`
}
const MANUAL_KEY = /^TD-(\d{1,9})$/i
/** The one after the highest that a ticket has, or had before it was an issue in Jira. `tickets`: all of them, hidden ones too. */
export function nextManualKey(tickets: readonly Pick<Ticket, 'key' | 'firstKey'>[]): string {
  const used = tickets.flatMap(({ key, firstKey = '' }) => [key, firstKey]).map((key) => Number(MANUAL_KEY.exec(key)?.[1] ?? 0))
  return manualKey(1 + used.reduce((a, b) => Math.max(a, b), 0))
}

/** Ids become folder names, so they must not contain separators or dots-only names. */
export const TICKET_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

/** A whole commit id, of SHA-1 or SHA-256. It goes to git as an argument. */
export const COMMIT_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/** The pinned Watcher item's id in the window; never a ticket's id (the ticket handlers refuse it). */
export const WATCHER_TICKET_ID = 'watcher'

// The objects are loose: fields that another version of the app saved are kept, also when this one saves the ticket.
const slackMessage = z.looseObject({
  ts: z.string(),
  author: z.string(),
  text: z.string(),
  mine: z.boolean().optional().catch(undefined),
  mentionsMe: z.boolean().optional().catch(undefined),
  groups: z.array(z.string().regex(CHANNEL_ID_PATTERN)).min(1).optional().catch(undefined),
  byApp: z.union([z.literal(false), z.string().min(1).max(40)]).optional().catch(undefined),
  threadTs: z.string().regex(MESSAGE_TS_PATTERN).optional().catch(undefined),
  cut: z.literal(true).optional().catch(undefined)
})
/** A bad entry goes alone: the rest of the conversation is kept. Without a good one there is no list, never an empty one. */
const slackMessages = z.array(slackMessage.nullable().catch(null)).transform((list) => {
  const good = list.filter((m) => m !== null)
  return good.length > 0 ? good : undefined
})
const slackRef = z.looseObject({
  channel: z.string(),
  author: z.string(),
  permalink: z.string(),
  threadTs: z.string(),
  app: z.literal('teams').optional().catch(undefined),
  channelId: z.string().regex(PLACE_ID_PATTERN).optional().catch(undefined),
  messages: slackMessages.optional().catch(undefined),
  readAt: z.number().optional().catch(undefined),
  leftOut: z.array(z.string().regex(MESSAGE_TS_PATTERN).nullable().catch(null)).transform((list) => list.filter((ts) => ts !== null)).optional().catch(undefined),
  textAt: z.number().optional().catch(undefined),
  doneUpTo: z.string().regex(MESSAGE_TS_PATTERN).optional().catch(undefined),
  finished: z.literal(true).optional().catch(undefined)
})
/** As with the messages: a bad entry goes alone, and without a good one there is no list. */
const linkedRefs = z.array(slackRef.nullable().catch(null)).transform((list) => {
  const good = list.filter((r) => r !== null)
  return good.length > 0 ? good : undefined
})
const replyMark = z.looseObject({
  channelId: z.string().regex(CHANNEL_ID_PATTERN),
  threadTs: z.string().regex(MESSAGE_TS_PATTERN).optional(),
  at: z.number(),
  after: z.string(),
  how: z.enum(['send', 'draft']),
  text: z.string(),
  isOpen: z.literal(true).optional()
})
const replyMarks = z.array(replyMark.nullable().catch(null)).transform((list) => {
  const good = list.filter((m) => m !== null)
  return good.length > 0 ? good : undefined
})
const noteMark = z.looseObject({
  at: z.number(),
  how: z.enum(['send', 'draft']),
  text: z.string(),
  isOpen: z.literal(true).optional(),
  channelId: z.string().regex(CHANNEL_ID_PATTERN).optional().catch(undefined),
  url: z.string().optional().catch(undefined),
  failed: z.string().optional().catch(undefined),
  isRead: z.literal(true).optional().catch(undefined)
})
const issueKeys = z.array(z.string().regex(ISSUE_KEY_PATTERN)).optional().catch(undefined)
const newIssueMark = z.looseObject({
  site: z.string(),
  key: z.string(),
  title: z.string(),
  at: z.number(),
  isOpen: z.literal(true).optional(),
  saidAt: z.number().optional().catch(undefined),
  failed: z.string().optional().catch(undefined),
  tries: z.number().int().positive().optional().catch(undefined),
  maybe: issueKeys,
  others: issueKeys,
  for: z.string().regex(TICKET_ID_PATTERN).optional().catch(undefined)
})
/** As with the messages: a bad ts goes alone. Without a good one the tag is the ticket's own, so it is not lost. */
const taggedMessages = z.array(z.string().regex(MESSAGE_TS_PATTERN).nullable().catch(null)).transform((list) => {
  const good = [...new Set(list.filter((ts) => ts !== null))]
  return good.length > 0 ? good : undefined
})
/** The latest moment a Date can hold: a later one could not be shown. */
const MAX_DATE_MS = 8.64e15
const todo = z.looseObject({ at: z.number().positive().max(MAX_DATE_MS), messages: taggedMessages.optional().catch(undefined), whole: z.literal(true).optional().catch(undefined) })
const takenOut = todo.extend({ ticketAt: z.number() })

const takenOver = z.looseObject({ folder: z.string().min(1) }) as unknown as z.ZodType<TakenOver>
const portNumber = z.number().int().min(1024).max(65535).optional().catch(undefined)

export const ticketSchema: z.ZodType<Ticket> = z.looseObject({
  id: z.string().regex(TICKET_ID_PATTERN),
  source: z.enum(['manual', 'jira', 'slack']),
  key: z.string(),
  title: z.string(),
  url: z.string().optional(),
  description: z.string().optional(),
  sourceStatus: z.string().optional(),
  parent: z
    .looseObject({ key: z.string().regex(ISSUE_KEY_PATTERN), title: z.string().optional().catch(undefined) })
    .optional()
    .catch(undefined),
  // Whatever stands there stays, as another version may know folders that this one does not.
  inFolder: z.unknown().optional(),
  jiraChange: z
    .looseObject({
      at: z.number(),
      from: z.array(z.string()),
      isOpen: z.literal(true).optional().catch(undefined),
      tries: z.number().int().positive().optional().catch(undefined),
      isLost: z.literal(true).optional().catch(undefined)
    })
    .optional()
    .catch(undefined),
  repoPath: z.string().optional(),
  worktreePath: z.string().optional(),
  branch: z.string().optional(),
  // Without a fallback, on purpose: a mode that this version does not know can mean a folder that is not the app's, and then nothing here may
  // touch the ticket. The versions before `taken-over` came do the same with that one.
  startMode: z.enum(['new-branch', 'existing-branch', 'no-copy', 'taken-over']).optional(),
  // The folder alone has to be there, or nobody would know any more that it is the user's: then the ticket is as unreadable as with a mode that is not
  // known. Whatever else is in the mark stays in the file as it is, also what this version does not understand, and is looked at where it is used.
  takenOver: takenOver.optional(),
  // A bad id is dropped, not fatal: the rest of the ticket still loads (I3).
  sessionId: z.string().refine(isSessionId).optional().catch(undefined),
  permissionMode: z.enum(['plan', 'default']).optional(),
  plansFirst: z.literal(true).optional().catch(undefined),
  // Values for a command line: a bad one is dropped, and the rest of the ticket still loads.
  model: z.string().regex(MODEL_PATTERN).optional().catch(undefined),
  effort: z.enum(EFFORTS).optional().catch(undefined),
  setupPendingFor: z.string().optional().catch(undefined),
  port: portNumber,
  portWas: portNumber,
  wasShared: z.literal(true).optional().catch(undefined),
  // Whole or not at all: without a branch it says that none was checked out.
  lastSeen: z.looseObject({ commit: z.string().regex(COMMIT_PATTERN), branch: z.string().min(1).optional() }).optional().catch(undefined),
  folderRemoved: z.literal(true).optional().catch(undefined),
  madeAgain: z.looseObject({ expects: z.string().min(1).optional().catch(undefined), expectsCommit: z.string().regex(COMMIT_PATTERN).optional().catch(undefined) }).optional().catch(undefined),
  slack: slackRef.optional(),
  linked: linkedRefs.optional().catch(undefined),
  replies: replyMarks.optional().catch(undefined),
  note: noteMark.optional().catch(undefined),
  jiraNew: newIssueMark.optional().catch(undefined),
  firstKey: z.string().optional().catch(undefined),
  madeFor: z.string().regex(TICKET_ID_PATTERN).optional().catch(undefined),
  mergedInto: z.string().regex(TICKET_ID_PATTERN).optional().catch(undefined),
  // As with `inFolder`: what another version has noted there stays.
  joinedTo: z.unknown().optional(),
  toldIn: z.unknown().optional(),
  besides: z.unknown().optional(),
  toldBesides: z.unknown().optional(),
  ownTicket: z.literal(true).optional().catch(undefined),
  ownThread: z.string().regex(MESSAGE_TS_PATTERN).optional().catch(undefined),
  sourceTime: z
    .looseObject({ at: z.number().positive().max(MAX_DATE_MS), kind: z.enum(['sent', 'created', 'assigned']) })
    .optional()
    .catch(undefined),
  todo: todo.optional().catch(undefined),
  ticked: todo.optional().catch(undefined),
  takenOut: takenOut.optional().catch(undefined),
  jiraClosed: z.literal(true).optional().catch(undefined),
  reopened: z.literal(true).optional().catch(undefined),
  createdAt: z.number(),
  updatedAt: z.number(),
  done: z.boolean()
})
