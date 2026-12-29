// What a window may ask main for. Each ticket's terminal is in one window, and what comes from another is refused here, whatever that one
// believes: it may not have heard yet that the ticket has moved. Every other window than the app's is for its one ticket, and may do only what
// its page needs, by the lists below: a call that stands in none of them is refused there.
import { ON_TICKET } from '@shared/diff'
import { IPC, type AppPart, type Face, type OwnPage, type PasteResult } from '@shared/ipc'
import type { IpcMainLike } from '../ipc'
import type { Windows } from './registry'

/** What goes into a session as if it were typed. */
const TYPED: ReadonlySet<string> = new Set([IPC.terminalWrite, IPC.terminalPasteImage, IPC.terminalDropFiles])
/**
 * Only from the window that holds the ticket. The output so far too: it fills a terminal, and who asks for it
 * can have the session draw its whole screen again, by another size for a moment. */
const FOR_HOLDER: ReadonlySet<string> = new Set([...TYPED, IPC.terminalResize, IPC.terminalScrollback, IPC.terminalLastScreen])
/** What approves or sends something. Not from a window that has just come to the front by itself: nobody knows yet what that press was meant for. */
const PRESSED: ReadonlySet<string> = new Set([IPC.plansApprove, IPC.plansSendBack, IPC.questionsAllow, IPC.questionsSayNo, IPC.slackReplySend, IPC.diffSend])
/**
 * What changes something outside the app, ends something, or uses some of the user's Claude limit with one press. Not from a window that has come to the front by itself, as another one closed or
 * went away. From one that his own press has brought there it counts at once: that press was for this window.
 */
const NOT_BY_ITSELF: ReadonlySet<string> = new Set([
  ...[IPC.ticketsStart, IPC.ticketsResume, IPC.ticketsRestore, IPC.ticketsMarkDone, IPC.jiraMove, IPC.sideClear, IPC.boardDraw, IPC.peopleFollow, IPC.peopleAgain],
  ...[IPC.worktreesRemove, IPC.worktreesRemoveOfDone, IPC.doneFolderAnswer, IPC.newTicketCreateIssue, IPC.newTicketCreateIssueFor, IPC.newTicketWithNote],
  // They end a doubt about what is in Jira or on GitHub, and nothing in the app brings that back.
  ...[IPC.newTicketTakeIssue, IPC.newTicketIssueNotThere, IPC.diffSettle]
])
/** From a small window with the terminal alone, for its own ticket. A plan is not among them: nothing is approved where it cannot be read. */
const FOR_OWN: ReadonlySet<string> = new Set([...FOR_HOLDER, IPC.eventsRead, IPC.ticketsResume, IPC.ticketsLookAtFolder])
/** From a small window: what is the same for every ticket, and only to read. */
const FOR_SMALL: ReadonlySet<string> = new Set([IPC.ticketsList, IPC.ticketsStarting, IPC.settingsRead, IPC.themesList, IPC.terminalRunning, IPC.systemClaudeInfo, IPC.plansList])
/**
 * From a small window with the whole ticket: all that belongs to that one ticket, which has no other page meanwhile. The second word of a call, such
 * as a plan, a comment or a change of the status, is looked for by its desk among those of this ticket alone. Whatever makes another ticket, or
 * is about the app, is not here. Nor is an answer to a question: its card is on the page about all sessions, and the question itself in the terminal.
 */
const FOR_TICKET: ReadonlySet<string> = new Set([
  ...FOR_OWN,
  // The port goes by the ticket: main has its number.
  ...[IPC.ticketsPortOpen, IPC.ticketsOpenPort],
  ...[IPC.ticketsStart, IPC.ticketsRestore, IPC.ticketsChoose, IPC.ticketsMarkDone, IPC.ticketsReopen, IPC.ticketsSetTodo, IPC.terminalPrefillPending, IPC.summaryRead, IPC.summaryRequestRefresh],
  ...[IPC.plansEarlier, IPC.plansAsk, IPC.plansWhyNotAsk, IPC.plansComment, IPC.plansUnsend, IPC.plansApprove, IPC.plansSendBack, IPC.plansToTerminal],
  ...[IPC.sideRead, IPC.sideAsk, IPC.sideStop, IPC.sideRenew, IPC.sideClear, IPC.sideHandOver, IPC.sideTake, IPC.sideGive],
  ...[IPC.testingLook, IPC.testingRead, IPC.testingTick, IPC.testingAskRuns, IPC.testingAskPlan, IPC.testingSaw, IPC.testingCopyCommand, IPC.jiraRoute, IPC.jiraMoves, IPC.jiraMove, IPC.jiraCheck, IPC.slackReplySend],
  // What becomes of its folder after "Mark done", which was pressed here or in the app.
  ...[IPC.doneFolderRead, IPC.doneFolderAnswer, IPC.doneFolderUndo, IPC.doneFolderPutAway],
  // What became outside the app of this very ticket when it was made.
  ...[IPC.newTicketNoteRead, IPC.newTicketLookForIssue, IPC.newTicketTakeIssue, IPC.newTicketIssueNotThere],
  // Which other ticket the last one of these names is looked up by its desk. The list of all tickets is for the app alone.
  // What it says of the tickets that are joined to this one, as a draft.
  IPC.joinedTell,
  ...[IPC.sameFileLook, IPC.sameFilePutAway, IPC.sameFileOpenOther],
  ...[IPC.graphImpact, IPC.graphChange, IPC.boardRead, IPC.boardDraw, IPC.boardStop, IPC.boardStep, IPC.boardPicture, IPC.boardCopyPicture, IPC.memoryRead, IPC.memoryLook, IPC.memoryCheckpoint, IPC.memorySeen],
  ...[IPC.diffList, IPC.diffFile, IPC.diffView, IPC.diffPull, IPC.diffAfter, IPC.diffNotes, IPC.diffComment, IPC.diffAgain, IPC.diffCopy, IPC.diffToClaude, IPC.diffText, IPC.diffSend, IPC.diffSettle],
  ...[IPC.peopleRead, IPC.peopleFollow, IPC.peopleAgain, IPC.peopleStop, IPC.peopleMark, IPC.peopleWhose, IPC.peopleToClaude]
])
/** These four name no ticket: whose the place, the repo, the file or the link is, main looks up (`LOOKED_UP`). */
const FOR_WHOLE: ReadonlySet<string> = new Set([...FOR_SMALL, IPC.slackReplyWay, IPC.slackReplyGoing, IPC.slackReplyForget, IPC.watcherStatus, IPC.settingsRepoProblems, IPC.settingsSessionPlugins, IPC.worktreesList, IPC.systemOpenFile, IPC.systemOpenLink])
/** What saves a letter each, and what hands words on to the window of its chat. Taken also while that window closes, or the last one before ⌘W would be lost. */
const LAST_LETTERS: ReadonlySet<string> = new Set([IPC.plansComment, IPC.diffComment, IPC.diffText, IPC.sideGive])
/**
 * From a window that shows a page of a ticket: `own` for its ticket, `any` what is the same for every ticket. Nothing goes into a session's
 * terminal there, and nothing is built, drawn or saved. Those of the graph and of the board only read, but for the picture of a board that a press puts on the clipboard. That of the chat asks the side session beside Why / Impact, whose
 * tools can only read, but hands nothing over to the main one. Opening a file shows it in the user's editor, and only one of its own ticket.
 * `leadsTo`: the parts of the page in the app that its buttons lead to.
 */
const FOR_PAGE: Record<OwnPage, { own: ReadonlySet<string>; any: ReadonlySet<string>; leadsTo: readonly AppPart[] }> = {
  graph: {
    leadsTo: ['graph', 'why'],
    own: new Set([IPC.eventsRead, IPC.summaryRead, IPC.graphChange, IPC.graphImpact]),
    any: new Set([IPC.ticketsList, IPC.settingsRead, IPC.themesList, IPC.terminalRunning, IPC.systemOpenFile])
  },
  // It only shows the board, with what git and the app itself know beside it. To draw one, and to ask GitHub, leads to the app.
  board: {
    leadsTo: ['board'],
    own: new Set([IPC.eventsRead, IPC.summaryRead, IPC.boardRead, IPC.boardStep, IPC.boardPicture, IPC.boardCopyPicture, IPC.diffList, IPC.diffFile, IPC.testingRead, IPC.testingLook, IPC.testingSaw]),
    any: new Set([IPC.ticketsList, IPC.settingsRead, IPC.themesList, IPC.terminalRunning, IPC.systemOpenFile])
  },
  side: {
    leadsTo: ['why'],
    own: new Set([IPC.eventsRead, IPC.summaryRead, IPC.sideRead, IPC.sideAsk, IPC.sideStop, IPC.sideRenew, IPC.sideClear, IPC.sideTake]),
    any: new Set([IPC.ticketsList, IPC.settingsRead, IPC.themesList, IPC.terminalRunning, IPC.systemClaudeInfo])
  }
}

const LEADS_TO: Record<Face, readonly AppPart[]> = { terminal: ['plan', 'folder'], ticket: ['settings', 'thread', 'worktrees'] }

export const ELSEWHERE = 'This chat is in another window.'
const NOT_HERE = 'This is done in the main window.'
export const NOT_ITS_FILE = 'This window opens only files of its own ticket.'
const NOT_ITS = 'This is not of the ticket in this window.'
/** One that this ticket was given before another one. */
const OLD_PULL = 'Another pull request was read for this ticket since. Press "Read again" to go on with this one.'
const WHY_NOT: Partial<Record<string, string>> = { [IPC.systemOpenFile]: NOT_ITS_FILE, [IPC.diffFile]: OLD_PULL, [IPC.diffAfter]: OLD_PULL, [IPC.diffSend]: OLD_PULL }
export const JUST_CAME = 'This window has just come to the front. Look at it, then press again.'
/** These answer with a reason, and never by throwing: after a throw the chip says that a change may have gone through. */
const ANSWERS: ReadonlySet<string> = new Set([IPC.terminalPasteImage, IPC.terminalDropFiles, IPC.jiraMove])
const refusal = (channel: string, reason: string): PasteResult => {
  if (ANSWERS.has(channel)) return { ok: false, reason }
  throw new Error(reason)
}

/** The page that a message came from. */
export const pageOf = (event: unknown): number | undefined => (event as { sender?: { id?: number } } | undefined)?.sender?.id

const FOR_FACE: Record<Face, { own: ReadonlySet<string>; any: ReadonlySet<string> }> = { terminal: { own: FOR_OWN, any: FOR_SMALL }, ticket: { own: FOR_TICKET, any: FOR_WHOLE } }
/** Undefined for a kind that has none: then it may ask for nothing. */
const listOf = (from: { is: 'small'; face: Face } | { is: 'page'; page: string }): { own: ReadonlySet<string>; any: ReadonlySet<string> } | undefined =>
  from.is === 'small' ? FOR_FACE[from.face] : Object.entries(FOR_PAGE).find(([page]) => page === from.page)?.[1]

/**
 * The part of the app's page that a window names, when it is one that its own buttons lead to. Undefined for any other: then the page opens as
 * it is. Some parts have the app say something of the ticket, such as that its folder is gone.
 */
export function partFrom(from: ReturnType<Windows['whose']>, part: unknown): AppPart | undefined {
  const may = from?.is === 'small' ? LEADS_TO[from.face] : from?.is === 'page' ? (Object.entries(FOR_PAGE).find(([page]) => page === from.page)?.[1].leadsTo ?? []) : []
  return may.find((p) => p === part)
}

/** From the page of a lead these name a ticket that is joined to it: each folder is asked for by itself, and each note is of one ticket. */
const OF_JOINED: ReadonlySet<string> = new Set([IPC.doneFolderAnswer, IPC.doneFolderUndo, IPC.doneFolderPutAway, IPC.newTicketNoteRead])

type Known = Pick<Windows, 'rowOf' | 'whose' | 'holderOf' | 'isResting' | 'cameByItself' | 'leavingFrom'>

/** Whether what a call names is of this ticket. Without one of these a window of a ticket makes none of its calls. */
export interface WhoseIsIt {
  isOwnFile?(ticketId: string, path: unknown): Promise<boolean>
  isOwnLink?(ticketId: string, url: unknown): Promise<boolean>
  /** A conversation or thread in Slack. */
  isOwnPlace?(ticketId: string, place: unknown): Promise<boolean>
  isOwnRepo?(ticketId: string, repo: unknown): Promise<boolean>
  /** A pull request that was read for this ticket last: main has those of all tickets in one place. */
  isOwnPull?(ticketId: string, on: unknown): Promise<boolean>
}
const isOnOwn = async (who: WhoseIsIt, ticketId: string, on: unknown): Promise<boolean | undefined> => on === ON_TICKET || who.isOwnPull?.(ticketId, on)
/** The calls whose words do not say it by themselves. */
const LOOKED_UP: Partial<Record<string, (who: WhoseIsIt, ticketId: string, args: unknown[]) => Promise<boolean | undefined> | undefined>> = {
  [IPC.systemOpenFile]: (who, id, [path]) => who.isOwnFile?.(id, path),
  [IPC.systemOpenLink]: (who, id, [url]) => who.isOwnLink?.(id, url),
  [IPC.slackReplyForget]: (who, id, [place]) => who.isOwnPlace?.(id, place),
  [IPC.worktreesList]: (who, id, [repo]) => who.isOwnRepo?.(id, repo),
  [IPC.diffFile]: (who, id, [, on]) => isOnOwn(who, id, on),
  [IPC.diffAfter]: (who, id, [, on]) => isOnOwn(who, id, on),
  [IPC.diffSend]: (who, id, [, review]) => isOnOwn(who, id, (review as { on?: unknown } | undefined)?.on)
}

/** Why this call is refused, or undefined when it may go on. */
export function whyRefused(windows: Known, channel: string, pageId: number | undefined, first: unknown): string | undefined {
  const from = windows.whose(pageId)
  // A page that main does not know, such as that of a window which has just closed.
  if (!from || pageId === undefined) return LAST_LETTERS.has(channel) && first !== undefined && first === windows.leavingFrom(pageId) ? undefined : ELSEWHERE
  if (from.is !== 'app') {
    const may = listOf(from)
    const isOwn = first === from.ticketId || (OF_JOINED.has(channel) && typeof first === 'string' && windows.rowOf(first) === from.ticketId)
    if (!may?.any.has(channel) && !(may?.own.has(channel) && isOwn)) return NOT_HERE
  }
  if ((PRESSED.has(channel) && windows.isResting(pageId)) || (NOT_BY_ITSELF.has(channel) && windows.cameByItself(pageId))) return JUST_CAME
  if (!FOR_HOLDER.has(channel)) return undefined
  if (typeof first !== 'string' || windows.holderOf(first)?.id !== pageId) return ELSEWHERE
  // It came to the front by itself, and nobody has chosen its terminal since.
  return TYPED.has(channel) && windows.isResting(pageId) ? ELSEWHERE : undefined
}

/** `ipcMain` behind the gate: every handler that is registered through it asks first. */
export function gated(ipcMain: IpcMainLike, windows: Known, { debug, ...who }: { debug?: (message: string) => void } & WhoseIsIt = {}): IpcMainLike {
  return {
    handle: (channel, fn) =>
      ipcMain.handle(channel, async (event, ...args) => {
        const why = whyRefused(windows, channel, pageOf(event), args[0])
        if (why !== undefined) return refusal(channel, why)
        const from = windows.whose(pageOf(event))
        const looksUp = from && from.is !== 'app' ? LOOKED_UP[channel] : undefined
        if (looksUp && from && from.is !== 'app' && !(await looksUp(who, from.ticketId, args))) return refusal(channel, WHY_NOT[channel] ?? NOT_ITS)
        return fn(event, ...args)
      }),
    on: (channel, fn) =>
      ipcMain.on(channel, (event, ...args) => {
        const why = whyRefused(windows, channel, pageOf(event), args[0])
        if (why === undefined) fn(event, ...args)
        else debug?.(`Refused ${channel}: ${why}`)
      })
  }
}
