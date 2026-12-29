// Changing the status of a ticket's Jira issue, on the user's click and never otherwise: chooses the way to Jira, knows what
// it allowed when the list was last read, and takes over what Jira says afterwards (real-data design, section 12).
import { isStatusKnown, jiraSiteSchema, type JiraCredentials } from '@shared/jira'
import {
  ISSUE_KEY_PATTERN,
  LIST_KEEPS_MS,
  MAY_HAVE_GONE_THROUGH,
  NO_MOVES,
  NOT_FOUND_OUT,
  OUT_OF_DATE,
  type JiraMove,
  type JiraMoveResult,
  type JiraMoves,
  type JiraRoute,
  type JiraVia
} from '@shared/jiraMoves'
import type { Ticket } from '@shared/ticket'
import { UnreadableFileError, type TicketStore } from '../store/ticketStore'
import { DONE_IN_JIRA, NOT_IN_JIRA_LIST } from '../watcher/inbox'
import { issueStatus, JiraError, RefusedChangeError, refusalText, transitionIssue, transitionsOf, UnsureChangeError, type Refusal } from './jiraCloud'
import { givenUp, MAX_TRIES, sending, trying, withChange, withStatus } from './recentChange'

/** One issue, and nothing else of its ticket: both parts are checked, letter for letter. */
export interface JiraIssue {
  /** `team.atlassian.net` */
  site: string
  key: string
}

/** One way to Jira. Each rejects with a JiraError when Jira was not reached or refused; then nothing changed. */
export interface JiraWay {
  /** What Jira allows on the issue now, and its status when that could be read. Changes nothing. */
  read(issue: JiraIssue): Promise<{ status?: string; moves: JiraMove[] }>
  /** The status alone. Changes nothing. */
  status(issue: JiraIssue): Promise<string>
  /** Makes one move, at most once, and reads the issue again: `status` is what it said then. */
  move(issue: JiraIssue, id: string): Promise<MoveSent>
}

/**
 * What came back for a move that was sent. `made`: Jira itself took it. `refused`: Jira itself did not, in its own words.
 * `answered`: the connector said something, which proves neither. `unsure`: no answer came.
 */
export type MoveSent = { status?: string } & ({ how: 'made' } | ({ how: 'refused' } & Refusal) | { how: 'answered'; said: string; isError: boolean } | { how: 'unsure' })

export interface ClaudeWay extends JiraWay {
  /** Why this Claude Code cannot do it, in words for the user; undefined when it can. Starts nothing. */
  problem(): Promise<string | undefined>
  /** Ends every run. */
  stop(): void
}

export interface JiraMoveService {
  /** Whether the ticket's status can be changed from here, and how. Asks Jira nothing. */
  route(ticketId: string): Promise<JiraRoute>
  moves(ticketId: string): Promise<JiraMoves>
  /** Makes a move of the list that was last read for this ticket, while that is good. */
  move(ticketId: string, moveId: string): Promise<JiraMoveResult>
  /** Reads the issue of a ticket whose last change nobody saw the end of, three times at most for one change. Changes nothing in Jira. While that change still runs its own end is the answer, and nothing is read. */
  check(ticketId: string): Promise<JiraMoveResult>
  /** The same for every such ticket, one after the other: at the start of the app. Never rejects. */
  checkOpen(): Promise<void>
  /** Whether a change is under way: from before it is sent until the issue was read again. */
  isChanging(): boolean
  stop(): void
}

export interface JiraMovesDeps {
  store: Pick<TicketStore, 'list' | 'get' | 'update'>
  credentials(): Promise<JiraCredentials | null>
  claude: ClaudeWay
  isOnline(): boolean
  now(): number
  /** Called when the ticket has another status, or another mark of a change, so that the window shows it. */
  onTicketChanged(ticket: Ticket): void
  fetchImpl?: typeof fetch
}

export const OFFLINE = 'This Mac is offline. Try again when it is connected.'
const BUSY = 'Another change of this ticket is still running'

const refused = (reason: string): { ok: false; reason: string } => ({ ok: false, reason })
/** With the way to Jira itself, where the rest is to be seen or done. */
const seeJira = (reason: string): { ok: false; reason: string; opensJira: true } => ({ ok: false, reason, opensJira: true })

/**
 * Which issue a ticket is, by its key and its address. The two have to agree: a list of tickets can come from a model that
 * read other people's text, and the same key is another issue on another site.
 */
export function issueOf(t: Ticket): JiraIssue | undefined {
  if (t.source !== 'jira' || t.url === undefined || !ISSUE_KEY_PATTERN.test(t.key) || !URL.canParse(t.url)) return undefined
  const { origin, hostname, pathname } = new URL(t.url)
  return jiraSiteSchema.safeParse(origin).success && pathname === `/browse/${t.key}` ? { site: hostname, key: t.key } : undefined
}

/** Only what was written for the user. Anything else could carry a detail of the request. */
const reasonOf = (e: unknown, otherwise: string): string => (e instanceof JiraError || e instanceof UnreadableFileError ? e.message : otherwise)

const answerText = (said: string): string => (said === '' ? 'The connector gave no answer in words.' : `The connector answered: ${said}`)
const asSentence = (s: string): string => (/[.!?…]$/.test(s) ? s : `${s}.`)

/** One change that was sent. `before`: the status Jira gave with the list; undefined when it did not. */
interface Sent {
  to: string
  before: string | undefined
  stored: string | undefined
}

/** What is said of a change once the issue was read again: only what is known. `ticket` has the status that Jira gave. */
function outcomeOf(sent: MoveSent, status: string, { to, before, stored }: Sent, ticket: Ticket): JiraMoveResult {
  const says = `Jira says ${status} now.`
  const isThere = status === to
  // Whether the status shows that something was done. It does not when it is the one from before, or nobody knows that one.
  const isMoved = before !== undefined && status !== before
  if (isThere && isMoved) return { ok: true, ticket }
  switch (sent.how) {
    case 'made':
      // Jira may have moved it on by a rule of its own. But one that stands where it stood was not moved.
      return isThere || status !== stored ? { ok: true, ticket } : seeJira(`Jira took the change, but still says ${status}`)
    case 'refused': {
      const said = refusalText(sent)
      if (isThere && before === undefined) return { ok: true, ticket, said }
      return sent.needsDetails ? seeJira(said) : refused(said)
    }
    case 'answered': {
      const said = answerText(sent.said)
      if (isThere) return { ok: true, ticket, said }
      return isMoved && !sent.isError ? { ok: true, ticket } : seeJira(`${says} ${said}`)
    }
    case 'unsure':
      return isThere ? { ok: true, ticket, said: 'No answer came to the change itself.' } : seeJira(`${MAY_HAVE_GONE_THROUGH}. ${says} Look again in a moment.`)
  }
}

/** The same when the issue could not be read again. */
function unreadOutcomeOf(sent: MoveSent): JiraMoveResult {
  if (sent.how === 'refused') return sent.needsDetails ? seeJira(refusalText(sent)) : refused(refusalText(sent))
  if (sent.how === 'made') return seeJira('Jira took the change, but the app could not read the issue afterwards: look in Jira.')
  const answer = sent.how === 'answered' ? ` ${asSentence(answerText(sent.said))}` : ''
  return seeJira(`${MAY_HAVE_GONE_THROUGH}.${answer} The app could not read the issue again: look in Jira.`)
}

export function createJiraMoves(d: JiraMovesDeps): JiraMoveService {
  /** What Jira allowed when it was last asked, by ticket. A move uses its list up. */
  const lists = new Map<
    string,
    {
      via: JiraVia
      issue: JiraIssue
      /** The status Jira gave with it, and the one that the ticket had then: the same, unless the issue could not be read. */
      status: string | undefined
      shown: string | undefined
      at: number
      moves: JiraMove[]
    }
  >()
  const reading = new Map<string, Promise<JiraMoves>>()
  const checking = new Map<string, Promise<JiraMoveResult>>()
  const moving = new Map<string, Promise<JiraMoveResult>>()
  let isStopped = false

  const withToken = (c: JiraCredentials): JiraWay => ({
    async read({ key }) {
      const [status, moves] = await Promise.all([issueStatus(c, key, d.fetchImpl), transitionsOf(c, key, d.fetchImpl)])
      return { status, moves }
    },
    status: ({ key }) => issueStatus(c, key, d.fetchImpl),
    async move({ key }, id) {
      let how: 'made' | 'unsure' = 'made'
      try {
        await transitionIssue(c, key, id, d.fetchImpl)
      } catch (e) {
        if (!(e instanceof UnsureChangeError)) throw e
        how = 'unsure'
      }
      const status = await issueStatus(c, key, d.fetchImpl).catch(() => undefined)
      return { how, ...(status !== undefined && { status }) }
    }
  })

  /** With a token it is always the token, also when Jira refuses it: which way a change goes is never a surprise. */
  async function routeOf(ticketId: string): Promise<{ ok: true; via: JiraVia; way: JiraWay; issue: JiraIssue; ticket: Ticket } | { ok: false; reason: string }> {
    const ticket = await d.store.get(ticketId)
    if (ticket?.source !== 'jira') return refused('Only a Jira ticket has a status in Jira')
    const issue = issueOf(ticket)
    if (!issue) return refused('This ticket has no Jira address the app can use. Change its status in Jira.')
    const c = await d.credentials()
    if (c) {
      const site = new URL(c.site).hostname
      if (site !== issue.site) return refused(`This ticket is on ${issue.site}, and your Jira token is for ${site}. Change the status in Jira, or save a token for that site in Settings.`)
    } else {
      const problem = await d.claude.problem()
      if (problem !== undefined) return refused(problem)
    }
    if (!d.isOnline()) return refused(OFFLINE)
    return { ok: true, via: c ? 'api' : 'claude', way: c ? withToken(c) : d.claude, issue, ticket }
  }

  /** Every change of the ticket is told, also one of its mark alone: the window would wait for an end that came. */
  async function write(ticketId: string, change: (cur: Ticket) => Ticket): Promise<Ticket> {
    let before = ''
    const ticket = await d.store.update(ticketId, (cur) => {
      before = JSON.stringify(cur)
      return change(cur)
    })
    if (JSON.stringify(ticket) !== before) d.onTicketChanged(ticket)
    return ticket
  }
  /** The status is all that is taken over: whether the ticket is done here is the user's to say. */
  const takeOver = (ticketId: string, status: string): Promise<Ticket> => write(ticketId, (cur) => withStatus(cur, status, d.now()))

  async function read(ticketId: string): Promise<JiraMoves> {
    lists.delete(ticketId)
    // A read of its issue is under way: the list would come with a status that is about to change.
    await checking.get(ticketId)
    const r = await routeOf(ticketId)
    if (!r.ok) return r
    const { status, moves } = await r.way.read(r.issue)
    // Of the ticket as it is by now: a sync can have come while Jira was read.
    const { sourceStatus: shown } = status === undefined ? ((await d.store.get(ticketId)) ?? r.ticket) : await takeOver(ticketId, status)
    if (moves.length === 0) return refused(NO_MOVES)
    lists.set(ticketId, { via: r.via, issue: r.issue, status, shown, at: d.now(), moves })
    return { ok: true, via: r.via, current: shown ?? 'Unknown', moves }
  }

  async function checkOnce(ticketId: string): Promise<JiraMoveResult> {
    // The list that is being read brings the status too.
    await reading.get(ticketId)
    if ((await d.store.get(ticketId))?.jiraChange?.isLost) return seeJira(NOT_FOUND_OUT)
    const r = await routeOf(ticketId)
    if (!r.ok) return r
    if (!r.ticket.jiraChange?.isOpen) return { ok: true, ticket: r.ticket }
    const giveUp = async (): Promise<JiraMoveResult> => (await write(ticketId, givenUp), seeJira(NOT_FOUND_OUT))
    const { tries = 0 } = r.ticket.jiraChange
    if (tries >= MAX_TRIES) return giveUp()
    // Nothing for the window: only the next start needs to know.
    await d.store.update(ticketId, trying)
    let status: string
    try {
      status = await r.way.status(r.issue)
    } catch (e) {
      // A list can have answered it meanwhile.
      const now = await d.store.get(ticketId)
      if (now && isStatusKnown(now)) return { ok: true, ticket: now }
      // Ended by the app itself it says nothing of the issue. It counts, and the next start gives up without another one.
      if (tries + 1 < MAX_TRIES || isStopped) throw e
      return giveUp()
    }
    return { ok: true, ticket: await takeOver(ticketId, status) }
  }

  function check(ticketId: string): Promise<JiraMoveResult> {
    // Another window has sent it, or the page has changed windows since: its end is what is asked for.
    const running = moving.get(ticketId) ?? checking.get(ticketId)
    if (running) return running
    const mine = checkOnce(ticketId)
      .catch((e: unknown) => refused(reasonOf(e, 'The app could not read the issue. Look in Jira, or try again.')))
      .finally(() => checking.delete(ticketId))
    checking.set(ticketId, mine)
    return mine
  }

  async function moveOnce(ticketId: string, moveId: string): Promise<JiraMoveResult> {
    const list = lists.get(ticketId)
    const chosen = list?.moves.find((m) => m.id === moveId)
    if (!list || !chosen) return refused(OUT_OF_DATE)
    if (chosen.needsFields) return seeJira('This change needs more details, which only Jira can take')
    const r = await routeOf(ticketId)
    if (!r.ok) return r
    // Also the way: Claude Code has shown that it asks the guard only when the list came from it.
    const isSame = r.via === list.via && r.issue.site === list.issue.site && r.issue.key === list.issue.key && r.ticket.sourceStatus === list.shown
    if (!isSame || Math.abs(d.now() - list.at) >= LIST_KEEPS_MS) return refused(OUT_OF_DATE)
    // Used up before it is sent, whatever comes of it: the next change needs a new list and a new click.
    lists.delete(ticketId)

    // What it replaces, in Jira's words: the app's own never come back in a list.
    const isOwnWords = list.shown === NOT_IN_JIRA_LIST || list.shown === DONE_IN_JIRA
    const replaced = list.status ?? (isOwnWords ? undefined : list.shown)
    let before: Ticket['jiraChange']
    try {
      await write(ticketId, (cur) => {
        before = cur.jiraChange
        return sending(cur, replaced, d.now())
      })
    } catch {
      return refused('The app could not save the ticket, so nothing was sent to Jira')
    }
    // Of the mark alone nothing is said when it cannot be written: the next start asks Jira.
    const takeBack = (): Promise<unknown> => write(ticketId, (cur) => withChange(cur, before)).catch(() => undefined)

    let sent: MoveSent
    try {
      sent = await r.way.move(r.issue, chosen.id)
    } catch (e) {
      // An error of another kind says nothing of how far it came.
      if (!(e instanceof JiraError) || e instanceof UnsureChangeError) return seeJira(`${MAY_HAVE_GONE_THROUGH}. Look in Jira.`)
      await takeBack()
      return e instanceof RefusedChangeError && e.needsDetails ? seeJira(e.message) : refused(e.message)
    }
    const { status } = sent
    // The mark stays, also beside a refusal: nobody read the issue after it, and its words came through the connector.
    if (status === undefined) return unreadOutcomeOf(sent)
    // One that changed nothing leaves what was known of those before it, with its time.
    const ticket = await write(ticketId, (cur) => withStatus(status === list.shown ? withChange(cur, before) : cur, status, d.now())).catch(() => undefined)
    if (!ticket) return refused(`Jira says ${status} now, but the app could not save that`)
    return outcomeOf(sent, status, { to: chosen.to, before: list.status, stored: list.shown }, ticket)
  }

  return {
    async route(ticketId) {
      try {
        const r = await routeOf(ticketId)
        return r.ok ? { ok: true, via: r.via } : r
      } catch (e) {
        return refused(reasonOf(e, "The app couldn't look this ticket up"))
      }
    },

    moves(ticketId) {
      if (moving.has(ticketId)) return Promise.resolve(refused(BUSY))
      const running = reading.get(ticketId)
      if (running) return running
      const mine = read(ticketId)
        .catch((e: unknown) => refused(reasonOf(e, "The app couldn't read the status changes")))
        .finally(() => reading.delete(ticketId))
      reading.set(ticketId, mine)
      return mine
    },

    move(ticketId, moveId) {
      if (moving.has(ticketId) || reading.has(ticketId) || checking.has(ticketId)) return Promise.resolve(refused(BUSY))
      const mine = moveOnce(ticketId, moveId)
        .catch((e: unknown) => refused(reasonOf(e, 'The status could not be changed')))
        .finally(() => moving.delete(ticketId))
      moving.set(ticketId, mine)
      return mine
    },

    check,

    async checkOpen() {
      // `list` has none that went into another ticket.
      const open = (await d.store.list().catch(() => [])).filter((t) => !t.done && t.jiraChange?.isOpen)
      for (const t of open) if (!isStopped) await check(t.id)
    },

    isChanging: () => moving.size > 0,

    stop() {
      isStopped = true
      d.claude.stop()
    }
  }
}
