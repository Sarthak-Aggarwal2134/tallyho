// The plans that Claude presents, each held open until it is answered. The terminal asks the same question all the while, so letting
// go of one (an answer without a decision) is always safe. An approval is made in one place, `approve()`, for the click on that plan.
import { randomUUID } from 'node:crypto'
import type { TdEvent } from '@shared/events'
import { PASTE_REFUSED } from '@shared/ipc'
import { TEXT_IN_PROMPT } from '@shared/planRequest'
import { canSendAgain, draftMessage, forTerminal, KEPT_PLANS, MAX_COMMENTS, onlyInTerminal, sentBackMessage, stateOf, tooLong, unsentOf, type Approval, type PlanComment, type PlanCommentInput, type PlanResult, type PlanState, type PlanVersion, type TicketPlan } from '@shared/plans'
import { cleanPlan, planParts } from '@shared/planSteps'
import { plainParagraphs } from '@shared/sanitize'
import type { Ticket } from '@shared/ticket'
import type { CommandOutcome } from '../sessions/sessionManager'
import { openPlanFile, type PlanBook, type PlanFile } from './planFiles'
import { planOnDisk } from './planOnDisk'

export const PLAN_TOOL = 'ExitPlanMode'

/** A request of Claude Code's that stays open, for a plan or another question (questions/questionDesk.ts). The server has checked whose it is. */
export interface HeldRequest {
  ticketId: string
  /** What Claude Code posted; nothing about it is known. */
  body: unknown
  /** Answers it, once. False when nobody waits for that any more: nothing was sent then. */
  answer(json: string): boolean
  /** It went away without an answer: Claude Code closed it, or its process is gone. */
  onGone(cb: () => void): void
}

/** No decision: the question is left to the terminal. */
const NO_DECISION = '{}'
const decision = (d: Record<string, unknown>): string => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: d } })
/** Always one of them, as Claude Code otherwise goes back to the mode it had before, which may ask less than the button says. */
const MODE: Record<Approval, string> = { ask: 'default', edit: 'acceptEdits' }

/** Claude Code tells of an approval that it took within a moment (0.02 s, measured). */
const CONFIRM_MS = 5000
const NOT_TYPED: Record<Exclude<CommandOutcome, 'ok'>, string> = {
  'not-running': 'Resume the session first. Your comments stay here.',
  'trust-question': `${PASTE_REFUSED.trustQuestion}.`,
  'not-ready': `${PASTE_REFUSED.notReady}. Try again in a moment.`,
  'text-in-prompt': TEXT_IN_PROMPT
}
const NOT_OPEN = 'This plan is no longer open. Look in the terminal.'
const NOT_SAME = {
  changed: 'You changed this plan in the terminal. Approve it there.',
  unread: 'The app cannot see whether you changed this plan in the terminal. Approve it there.'
}
const OLDER_WORDS = 'The plan may have changed in the terminal, so your comments may be about older words.'

interface Hold {
  planId: string
  request: HeldRequest
  /** As Claude Code gave it, for the approval: what is saved and shown may be cut and cleaned. */
  input: Record<string, unknown>
  /** The plan in `input`. */
  plan: string
  /** An approval of it is being looked at: of two clicks the first one counts. */
  isClicked?: true
}

export interface PlanDesk {
  /** A plan was presented. */
  present(request: HeldRequest): void
  /** Each event of a ticket's own process, as it comes. */
  onEvent(ticketId: string, e: TdEvent): void
  /** The plans about which there is something to do or to know, of these tickets. */
  list(ticketIds: string[]): Promise<TicketPlan[]>
  /** The kept plans before the latest one, oldest first, to be read again. */
  earlier(ticketId: string): Promise<TicketPlan[]>
  /** The user's comment as it is now, with each letter. On disk once this resolves. */
  comment(ticketId: string, c: PlanCommentInput): Promise<PlanResult>
  /** A comment that was sent with an earlier version counts as not sent again. Nothing is sent. */
  unsend(ticketId: string, commentId: string): Promise<PlanResult>
  /** Only for the user's click on the plan with this id, and only while that very plan waits. */
  approve(ticketId: string, planId: string, how: Approval): Promise<PlanResult>
  /** With all comments that are not sent. They are on disk before. A plan that was changed in the terminal meanwhile only gives a note. */
  sendBack(ticketId: string, planId: string): Promise<PlanResult>
  /** Types the comments into the terminal as a draft, once the plan is no longer open. */
  toTerminal(ticketId: string, planId: string): Promise<PlanResult>
  /** The tickets whose process is alive have changed. */
  onRunning(ticketIds: string[]): void
}

export interface PlanDeskDeps {
  root: string
  /** Where Claude Code keeps its plans (planOnDisk.ts). */
  claudePlans: string
  ticket(id: string): Promise<Ticket | undefined>
  /** The ticket's latest plan has changed. */
  onChanged(plan: TicketPlan): void
  /** A paste without Enter, now or not at all. */
  paste(ticketId: string, text: string): CommandOutcome
  /** Claude Code may have a question on screen. */
  hasQuestion(ticketId: string): Promise<boolean>
  now(): number
  /** What went wrong with a file, in words for the user (an UnreadableFileError) or not. */
  onError(err: unknown): void
  confirmMs?: number
}

/** What was asked: only the main Claude's plan, with a text. Everything else is not for the app. */
function planIn(body: unknown): { sessionId: string; input: Record<string, unknown>; plan: string } | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const { tool_name: tool, tool_input: input, session_id: sessionId, agent_id: helper } = body as Record<string, unknown>
  if (tool !== PLAN_TOOL || typeof sessionId !== 'string' || (helper !== undefined && helper !== '')) return undefined
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return undefined
  const plan = (input as Record<string, unknown>)['plan']
  return typeof plan === 'string' ? { sessionId, input: input as Record<string, unknown>, plan } : undefined
}

/** What a state means after a start of the app: it was not there meanwhile, and nothing waits for it any more. */
const LEFT: Record<string, PlanState> = { open: 'closed', approving: 'not-taken', sent: 'unanswered' }

/** Not those that an older version was sent back with. */
function commentsFor({ versions, comments }: PlanBook): PlanComment[] {
  const [v, before] = [versions.at(-1), versions.at(-2)]
  const beside = [v?.id, ...(v !== undefined && v.version > 1 ? [before?.id] : [])]
  return comments.filter((c) => c.sentWith === undefined || beside.includes(c.sentWith))
}

export function createPlanDesk(deps: PlanDeskDeps): PlanDesk {
  /** One for each ticket at most: a ticket has one process. */
  const holds = new Map<string, Hold>()
  const files = new Map<string, Promise<PlanFile>>()
  /** Those of `files` that were read. */
  const open = new Map<string, PlanFile>()
  /** The main Claude's last call that presented a plan. */
  const calls = new Map<string, string>()
  /** The plan that was presented last in this run of the app, and its call, as far as the log knows. */
  const current = new Map<string, { planId: string; callId?: string }>()
  let running: string[] = []

  function fileOf(ticketId: string): Promise<PlanFile> {
    const known = files.get(ticketId)
    if (known) return known
    const file = openPlanFile(deps.root, ticketId).then((f) => {
      for (const v of f.book.versions) v.state = LEFT[v.state] ?? v.state
      // The draft went with the terminal.
      const typed = f.book.versions.filter((v) => v.isTyped)
      for (const v of typed) delete v.isTyped
      for (const c of f.book.comments) if (typed.some((v) => v.id === c.sentWith)) delete c.sentWith
      open.set(ticketId, f)
      return f
    })
    files.set(ticketId, file)
    file.catch(() => files.delete(ticketId))
    return file
  }

  const latest = (ticketId: string): PlanVersion | undefined => open.get(ticketId)?.book.versions.at(-1)

  const planOf = (ticketId: string, v: PlanVersion, comments: PlanComment[]): TicketPlan => {
    const { id, version, at, text, isCut, hadHidden, noCopy, isTyped } = v
    return { ticketId, id, version, at, text, state: stateOf(v), ...(isCut && { isCut }), ...(hadHidden && { hadHidden }), ...(noCopy && { noCopy }), ...(isTyped && { isTyped }), comments: comments.map((c) => ({ ...c })) }
  }
  function viewOf(ticketId: string): TicketPlan | undefined {
    const v = latest(ticketId)
    return v && planOf(ticketId, v, commentsFor(open.get(ticketId)!.book))
  }
  const tell = (ticketId: string): void => {
    const view = viewOf(ticketId)
    if (view) deps.onChanged(view)
  }

  function become(ticketId: string, planId: string, state: PlanState): void {
    const v = latest(ticketId)
    if (!v || v.id !== planId || v.state === state) return
    v.state = state
    open.get(ticketId)!.saveVersions().catch(deps.onError)
    tell(ticketId)
  }

  /** What was sent did not reach Claude: it is to be sent again. */
  function takeBack(ticketId: string, planId: string): void {
    const file = open.get(ticketId)!
    const sent = file.book.comments.filter((c) => c.sentWith === planId)
    if (sent.length === 0) return
    for (const c of sent) delete c.sentWith
    file.saveComments().catch(deps.onError)
  }

  /** `isSent`: the user has sent a message since, so the draft too, as far as anybody can know. Otherwise it is gone, or was not sent. */
  function draftOver(ticketId: string, isSent: boolean): void {
    const v = latest(ticketId)
    if (!v?.isTyped) return
    delete v.isTyped
    if (!isSent) takeBack(ticketId, v.id)
    open.get(ticketId)!.saveVersions().catch(deps.onError)
    tell(ticketId)
  }

  /** Every way out but the user's own answer. */
  function letGo(ticketId: string, state: PlanState = 'closed'): void {
    const hold = holds.get(ticketId)
    if (!hold) return
    holds.delete(ticketId)
    hold.request.answer(NO_DECISION)
    become(ticketId, hold.planId, state)
  }

  async function record(hold: Hold, sessionId: string, plan: string): Promise<void> {
    const { ticketId } = hold.request
    const [ticket, file] = [await deps.ticket(ticketId), await fileOf(ticketId)]
    if (holds.get(ticketId) !== hold) return
    if (!ticket || ticket.done || ticket.mergedInto !== undefined) return letGo(ticketId)
    draftOver(ticketId, false)
    const { text, isCut, hadHidden } = cleanPlan(plan)
    const before = file.book.versions.at(-1)
    // The same plan, changed, until one is approved.
    const version = before && before.sessionId === sessionId && before.state !== 'approved' ? before.version + 1 : 1
    const v: PlanVersion = { id: hold.planId, version, sessionId, at: deps.now(), text, state: 'open', ...(isCut && { isCut }), ...(hadHidden && { hadHidden }), ...(ticket.startMode === 'no-copy' && { noCopy: true }) }
    file.book.versions = [...file.book.versions, v].slice(-KEPT_PLANS)
    const isKept = (id: string): boolean => file.book.versions.some((x) => x.id === id)
    file.book.comments = file.book.comments.filter((c) => c.sentWith === undefined || isKept(c.sentWith))
    await Promise.all([file.saveVersions(), file.saveComments()])
    tell(ticketId)
  }

  /** The main Claude does something else: its question is answered. */
  function goesOn(ticketId: string): void {
    letGo(ticketId)
    if (latest(ticketId)?.state === 'approving') become(ticketId, latest(ticketId)!.id, 'not-taken')
  }
  function turnEnded(ticketId: string): void {
    goesOn(ticketId)
    if (latest(ticketId)?.state === 'sent') become(ticketId, latest(ticketId)!.id, 'unanswered')
  }
  /** The only sign that a plan was approved, wherever that was. */
  function callEnded(ticketId: string, planId: string, isApproved: boolean): void {
    if (!isApproved) return goesOn(ticketId)
    letGo(ticketId, 'approved')
    const v = latest(ticketId)
    if (v?.id !== planId || v.state === 'approved') return
    // Approved in the terminal, faster than the comments from here.
    if (v.state === 'sent') takeBack(ticketId, planId)
    become(ticketId, planId, 'approved')
  }

  /** The request that waits for an answer to this very plan. */
  function waitingFor(ticketId: string, planId: string): { hold: Hold; v: PlanVersion } | undefined {
    const [hold, v] = [holds.get(ticketId), latest(ticketId)]
    return hold && v && hold.planId === planId && v.id === planId && v.state === 'open' ? { hold, v } : undefined
  }
  /** Whether the plan is still the one that was presented. A Claude Code that names no file for it cannot be asked. */
  const compare = async ({ input, plan }: Hold): Promise<'same' | 'changed' | 'unread'> => ('planFilePath' in input ? planOnDisk(deps.claudePlans, input['planFilePath'], plan) : 'same')

  /** Takes the request out before it is answered, so nothing can answer it twice. */
  function answer(ticketId: string, { hold }: { hold: Hold }, json: string): boolean {
    holds.delete(ticketId)
    if (hold.request.answer(json)) return true
    become(ticketId, hold.planId, 'closed')
    return false
  }
  const refused = (reason: string): PlanResult => ({ ok: false, reason })

  return {
    present(request) {
      const { ticketId } = request
      const asked = planIn(request.body)
      if (!asked || asked.plan.trim() === '') return void request.answer(NO_DECISION)
      // A newer one: nobody can answer the one before any more.
      letGo(ticketId)
      const callId = calls.get(ticketId)
      const hold: Hold = { planId: randomUUID(), request, input: asked.input, plan: asked.plan }
      holds.set(ticketId, hold)
      current.set(ticketId, { planId: hold.planId, ...(callId !== undefined && { callId }) })
      request.onGone(() => {
        if (holds.get(ticketId) === hold) letGo(ticketId)
      })
      record(hold, asked.sessionId, asked.plan).catch((err: unknown) => {
        deps.onError(err)
        if (holds.get(ticketId) === hold) letGo(ticketId)
      })
    },

    onEvent(ticketId, e) {
      // What a helper does says nothing about the main Claude's question.
      if ('agentId' in e && e.agentId !== undefined) return
      const its = current.get(ticketId)
      if (e.kind === 'tool-start') {
        if (e.tool === PLAN_TOOL) calls.set(ticketId, e.toolUseId)
        // Its own call, told of late, is no next one.
        if (its && (e.toolUseId === its.callId || (e.tool === PLAN_TOOL && its.callId === undefined))) return
        goesOn(ticketId)
      } else if (e.kind === 'tool-end') {
        if (its && e.tool === PLAN_TOOL && (its.callId === undefined || e.toolUseId === its.callId)) callEnded(ticketId, its.planId, e.ok !== false)
      } else if (e.kind === 'turn-stop' || e.kind === 'turn-failed' || e.kind === 'interrupt' || e.kind === 'session-end' || e.kind === 'session-launched') {
        // A message is none of these signs: it can be sent while the question is still there.
        turnEnded(ticketId)
        if (e.kind === 'session-end') draftOver(ticketId, false)
      } else if (e.kind === 'prompt' && !e.fromHelper) draftOver(ticketId, true)
    },

    onRunning(ids) {
      for (const id of running.filter((r) => !ids.includes(r))) {
        turnEnded(id)
        draftOver(id, false)
      }
      running = ids
    },

    async list(ticketIds) {
      // One that cannot be read must not hide the others.
      await Promise.all(ticketIds.map((id) => fileOf(id).catch(deps.onError)))
      return ticketIds.flatMap((id) => viewOf(id) ?? [])
    },

    async earlier(ticketId) {
      const { versions, comments } = (await fileOf(ticketId)).book
      return versions.slice(0, -1).map((v) => planOf(ticketId, v, comments.filter((c) => c.planId === v.id || c.sentWith === v.id)))
    },

    async comment(ticketId, { id, planId, step, text }) {
      const file = await fileOf(ticketId)
      const { book } = file
      const words = plainParagraphs(text)
      const known = book.comments.find((c) => c.id === id)
      if (words === '') {
        if (!known) return { ok: true }
        book.comments = book.comments.filter((c) => c !== known)
      } else if (known) {
        if (known.sentWith !== undefined) return refused('This comment is sent already.')
        known.text = words
      } else {
        const v = book.versions.find((x) => x.id === planId)
        const at = v && planParts(v.text).steps.find((s) => s.n === step)
        if (!v || (step !== null && !at)) return refused('This plan is not kept any more, so nothing was saved.')
        if (book.comments.length >= MAX_COMMENTS) return refused(`At most ${MAX_COMMENTS} comments are kept. Remove one first.`)
        book.comments = [...book.comments, { id, planId, version: v.version, step, title: at?.title ?? '', text: words, at: deps.now() }]
      }
      // Told of also when it could not be saved: it counts here all the same, and what the window does not show nobody can remove.
      await file.saveComments().finally(() => tell(ticketId))
      return { ok: true }
    },

    async unsend(ticketId, commentId) {
      const file = await fileOf(ticketId)
      const view = viewOf(ticketId)
      const c = file.book.comments.find((x) => x.id === commentId)
      if (!view || !c || !canSendAgain(view, c)) return refused('This comment cannot be sent again now.')
      delete c.sentWith
      await file.saveComments().finally(() => tell(ticketId))
      return { ok: true }
    },

    async approve(ticketId, planId, how) {
      // As a comment does, so one that was written before the click counts.
      await fileOf(ticketId)
      const ready = (): { hold: Hold; v: PlanVersion } | string => {
        const waiting = waitingFor(ticketId, planId)
        if (!waiting) return NOT_OPEN
        return onlyInTerminal(waiting.v) ?? (unsentOf(open.get(ticketId)!.book.comments).length > 0 ? 'Send or remove your comments first.' : waiting)
      }
      const clicked = ready()
      if (typeof clicked === 'string') return refused(clicked)
      if (clicked.hold.isClicked) return refused('Your first click on this plan is still on its way.')
      clicked.hold.isClicked = true
      const found = await compare(clicked.hold).finally(() => delete clicked.hold.isClicked)
      // Asked again: anything can have happened meanwhile. From here on nothing waits until the answer is sent.
      const waiting = ready()
      if (typeof waiting === 'string') return refused(waiting)
      if (found !== 'same') return refused(NOT_SAME[found])
      const allow = decision({ behavior: 'allow', updatedInput: waiting.hold.input, updatedPermissions: [{ type: 'setMode', mode: MODE[how], destination: 'session' }] })
      if (!answer(ticketId, waiting, allow)) return refused(NOT_OPEN)
      become(ticketId, planId, 'approving')
      setTimeout(() => {
        if (latest(ticketId)?.state === 'approving') become(ticketId, planId, 'not-taken')
      }, deps.confirmMs ?? CONFIRM_MS).unref()
      return { ok: true }
    },

    async sendBack(ticketId, planId) {
      const file = await fileOf(ticketId)
      const first = waitingFor(ticketId, planId)
      if (!first) return refused(NOT_OPEN)
      const seen = JSON.stringify(unsentOf(file.book.comments))
      await file.saveComments()
      const isSame = (await compare(first.hold)) === 'same'
      // Closed, or changed, meanwhile.
      const waiting = waitingFor(ticketId, planId)
      if (!waiting) return refused(NOT_OPEN)
      const comments = unsentOf(file.book.comments)
      if (comments.length === 0) return refused('Write a comment first.')
      if (JSON.stringify(comments) !== seen) return refused('Your comments have just changed. Look at them, then send them again.')
      const message = sentBackMessage(waiting.v, comments)
      const why = tooLong(message)
      if (why !== undefined) return refused(why)
      if (!answer(ticketId, waiting, decision({ behavior: 'deny', message }))) return refused(NOT_OPEN)
      for (const c of comments) c.sentWith = planId
      become(ticketId, planId, 'sent')
      file.saveComments().catch(deps.onError)
      return { ok: true, ...(!isSame && { note: OLDER_WORDS }) }
    },

    async toTerminal(ticketId, planId) {
      // First: after a quit the log can still say that a question is open.
      if (!running.includes(ticketId)) return refused(NOT_TYPED['not-running'])
      const file = await fileOf(ticketId)
      await file.saveComments()
      // Last, right before the paste: a question can come up while the file is written.
      if (await deps.hasQuestion(ticketId)) return refused('Claude Code may have a question open. Answer it in the terminal first.')
      const view = viewOf(ticketId)
      const v = latest(ticketId)
      const comments = view && view.id === planId ? forTerminal(view) : []
      if (!v || comments.length === 0) return refused('There is no comment here that can go into the terminal now.')
      const draft = draftMessage(v, comments)
      const why = tooLong(draft)
      if (why !== undefined) return refused(why)
      const outcome = deps.paste(ticketId, draft)
      if (outcome !== 'ok') return refused(NOT_TYPED[outcome])
      for (const c of file.book.comments) if (comments.some((x) => x.id === c.id)) c.sentWith = planId
      v.isTyped = true
      if (v.state !== 'approved') v.state = 'closed'
      file.saveComments().catch(deps.onError)
      file.saveVersions().catch(deps.onError)
      tell(ticketId)
      return { ok: true }
    }
  }
}
