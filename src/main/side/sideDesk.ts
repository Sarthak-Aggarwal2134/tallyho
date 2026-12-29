// The side conversations, one for each ticket at most. All that decides stands here: who may ask, which process answers and when it
// ends, what is kept, and what goes into the main session's prompt. No process outlives this desk (`stopAll`).
import { stat } from 'node:fs/promises'
import type { TdEvent } from '@shared/events'
import { PASTE_REFUSED, saysNoConversation } from '@shared/ipc'
import { otherThanAsked } from '@shared/modelChoice'
import { plainParagraphs, plainText } from '@shared/sanitize'
import { isSessionId } from '@shared/sessionId'
import { KEPT_TURNS, MAX_QUESTION_CHARS, type NoSide, type SideChat, type SideQuestion, type SideResult, type SideWords } from '@shared/sideChat'
import { shorten } from '@shared/text'
import { isTakenOver, sessionFolder, type Ticket } from '@shared/ticket'
import { buildSideArgs, buildSideEnv } from '../claude/args'
import type { Capabilities } from '../claude/capabilities'
import { lastUse } from '../claude/transcript'
import type { CommandOutcome, SessionManager } from '../sessions/sessionManager'
import { UnreadableFileError, writeText } from '../store/files'
import { hearLine } from '../usage/claude'
import { startMeter, type Meter } from '../usage/meter'
import { openSideFile, shownTurn, type KeptTurn, type SideFile } from './sideFiles'
import { startSide, type SideEnd, type SideProcess } from './sideProcess'
import type { CodeLoan, LendCode } from '../codeTool/codeLoan'
import { MAX_ABOUT_CHARS, questionMessage, sidePrompt } from './sidePrompt'
import { createSideReader, type SideReader } from './sideStream'

const MINUTE = 60_000
/** Anthropic keeps what a session has read for this long after its last use (measured, see the design). */
const WARM_MS = 60 * MINUTE

export interface SideLimits {
  /** Processes at the same time, of all tickets. */
  processes: number
  /** Without a question a process ends after this. */
  idleMs: number
  /** An answer of which nothing is heard for this long is ended, and so is one that takes longer than `answerMs` in all. */
  silentMs: number
  answerMs: number
  /** Words go to the window once in this time at most. */
  wordsMs: number
}
export const SIDE_LIMITS: SideLimits = { processes: 3, idleMs: 10 * MINUTE, silentMs: 3 * MINUTE, answerMs: 15 * MINUTE, wordsMs: 50 }

const CANNOT: Record<NoSide, string> = {
  'no-conversation': 'This ticket has no conversation yet. Start it and send its first message, then ask here.',
  'no-folder': "The ticket's folder is not there, so nothing can be asked. Resume the ticket to bring it back.",
  'no-claude': 'Claude Code was not found on this Mac.',
  'old-claude': 'This Claude Code is too old for a side conversation. Update it, then ask again.',
  unreadable: 'What was said here cannot be read, so nothing can be asked. The file is left as it is.'
}
const NO_VERSION = 'Claude Code could not be asked for its version. Try again.'
const AWAY = "The ticket's folder is being removed or made again. Ask again when that is done."
const BUSY = 'It is still answering. Wait for it, or press Stop.'
const ALL_BUSY = 'Side conversations of other tickets are still answering. Wait for one of them, or stop it.'
const STOPPED = 'It was stopped before it began.'
const CLOSING = 'The app is closing.'
const NOT_SAVED = 'The side conversation could not be saved. What was said stays here until the app is closed.'
const NO_RECORD = "Claude Code has no record of the main session's conversation, so nothing can branch off it."
const IN_THE_WAY = {
  question: 'Claude Code waits for an answer in the terminal. Give it first, then hand this over.',
  paste: 'Something else of the app is still being typed there. Try again in a moment.',
  text: "There may be text in Claude Code's prompt that was not sent. Send it, or press Ctrl+S in the terminal to put it aside, then hand this over."
}
const NOT_TYPED: Record<Exclude<CommandOutcome, 'ok'>, string> = {
  'not-running': 'The main session is not running. Resume it first, then hand this over.',
  'trust-question': `${PASTE_REFUSED.trustQuestion}.`,
  'not-ready': `${PASTE_REFUSED.notReady}. Try again in a moment.`,
  'text-in-prompt': IN_THE_WAY.text
}

export interface SideDeskDeps {
  root: string
  promptFile: string
  /** Claude Code's own folder with its records (claude/transcript.ts). */
  projects: string
  claude(): Promise<{ binary: string | null; caps: Capabilities | null }>
  ticket(id: string): Promise<Ticket | undefined>
  events(id: string): Promise<TdEvent[]>
  inTheWay: SessionManager['inTheWay']
  /** Without Enter, now or not at all. */
  paste: SessionManager['paste']
  onChanged(chat: SideChat): void
  onWords(words: SideWords): void
  /** Says something about a ticket that is no answer. */
  tell(ticketId: string, message: string): void
  onError(err: unknown): void
  /** What an answer cost. It is shown nowhere. */
  log(message: string): void
  now(): number
  /** The tool that asks the code index, for one process. Absent: none has it. */
  lendCode?: LendCode
  env?: NodeJS.ProcessEnv
  start?: typeof startSide
  limits?: Partial<SideLimits>
}

/** None of these rejects. */
export interface SideDesk {
  /** Starts nothing and spends nothing. */
  read(ticketId: string): Promise<SideChat>
  /** Only for a press of the user. */
  ask(ticketId: string, q: SideQuestion): Promise<SideResult>
  stop(ticketId: string): Promise<SideResult>
  renew(ticketId: string): Promise<SideResult>
  clear(ticketId: string): Promise<SideResult>
  handOver(ticketId: string, turnId: string): Promise<SideResult>
  /** Whether it has this question, also when that was taken away since. One that is still looked at is waited for. */
  wasAsked(ticketId: string, id: string): Promise<boolean>
  /** Each event of a ticket's main session, as it comes: whether that went on. */
  onEvent(ticketId: string, e: TdEvent): void
  /** A ticket has changed: done, or with another folder or conversation. */
  onTicket(t: Ticket): void
  /** Whatever runs for the ticket ends, also a question that is about to start something. Settles when it is gone. */
  leave(ticketId: string): Promise<void>
  /** A question is being answered, which `leave()` would stop. */
  isAnswering(ticketId: string): boolean
  /** Folders go or are made: `work` begins when nothing of these tickets reads any more, and nothing can be asked in them until it has ended. */
  away<T>(ticketIds: readonly string[], work: () => Promise<T>): Promise<T>
  /** For a quit: ends every process at once, and starts none any more. What it gives back settles when all that was said is saved; undefined when it is. */
  stopAll(): Promise<unknown> | undefined
}

/** What a process branched off, or is about to. */
interface Origin {
  sessionId: string
  cwd: string
  wasDone: boolean
}
interface Branch {
  origin: Origin
  model?: string
  process: SideProcess
  reader: SideReader
  meter: Meter
  since: number
  usedAt: number
  isBehind: boolean
  /** The ticket has another conversation by now: it answers what it was asked, and nothing more. */
  isOld: boolean
  isEnding: boolean
  idle?: ReturnType<typeof setTimeout>
}
/** A question that is being answered. */
interface Run {
  turn: KeptTurn
  origin: Origin
  branch?: Branch
  isOver: boolean
  silent?: ReturnType<typeof setTimeout>
  limit?: ReturnType<typeof setTimeout>
  /** While it is set, words wait for it. */
  words?: ReturnType<typeof setTimeout>
  hasNews: boolean
}
interface Talk {
  ticketId: string
  file: SideFile
  /** Every question of this run of the app and of the file, also after they were cleared. */
  seen: Set<string>
  /** A question that is looked at: whether anything can be asked at all. */
  asking?: { id: string; result: Promise<SideResult>; isOff: boolean }
  run?: Run
  branch?: Branch
  /** When a branch last read the main session: `since` is what it knew of that. */
  lastRead?: { at: number; since: number; sessionId: string; model?: string }
  /** The user knows that it cannot be saved. */
  isUnsaved: boolean
}

/** For the window, and in words. */
interface Refusal {
  cannot: NoSide
  reason: string
}
interface Ready {
  ticket: Ticket
  origin: Origin
  binary: string
}

const refused = (reason: string): SideResult => ({ ok: false, reason })
const OK: SideResult = { ok: true }
const reasonOf = (err: unknown, otherwise: string): string => (err instanceof UnreadableFileError ? err.message : otherwise)
const no = (cannot: NoSide, reason = CANNOT[cannot]): Refusal => ({ cannot, reason })
const isFolder = (path: string): Promise<boolean> => stat(path).then((s) => s.isDirectory(), () => false)

/** The main Claude has taken or said something. */
function wentOn(e: TdEvent): boolean {
  if ('agentId' in e && e.agentId !== undefined) return false
  return e.kind === 'prompt' || e.kind === 'tool-start' || e.kind === 'tool-end' || e.kind === 'turn-stop'
}

function whyEnded({ error, said, code }: SideEnd): string {
  if (error !== undefined) return `Claude Code could not be started: ${plainText(error)}`
  if (saysNoConversation(said)) return NO_RECORD
  return shorten(`Claude Code ended in the middle of the answer${code === null ? '' : `, with code ${code}`}${said === '' ? '.' : `: ${said}`}`, 400)
}

export function createSideDesk(deps: SideDeskDeps): SideDesk {
  const limits = { ...SIDE_LIMITS, ...deps.limits }
  const opened = new Map<string, Promise<Talk>>()
  /** Those of `opened` that were read. */
  const talks = new Map<string, Talk>()
  /** Every process that is not gone, also one that is being ended. */
  const branches = new Set<Branch>()
  /** Questions that are about to start one. */
  let coming = 0
  let isClosed = false
  const saving = new Set<Promise<unknown>>()
  /** Tickets whose folder goes or is made, once for each such work. */
  const folderless: string[] = []
  /** Counts what is asked and what is left, so that a question knows whether its ticket was left after it. */
  let moment = 0
  const leftAt = new Map<string, number>()

  function open(ticketId: string): Promise<Talk> {
    const known = opened.get(ticketId)
    if (known) return known
    const talk = openSideFile(deps.root, ticketId).then((file): Talk => {
      const t: Talk = { ticketId, file, seen: new Set(file.turns.map((x) => x.id)), isUnsaved: false }
      talks.set(ticketId, t)
      return t
    })
    opened.set(ticketId, talk)
    // Read again the next time: it may have been put right.
    talk.catch(() => opened.delete(ticketId))
    return talk
  }

  /** A quit waits for each of these. */
  function toDisk({ file }: Talk): Promise<void> {
    const saved = file.save()
    const settled = saved.catch(() => undefined).then(() => void saving.delete(settled))
    saving.add(settled)
    return saved
  }

  /** What was said stays on screen whatever happens here. */
  async function save(talk: Talk): Promise<void> {
    try {
      await toDisk(talk)
      talk.isUnsaved = false
    } catch (err) {
      deps.onError(err)
      if (!talk.isUnsaved) deps.tell(talk.ticketId, NOT_SAVED)
      talk.isUnsaved = true
    }
  }

  // What the window is shown

  const chatOf = (talk: Talk, more: Partial<SideChat> = {}): SideChat => {
    const { ticketId, file, branch } = talk
    return {
      ticketId,
      turns: file.turns.map(shownTurn),
      ...(branch && { knowsUntil: branch.since, ...(branch.isBehind && { isBehind: true }) }),
      ...(!branch && !talk.run && more)
    }
  }

  /** Whether something can be asked. It looks at files alone, and at what is known of Claude Code. */
  async function look(ticketId: string): Promise<Ready | Refusal> {
    const ticket = await deps.ticket(ticketId)
    const { sessionId } = ticket ?? {}
    const cwd = ticket && sessionFolder(ticket)
    if (!ticket || ticket.mergedInto !== undefined || sessionId === undefined || !isSessionId(sessionId)) return no('no-conversation')
    const log = (await deps.events(ticketId)).filter((e) => e.sessionId === sessionId)
    // Claude Code keeps no conversation in which nothing was sent. What was said before a session was taken over is in no log.
    if (!isTakenOver(ticket) && log.some((e) => e.kind === 'session-launched') && !log.some((e) => e.kind === 'prompt')) return no('no-conversation')
    if (cwd === undefined || ticket.folderRemoved || !(await isFolder(cwd))) return no('no-folder')
    const { binary, caps } = await deps.claude()
    if (binary === null) return no('no-claude')
    if (caps === null) return no('no-claude', NO_VERSION)
    return caps.sideChat ? { ticket, origin: { sessionId, cwd, wasDone: ticket.done }, binary } : no('old-claude')
  }

  /** What the next question comes upon while no process is there. */
  async function outlook(ticketId: string): Promise<Partial<SideChat>> {
    const ready = await look(ticketId)
    if ('cannot' in ready) return { cannot: ready.cannot }
    const last = await lastUse(deps.projects, ready.origin.cwd, ready.origin.sessionId)
    if (!last) return {}
    const { at, model } = last
    const isWarm = (when: number | undefined): boolean => when !== undefined && deps.now() >= when && deps.now() - when < WARM_MS
    // Kept for one model: another one has to read all of it.
    const isOther = model !== undefined && otherThanAsked({ model: ready.ticket.model }, { model, effort: null }).model !== undefined
    const read = talks.get(ticketId)?.lastRead
    // All of it, and as the next one would: with the same model, and the main session was not used after the branch began.
    const wasRead = read !== undefined && read.sessionId === ready.origin.sessionId && read.model === ready.ticket.model && at !== undefined && at <= read.since
    return { toRead: { tokens: last.tokens, isCold: !(isWarm(at) && !isOther) && !(wasRead && isWarm(read.at)) } }
  }
  const safeOutlook = (ticketId: string): Promise<Partial<SideChat>> =>
    outlook(ticketId).catch((err: unknown) => {
      deps.onError(err)
      return {}
    })

  function show(talk: Talk): void {
    if (isClosed) return
    if (talk.run || talk.branch) {
      if (talk.run) freshen(talk.run)
      return deps.onChanged(chatOf(talk))
    }
    // The turns as they are by then, so an older look never comes after a newer one.
    void safeOutlook(talk.ticketId).then((more) => isClosed || deps.onChanged(chatOf(talk, more)))
  }

  // An answer

  /** Takes the words so far into the turn. */
  function freshen(run: Run): boolean {
    const text = run.branch?.reader.answer().text ?? ''
    if (text === run.turn.answer) return false
    run.turn.answer = text
    return true
  }

  function sendWords(talk: Talk, run: Run): void {
    run.hasNews = false
    if (freshen(run)) deps.onWords({ ticketId: talk.ticketId, turnId: run.turn.id, answer: run.turn.answer })
    run.words = setTimeout(() => {
      run.words = undefined
      if (run.hasNews) sendWords(talk, run)
    }, limits.wordsMs)
  }

  function onNews(talk: Talk, run: Run): void {
    const { turn } = run
    const isFirst = turn.state === 'waiting' || turn.doing !== undefined
    turn.state = 'answering'
    delete turn.doing
    if (isFirst) show(talk)
    run.hasNews = true
    if (!run.words) sendWords(talk, run)
  }

  /** The one end of an answer, however it comes. Saved once what it gives back settles. */
  function over(talk: Talk, run: Run, state: 'done' | 'stopped' | 'failed', why?: string): Promise<void> {
    if (run.isOver) return Promise.resolve()
    run.isOver = true
    for (const t of [run.silent, run.limit, run.words]) clearTimeout(t)
    const { turn, branch } = run
    const { text, panel } = branch?.reader.answer() ?? { text: '' }
    turn.answer = text
    turn.state = state
    delete turn.doing
    if (why !== undefined) turn.why = why
    if (state === 'done') Object.assign(turn, panel)
    talk.run = undefined
    if (branch) {
      branch.usedAt = deps.now()
      if (state !== 'done' || branch.isOld) void end(talk, branch)
      else branch.idle = setTimeout(() => void end(talk, branch).then(() => show(talk)), limits.idleMs)
    }
    const saved = save(talk)
    show(talk)
    return saved
  }

  /** Ends a process. From here on nothing of it is heard. */
  function end(talk: Talk, branch: Branch): Promise<void> {
    if (!branch.isEnding) {
      branch.isEnding = true
      clearTimeout(branch.idle)
      if (talk.branch === branch) talk.branch = undefined
    }
    return branch.process.end()
  }

  function onLine(talk: Talk, branch: Branch, line: string): void {
    // What it says of the limits. That never throws.
    hearLine(line)
    branch.meter.take(line)
    if (branch.isEnding) return
    const run = talk.run?.branch === branch ? talk.run : undefined
    if (run) heard(talk, run)
    const all = branch.reader.take(line)
    if (branch.reader.hasBegun()) talk.lastRead = { at: deps.now(), since: branch.since, sessionId: branch.origin.sessionId, model: branch.model }
    for (const news of all) {
      if (news.is === 'stop') {
        // The process first: what is said about it can wait.
        void end(talk, branch)
        if (run) void over(talk, run, 'failed', news.why)
        else show(talk)
        return
      }
      if (news.is === 'over' && news.used) deps.log(`Side conversation: ${news.used.usd.toFixed(4)} USD at list price, ${news.used.tokens} tokens`)
      // Of a line that has ended the answer already.
      if (!run || run.isOver) continue
      if (news.is === 'words') onNews(talk, run)
      else if (news.is === 'doing') {
        run.turn.doing = branch.reader.doing()
        show(talk)
      } else if (news.failure !== undefined) void over(talk, run, 'failed', saysNoConversation(news.failure) ? NO_RECORD : news.failure)
      else {
        const { text, panel } = branch.reader.answer()
        void (text === '' && !panel ? over(talk, run, 'failed', 'Claude Code gave no answer.') : over(talk, run, 'done'))
      }
    }
  }

  function onGone(talk: Talk, branch: Branch, how: SideEnd): void {
    branches.delete(branch)
    branch.meter.end(branch.isEnding ? 'ended' : 'failed')
    if (branch.isEnding) return
    const run = talk.run?.branch === branch ? talk.run : undefined
    void end(talk, branch)
    if (run) void over(talk, run, 'failed', whyEnded(how))
    else show(talk)
  }

  const inMinutes = (ms: number): string => `${Math.max(1, Math.round(ms / MINUTE))} minutes`
  function heard(talk: Talk, run: Run): void {
    clearTimeout(run.silent)
    run.silent = setTimeout(() => void over(talk, run, 'failed', `Nothing was heard of Claude Code for ${inMinutes(limits.silentMs)}, so the app ended it. Ask again.`), limits.silentMs)
  }

  // A question

  const isFull = (): boolean => branches.size + coming > limits.processes
  /** Ends the processes that were not used for the longest time, until there is room for one that is coming. False when all are at work. */
  async function makeRoom(): Promise<boolean> {
    while (isFull()) {
      const all = [...branches]
      const going = all.find((b) => b.isEnding)
      const atWork = new Set([...talks.values()].map((t) => t.run?.branch))
      const [oldest] = all.filter((b) => !b.isEnding && !atWork.has(b)).sort((a, b) => a.usedAt - b.usedAt)
      if (going) await going.process.end()
      else if (oldest) {
        const its = [...talks.values()].find((t) => t.branch === oldest)!
        const gone = end(its, oldest)
        show(its)
        await gone
      } else return false
    }
    return true
  }

  /** Whether a new process could be there: with those that are not at work out of the way. */
  function hasRoom(): boolean {
    const atWork = [...talks.values()].filter((t) => t.run?.branch !== undefined).length
    return atWork + coming < limits.processes
  }

  /** `messageOf`: the question with all that a new branch is told, which hangs on the tools that it has. */
  async function begin(talk: Talk, run: Run, { ticket, origin, binary }: Ready, messageOf: (hasCode: boolean) => string): Promise<void> {
    let loan: CodeLoan | undefined
    try {
      if (!(await makeRoom())) return void (await over(talk, run, 'failed', ALL_BUSY))
      loan = ticket.repoPath === undefined ? undefined : await deps.lendCode?.({ folder: origin.cwd, repo: ticket.repoPath })
      const hasCode = loan !== undefined
      // A file for each of the two, as another ticket's process may be about to read the other.
      const systemPromptFile = hasCode ? deps.promptFile.replace(/(\.md)?$/, '-code$1') : deps.promptFile
      await writeText(systemPromptFile, sidePrompt(hasCode))
      // From here to the process nothing waits, so nothing can end this question unseen.
      if (run.isOver || isClosed) return
      const args = buildSideArgs({ sessionId: origin.sessionId, systemPromptFile, codeConfig: loan?.configFile, model: ticket.model, effort: ticket.effort })
      const now = deps.now()
      const reader = createSideReader({ hasCode })
      reader.begin(run.turn.id)
      const lent = loan
      const branch: Branch = {
        origin,
        model: ticket.model,
        reader,
        meter: startMeter('side'),
        since: now,
        usedAt: now,
        isBehind: false,
        isOld: false,
        isEnding: false,
        process: (deps.start ?? startSide)({
          binary,
          args,
          cwd: origin.cwd,
          env: buildSideEnv(deps.env ?? process.env),
          onLine: (line) => onLine(talk, branch, line),
          onEnd(how) {
            void lent?.end()
            onGone(talk, branch, how)
          }
        })
      }
      // From here on it ends with the process.
      loan = undefined
      branches.add(branch)
      talk.branch = run.branch = branch
      branch.process.ask(messageOf(hasCode), run.turn.id)
      show(talk)
    } catch (err) {
      deps.onError(err)
      await over(talk, run, 'failed', 'The side conversation could not be started.')
    } finally {
      void loan?.end()
      coming--
    }
  }

  /** Why a question that was pressed at `pressed` may not go on. */
  function notNow(ticketId: string, pressed: number): string | undefined {
    if (isClosed) return CLOSING
    if (folderless.includes(ticketId)) return AWAY
    return (leftAt.get(ticketId) ?? 0) > pressed ? STOPPED : undefined
  }

  async function accept(talk: Talk, q: SideQuestion, asking: NonNullable<Talk['asking']>, pressed: number): Promise<SideResult> {
    const ready = await look(talk.ticketId)
    const why = notNow(talk.ticketId, pressed) ?? (asking.isOff ? STOPPED : undefined)
    if (why !== undefined) return refused(why)
    if ('cannot' in ready) return refused(ready.reason)
    const { origin } = ready
    const fits = (b: Branch): boolean => !b.isOld && b.origin.sessionId === origin.sessionId && b.origin.cwd === origin.cwd
    if (talk.branch && !fits(talk.branch)) void end(talk, talk.branch)
    const { branch, file } = talk
    if (!branch && !hasRoom()) return refused(ALL_BUSY)

    // Nothing waits from here on: the question is there, and its place is taken.
    const about = shorten(plainText(q.about ?? ''), MAX_ABOUT_CHARS)
    const turn: KeptTurn = { id: q.id, at: deps.now(), question: plainParagraphs(q.text), ...(about !== '' && { about }), answer: '', state: 'waiting' }
    const before = file.turns.map(shownTurn)
    const messageOf = (hasCode: boolean): string => questionMessage({ text: turn.question, about }, { isFirst: !branch, before, hasCode })
    file.turns = [...file.turns, turn].slice(-KEPT_TURNS)
    talk.seen.add(q.id)
    const run: Run = { turn, origin, isOver: false, hasNews: false }
    talk.run = run
    run.limit = setTimeout(() => void over(talk, run, 'failed', `The answer took longer than ${inMinutes(limits.answerMs)}, so the app ended it. Ask for less at once.`), limits.answerMs)
    heard(talk, run)
    if (branch) {
      clearTimeout(branch.idle)
      branch.reader.begin(q.id)
      run.branch = branch
      branch.process.ask(messageOf(false), q.id)
    } else {
      coming++
      void begin(talk, run, ready, messageOf)
    }
    void save(talk)
    show(talk)
    return OK
  }

  /** Whatever runs for the ticket, or is about to. */
  function halt(talk: Talk): Promise<unknown> {
    if (talk.asking) talk.asking.isOff = true
    const { branch, run } = talk
    return Promise.all([run && over(talk, run, 'stopped'), branch && end(talk, branch)])
  }

  async function leave(ticketId: string): Promise<void> {
    leftAt.set(ticketId, ++moment)
    const talk = talks.get(ticketId)
    if (!talk) return
    const hadBranch = talk.branch !== undefined
    await halt(talk)
    if (hadBranch) show(talk)
  }

  /** The ticket has another conversation: the next question branches off that one. */
  function moved(talk: Talk): void {
    const { branch } = talk
    if (!branch) return
    branch.isOld = true
    if (talk.run) return
    void end(talk, branch)
    show(talk)
  }

  /** What cannot be read is said with its own words, and nothing is done. */
  const withTalk = async (ticketId: string, failed: string, fn: (talk: Talk) => Promise<SideResult> | SideResult): Promise<SideResult> => {
    let talk: Talk
    try {
      talk = await open(ticketId)
    } catch (err) {
      deps.onError(err)
      return refused(reasonOf(err, CANNOT.unreadable))
    }
    try {
      return await fn(talk)
    } catch (err) {
      deps.onError(err)
      return refused(reasonOf(err, failed))
    }
  }

  return {
    async read(ticketId) {
      const talk = await open(ticketId).catch((err: unknown) => void deps.onError(err))
      if (!talk) return { ticketId, turns: [], cannot: 'unreadable' }
      const more = talk.run || talk.branch ? {} : await safeOutlook(ticketId)
      if (talk.run) freshen(talk.run)
      return chatOf(talk, more)
    },

    ask(ticketId, q) {
      const pressed = ++moment
      return withTalk(ticketId, 'The question could not be asked. Try again.', (talk) => {
        if (talk.asking?.id === q.id) return talk.asking.result
        if (talk.seen.has(q.id)) return OK
        const why = notNow(ticketId, pressed)
        if (why !== undefined) return refused(why)
        if (talk.asking || talk.run) return refused(BUSY)
        if (plainParagraphs(q.text) === '') return refused('Write a question first.')
        if (q.text.length > MAX_QUESTION_CHARS) return refused(`A question has at most ${MAX_QUESTION_CHARS.toLocaleString('en-US')} characters.`)
        const asking: NonNullable<Talk['asking']> = { id: q.id, isOff: false, result: Promise.resolve(OK) }
        talk.asking = asking
        asking.result = accept(talk, q, asking, pressed).finally(() => (talk.asking = undefined))
        return asking.result
      })
    },

    stop: (ticketId) =>
      withTalk(ticketId, 'It could not be stopped.', (talk) => {
        if (talk.asking) talk.asking.isOff = true
        if (talk.run) void over(talk, talk.run, 'stopped')
        return OK
      }),

    renew: (ticketId) =>
      withTalk(ticketId, 'That did not work. Try again.', (talk) => {
        if (talk.asking || talk.run) return refused(BUSY)
        if (talk.branch) void end(talk, talk.branch)
        show(talk)
        return OK
      }),

    clear: (ticketId) =>
      withTalk(ticketId, 'It could not be cleared.', async (talk) => {
        void halt(talk)
        const { file } = talk
        const before = file.turns
        file.turns = []
        try {
          await toDisk(talk)
        } catch (err) {
          // Asked meanwhile.
          file.turns = [...before, ...file.turns]
          deps.onError(err)
          return refused(reasonOf(err, 'It could not be cleared, as the file could not be written.'))
        } finally {
          show(talk)
        }
        return OK
      }),

    handOver: (ticketId, turnId) =>
      withTalk(ticketId, 'It could not be handed over.', (talk) => {
        const turn = talk.file.turns.find((t) => t.id === turnId)
        if (turn?.forMain === undefined) return refused('There is nothing here to hand over any more.')
        // Right before the paste, in one go: a question of Claude's can come up at any time.
        const way = deps.inTheWay(ticketId)
        if (way !== undefined) return refused(IN_THE_WAY[way])
        const outcome = deps.paste(ticketId, turn.forMain)
        if (outcome !== 'ok') return refused(NOT_TYPED[outcome])
        turn.handedAt = deps.now()
        void save(talk)
        show(talk)
        return OK
      }),

    async wasAsked(ticketId, id) {
      const talk = await open(ticketId).catch(() => undefined)
      if (talk?.asking?.id === id) await talk.asking.result
      return talk?.seen.has(id) === true
    },

    onEvent(ticketId, e) {
      const talk = talks.get(ticketId)
      const branch = talk?.branch
      if (!talk || !branch) return
      if (e.sessionId !== branch.origin.sessionId) {
        // As the session manager has it: only the user's own prompt moves a ticket to another conversation.
        if (e.kind !== 'prompt' || e.fromHelper || !isSessionId(e.sessionId)) return
        moved(talk)
      } else if (!branch.isBehind && wentOn(e) && e.at > branch.since) {
        branch.isBehind = true
        show(talk)
      }
    },

    onTicket(t) {
      const talk = talks.get(t.id)
      const origin = talk?.run?.origin ?? talk?.branch?.origin
      // A question may be looked at just now, and would start something for a ticket that is over.
      if (!origin) {
        if (t.done || t.folderRemoved || t.mergedInto !== undefined) leftAt.set(t.id, ++moment)
        return
      }
      const isAway = t.folderRemoved || t.mergedInto !== undefined || sessionFolder(t) !== origin.cwd
      if (isAway || (t.done && !origin.wasDone)) void leave(t.id)
      else if (talk && t.sessionId !== origin.sessionId) moved(talk)
    },

    leave,
    isAnswering: (ticketId) => talks.get(ticketId)?.run !== undefined,

    async away(ticketIds, work) {
      folderless.push(...ticketIds)
      try {
        await Promise.all(ticketIds.map(leave))
        return await work()
      } finally {
        for (const id of ticketIds) folderless.splice(folderless.indexOf(id), 1)
      }
    },

    stopAll() {
      isClosed = true
      for (const talk of talks.values()) {
        if (talk.run) void over(talk, talk.run, 'stopped')
        if (talk.branch) void end(talk, talk.branch)
      }
      return saving.size === 0 ? undefined : Promise.all([...saving, ...[...branches].map((b) => b.process.end())])
    }
  }
}
