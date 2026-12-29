// A search in all of Slack or Jira, and the question for everybody's tasks under an epic: for a click of the user and never by itself. Jira is
// asked by the app where there is a token; the rest is one guarded run of Claude Code (claudeSearch.ts). One at a time, and none beside a check of
// Slack or Jira. What is found is kept here and nowhere else, so that the window can say of which hit a ticket is to be made: of a search until
// the next one, of an epic until the app closes.
import { besideChecks } from '@shared/checkModel'
import { epicUrl, MAX_EPIC_TASKS, type EpicAsked, type EpicLook, type EpicResult } from '@shared/epicTasks'
import { MAX_HITS, MAX_SEARCH_CHARS, NO_TICKET, ticketOf, type OutsideHit, type OutsideResult, type OutsideSource, type OutsideTicket, type OutsideWay, type OutsideWays } from '@shared/outsideSearch'
import type { JiraCredentials } from '@shared/jira'
import type { JiraVia } from '@shared/jiraMoves'
import { parseSearch } from '@shared/searchWords'
import { isGroupId, type Settings, type SlackScope } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { allowsLess, hasNoPublicSearch, isJiraSearch, isPublicSearch, toolsFor } from '@shared/watcherTools'
import { JiraError, PauseError, RefusedSearchError, searchPage } from '../jira/jiraCloud'
import { issueOf, OFFLINE } from '../jira/jiraMoves'
import type { InboxItemInput, JiraSyncInput } from '../server/mcpTools'
import { UnreadableFileError } from '../store/ticketStore'
import type { MentionIds } from '../watcher/mentions'
import type { CheckRunner } from '../watcher/runner'
import type { KeptState } from '../watcher/watcherState'
import { saysNoSuchKey } from './answers'
import { SearchError, STOPPED, type ClaudeSearch } from './claudeSearch'
import { askJira, tasksIn, TOKEN_PAGE } from './epicTasks'
import { jiraHitsIn, type FoundIssue } from './jiraHits'
import { EPIC_PAGE, epicCall, issueKeyIn, jiraCall, jqlFor, outsideWords, slackCall } from './searchCall'
import { isKnownSlackSearch, SITE_ADDRESS } from './searchGuard'
import { slackHitsIn, type FoundHit } from './slackHits'

/** It is no check: see checkModel.ts. */
const ofSearch = (watcherModel: string | undefined): { model?: string } => {
  const model = besideChecks(watcherModel)
  return model === undefined ? {} : { model }
}

export interface OutsideSearchDeps {
  settings(): Promise<Settings>
  /** The tools that checks were shown, and who the user is in Slack. */
  state(): Promise<Pick<KeptState, 'tools' | 'user'>>
  /** The Jira token, if there is one. */
  credentials(): Promise<JiraCredentials | null>
  /** All of them, those that went into another one too. */
  tickets(): Promise<Ticket[]>
  isOnline(): boolean
  now(): number
  claude: ClaudeSearch
  /** The way that a report of a Slack message takes, for a click (createToolHandlers). */
  addFound(item: InboxItemInput, ids: MentionIds): Promise<Ticket | undefined>
  /** The way that a Jira list takes. */
  applyJira(input: JiraSyncInput): Promise<unknown>
  fetchImpl?: typeof fetch
}

export interface OutsideSearch {
  /** Whether each of the two can be searched now, and how. Starts nothing, and asks neither of them. */
  ways(): Promise<OutsideWays>
  /** One search. `typed`: what stands in the field. Never rejects. */
  run(source: OutsideSource, typed: string): Promise<OutsideResult>
  /**
   * What was found last under an epic, and whether and how it can be asked now. Asks nobody and starts no program, but with `again`, for a press:
   * then Claude Code is looked at anew. While a question about this very epic runs the answer waits for its end.
   */
  epicLook(key: string, again?: boolean): Promise<EpicAsked>
  /** Asks Jira once for what stands right under an epic. `via`: what the button said. If it takes another way by now, nothing is asked. Never rejects. */
  askEpic(key: string, via: JiraVia): Promise<EpicResult>
  /** Ends the one that runs. */
  stop(): void
  /** The ticket of a hit of the last search, or of what was found last under an epic, a new one if there is none yet. Never rejects. */
  makeTicket(hitId: string): Promise<OutsideTicket>
  /** The runner of the checks: one that is due waits until a search is over, and as long as it is there no search begins. */
  beside(runner: Pick<CheckRunner, 'start'>): Pick<CheckRunner, 'start'>
  /** A search that reads more of Slack than the user allows now is ended at once. */
  settingsSaved(saved: Pick<Settings, 'slackScope'>): void
  /** The app ends: so does a search, and nothing begins any more. */
  close(): void
}

type Refused = { ok: false; reason: string }
/** A request to Jira is left to itself when it is stopped: nobody reads it any more. A run is waited for until it is gone. */
const orStopped = <T>(asked: Promise<T>, signal: AbortSignal): Promise<T> =>
  Promise.race([asked, new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(new SearchError(STOPPED)), { once: true }))])

const refused = (reason: string): Refused => ({ ok: false, reason })
const RUNNING = refused('Another search is running.')
const CHECKING = refused('A check is running now. Search when it is over.')
const ASK_LATER = refused('A check is running now. Ask when it is over.')
/** Nothing was asked: the reason, and how it stands now. */
const notAsked = (way: OutsideWay, reason: string): Extract<EpicResult, { ok: false }> => ({ ok: false, reason, way })
const why = (way: Refused): Extract<EpicResult, { ok: false }> => notAsked(way, way.reason)
const NO_SEARCH = refused("No Jira search is among the watcher's tools. You can add a Jira token in Settings.")
const GONE = refused('The app does not have this any more. Search again.')

interface Current {
  /** The epic that is asked about, if it is one. */
  epic?: string
  abort: AbortController
  /** Why it was ended, when the user did not press "Stop". */
  why?: string
  /** How much of Slack it reads, once that is known. */
  scope?: SlackScope
  /** Settled once it is over, and its run is gone. */
  over: Promise<void>
}

type Ready<C> = { way: Extract<OutsideWay, { ok: true }>; call: C } | { way: Refused }

/** The site of most of the user's Jira tickets, by their addresses: the connector wants to know which one to search. */
function siteOf(tickets: readonly Ticket[]): string | undefined {
  const count = new Map<string, number>()
  for (const t of tickets) {
    const site = issueOf(t)?.site
    if (site !== undefined) count.set(site, (count.get(site) ?? 0) + 1)
  }
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0]
}

/** Only what was written for the user. Nothing here tries again by itself. */
const reasonOf = (e: unknown, otherwise: string): string => (e instanceof PauseError ? 'Jira asks for a pause. Try again in a minute.' : e instanceof SearchError || e instanceof JiraError || e instanceof UnreadableFileError ? e.message : otherwise)

export function createOutsideSearch(d: OutsideSearchDeps): OutsideSearch {
  let current: Current | undefined
  /** Checks that run, or wait for a search to end. */
  let checks = 0
  let isClosed = false
  let searches = 0
  /** What the last search has found, by the ids that the window has. */
  let kept = new Map<string, { hit: OutsideHit; issue?: FoundIssue }>()
  let keptScope: SlackScope | undefined
  /** What was found last under each epic, by its key, and the issues by the ids that the window has. */
  const epics = new Map<string, { look: EpicLook; issues: Map<string, { hit: OutsideHit; issue: FoundIssue }> }>()
  /** How often the settings were saved. */
  let saves = 0

  /** Slack goes only as far as the user has allowed it, by the settings as they are now. */
  async function slackWay(): Promise<Ready<{ tool: string; scope: SlackScope; refused: string[] }>> {
    const [{ slackScope: scope, watcherTools }, { tools: known }] = await Promise.all([d.settings(), d.state()])
    if (scope === undefined) return { way: refused('First say what the app may read of your Slack, in Settings → Watcher.') }
    if (scope === 'off') return { way: refused('You do not want Slack read. Settings → Watcher has your answer.') }
    const { search: tool, refused: ruledOut } = toolsFor(scope, watcherTools, known)
    if (scope === 'public' && (tool === undefined || hasNoPublicSearch(watcherTools, known))) return { way: refused('Your Slack connector has no search that is known to see only public channels.') }
    if (tool === undefined || !isKnownSlackSearch(tool)) return { way: refused("The app knows only the search of Slack's own connector, and that is not among the watcher's tools in Settings.") }
    const problem = await claudeProblem()
    return problem ? { way: problem } : { way: { ok: true, via: 'claude', ...(isPublicSearch(tool) && { publicOnly: true as const }) }, call: { tool, scope, refused: ruledOut } }
  }

  async function jiraWay(): Promise<Ready<{ site: string } & ({ credentials: JiraCredentials } | { tool: string })>> {
    const credentials = await d.credentials()
    if (credentials) {
      const { host: site } = new URL(credentials.site)
      return { way: { ok: true, via: 'api', site }, call: { credentials, site } }
    }
    const [tool, tickets] = await Promise.all([jiraTool(), d.tickets()])
    if (tool === undefined) return { way: NO_SEARCH }
    const site = siteOf(tickets)
    if (site === undefined) return { way: refused('The app learns the address of your Jira with your first Jira ticket. Or add a Jira token in Settings.') }
    const problem = await claudeProblem()
    return problem ? { way: problem } : { way: { ok: true, via: 'claude', site }, call: { tool, site } }
  }

  /** Of several searches the one that Claude Code has shown last: a connector that was renamed is in the list still. */
  async function jiraTool(): Promise<string | undefined> {
    const [{ watcherTools }, { tools: known }] = await Promise.all([d.settings(), d.state()])
    return watcherTools.filter(isJiraSearch).sort((a, b) => known.indexOf(b) - known.indexOf(a))[0]
  }

  /** An epic is asked about on its own site alone: the same key is another issue elsewhere. So a token of another site is none here. */
  async function epicWay(key: string, from?: 'known'): Promise<Ready<{ site: string } & ({ credentials: JiraCredentials } | { tool: string })>> {
    const url = epicUrl(key, await d.tickets())
    if (url === undefined) return { way: refused(`No ticket in ${key} says on which Jira site it is, so the app cannot ask there.`) }
    const { host: site } = new URL(url)
    if (!SITE_ADDRESS.test(site)) return { way: refused(`${key} is on ${site}, and the app can ask only sites at atlassian.net.`) }
    const credentials = await d.credentials()
    if (credentials && new URL(credentials.site).host === site) return { way: { ok: true, via: 'api', site }, call: { credentials, site } }
    const tool = await jiraTool()
    if (tool === undefined) return { way: NO_SEARCH }
    const problem = await claudeProblem(ASK_LATER, from)
    return problem ? { way: problem } : { way: { ok: true, via: 'claude', site }, call: { tool, site } }
  }

  /** What keeps a run of Claude Code from starting now, whatever it is for. */
  async function claudeProblem(checking = CHECKING, from?: 'known'): Promise<Refused | undefined> {
    const problem = await d.claude.problem(from)
    if (problem !== undefined) return refused(problem)
    return checks > 0 ? checking : undefined
  }

  /** Keeps what was found, in the place of what the last search had. `scope`: how much of Slack it read. */
  function keep(found: Array<{ hit: FoundHit; issue?: FoundIssue }>, unread: number, scope?: SlackScope): Extract<OutsideResult, { ok: true }> {
    const run = ++searches
    keptScope = scope
    const all = found.slice(0, MAX_HITS).map(({ hit, issue }, i) => ({ hit: { ...hit, id: `${run}-${i}` }, ...(issue && { issue }) }))
    kept = new Map(all.map((x) => [x.hit.id, x]))
    return { ok: true, hits: all.map((x) => x.hit), unread }
  }
  const unreadable = (name: string): Refused => refused(`The answer could not be read. Try again, or search in ${name} itself.`)

  async function searchSlack(words: string[], mine: Current): Promise<OutsideResult> {
    let before = saves
    let ready = await slackWay()
    // Saved while they were read: these may be the old ones, with an answer that allowed more.
    while (before !== saves) {
      before = saves
      ready = await slackWay()
    }
    if (!('call' in ready)) return ready.way
    const { tool, scope, refused: ruledOut } = ready.call
    mine.scope = scope
    const [{ watcherModel }, { tools: known, user }] = await Promise.all([d.settings(), d.state()])
    // A check that came meanwhile goes first. From here on it waits.
    if (checks > 0) return CHECKING
    const texts = await d.claude.find({ call: slackCall(tool, words), scope, known, refused: ruledOut, ...ofSearch(watcherModel) }, mine.abort.signal)
    const found = slackHitsIn(texts, user)
    return found ? keep(found.hits.map((hit) => ({ hit })), found.unread, scope) : unreadable('Slack')
  }

  async function searchJira(words: string[], key: string | undefined, signal: AbortSignal): Promise<OutsideResult> {
    const ready = await jiraWay()
    if (!('call' in ready)) return ready.way
    const { call } = ready
    const { site } = call
    /** Jira takes no query with a key that it does not have, so it has looked for the word neither: `SHA-256` is one too. */
    const unknownKey = (): Refused => refused(`${site} has no issue ${key} that you can see. To search for it as a word, type it in small letters.`)
    const read = (texts: string[]): OutsideResult => {
      const found = jiraHitsIn(texts, site, key)
      if (found?.noSuchKey) return unknownKey()
      return found ? { ...keep(found.hits, found.unread), site } : unreadable('Jira')
    }
    const noSuchKey = (e: unknown): OutsideResult => {
      const said = e instanceof SearchError || e instanceof RefusedSearchError ? e.said : undefined
      if (key === undefined || said === undefined || !saysNoSuchKey(said, key)) throw e
      return unknownKey()
    }
    if ('credentials' in call) {
      const asked = orStopped(searchPage(call.credentials, jqlFor(words, key), MAX_HITS, d.fetchImpl), signal)
      return asked.then((answer) => read([JSON.stringify(answer)]), noSuchKey)
    }
    const [{ watcherModel }, { tools: known }] = await Promise.all([d.settings(), d.state()])
    if (checks > 0) return CHECKING
    const asked = d.claude.find({ call: jiraCall(call.tool, site, words, key), scope: undefined, known, refused: [], ...ofSearch(watcherModel) }, signal)
    return asked.then(read, noSuchKey)
  }

  async function findTasks(key: string, via: JiraVia, signal: AbortSignal): Promise<EpicResult> {
    const ready = await epicWay(key)
    if (!('call' in ready)) return why(ready.way)
    if (ready.way.via !== via) return notAsked(ready.way, 'Nothing was asked: it takes another way now. The button says what that takes.')
    const { call } = ready
    const { site } = call
    let pages: string[][]
    let failed: unknown
    try {
      if ('credentials' in call) ({ pages, failed } = await orStopped(askJira(call.credentials, key, signal, d.fetchImpl), signal))
      else {
        const [{ watcherModel }, { tools: known }] = await Promise.all([d.settings(), d.state()])
        // A check that came meanwhile goes first.
        if (checks > 0) return why(ASK_LATER)
        pages = [await d.claude.find({ call: epicCall(call.tool, site, key), scope: undefined, known, refused: [], ...ofSearch(watcherModel) }, signal)]
      }
    } catch (e) {
      const said = e instanceof SearchError || e instanceof RefusedSearchError ? e.said : undefined
      if (said !== undefined && ['parent', 'key'].some((field) => saysNoSuchKey(said, key, field))) return refused(`${site} has no ${key} that you can see: it may be gone, or you may not see it. "Open in Jira" shows it.`)
      if (e instanceof RefusedSearchError && e.words !== undefined) return refused(`Jira did not take the question: ${e.words}`)
      throw e
    }
    const found = tasksIn(pages, site, key, 'credentials' in call ? TOKEN_PAGE : EPIC_PAGE)
    // What came after "Stop" is nobody's any more.
    if (signal.aborted) return refused(STOPPED)
    if (!found) return refused('The answer could not be read. Try again, or open the epic in Jira.')
    const run = ++searches
    const all = found.hits.slice(0, MAX_EPIC_TASKS).map(({ hit, issue }, i) => ({ hit: { ...hit, id: `${run}-${i}` }, issue }))
    const look: EpicLook = { at: d.now(), site, tasks: all.map((x) => x.hit), unread: found.unread, hasMore: found.hasMore || failed !== undefined, ...(failed !== undefined && { cutBy: reasonOf(failed, 'Jira could not be asked for more.') }) }
    epics.set(key, { look, issues: new Map(all.map((x) => [x.hit.id, x])) })
    return { ok: true, look }
  }

  /** Why nothing can begin now, whatever it is. */
  const notNow = (): Refused | undefined => (current ? RUNNING : isClosed ? refused(STOPPED) : !d.isOnline() ? refused(OFFLINE) : undefined)

  /** One at a time, and until it is over no check begins. Only when nothing speaks against it (`notNow`). */
  async function alone<R extends { ok: boolean }>(work: (mine: Current) => Promise<R>, epic?: string): Promise<R | (Refused & { isStopped?: true })> {
    let isOver = (): void => undefined
    const mine: Current = { ...(epic !== undefined && { epic }), abort: new AbortController(), over: new Promise((resolve) => (isOver = resolve)) }
    current = mine
    const { signal } = mine.abort
    const stopped = (): Refused & { isStopped?: true } => (mine.why === undefined ? { ...refused(STOPPED), isStopped: true } : refused(mine.why))
    try {
      const result = await work(mine)
      return signal.aborted ? stopped() : result
    } catch (e) {
      return signal.aborted ? stopped() : refused(reasonOf(e, epic !== undefined ? 'Jira could not be asked. Try again.' : 'The search did not work. Try again.'))
    } finally {
      current = undefined
      isOver()
    }
  }

  function end(why?: string): void {
    if (!current) return
    if (why !== undefined) current.why ??= why
    current.abort.abort()
  }

  async function makeTicket(hitId: string): Promise<OutsideTicket> {
    const it = kept.get(hitId) ?? [...epics.values()].map((e) => e.issues.get(hitId)).find((x) => x !== undefined)
    if (!it) return GONE
    const { hit, issue } = it
    const known = ticketOf(hit, await d.tickets())
    if (known) return { ok: true, ticketId: known.id }
    if (hit.noTicket) return refused(NO_TICKET[hit.noTicket])
    if (issue) {
      // A list goes by the key alone.
      if ((await d.tickets()).some((t) => t.source === 'jira' && t.key.toUpperCase() === issue.key)) return refused(`You have a ticket ${issue.key} of another Jira site, and the app keeps one of each key.`)
      await d.applyJira({ tickets: [issue], complete: false })
      const made = ticketOf(hit, await d.tickets())
      return made ? { ok: true, ticketId: made.id } : refused('No ticket came of it. Try again.')
    }
    const [{ teamHandles }, { user }] = await Promise.all([d.settings(), d.state()])
    const { channelId, ts, threadTs } = hit.slack!
    // One of an app counts from now on like one of a person: that is what the click says. Without the messages of its thread, which nobody has read: the next check does.
    const item: InboxItemInput = { channel: hit.where || channelId, author: hit.who ?? '', permalink: hit.url, threadTs: threadTs ?? ts, text: hit.text, ...(hit.byApp && { byApp: false }) }
    const made = await d.addFound(item, { users: user === undefined ? [] : [user], groups: teamHandles.filter(isGroupId) })
    return made ? { ok: true, ticketId: made.id } : refused('No ticket came of it. Try again.')
  }

  return {
    async ways() {
      if (!d.isOnline()) return { slack: refused(OFFLINE), jira: refused(OFFLINE) }
      if (current) return { slack: RUNNING, jira: RUNNING }
      const [slack, jira] = await Promise.all([slackWay(), jiraWay()])
      return { slack: slack.way, jira: jira.way }
    },

    async run(source, typed) {
      if (typed.length > MAX_SEARCH_CHARS) return refused('That is too long for a search. Take fewer words.')
      const { words: asTyped } = parseSearch(typed)
      const words = outsideWords(asTyped)
      if (words.length === 0) return refused('There is no word to search for.')
      return notNow() ?? alone((mine) => (source === 'slack' ? searchSlack(words, mine) : searchJira(words, issueKeyIn(asTyped), mine.abort.signal)))
    },

    async epicLook(key, again = false) {
      while (current?.epic === key) await current.over
      const way = notNow() ?? (await epicWay(key, again ? undefined : 'known')).way
      return { way, look: epics.get(key)?.look ?? null }
    },

    async askEpic(key, via) {
      const refusal = notNow()
      return refusal ? why(refusal) : alone((mine) => findTasks(key, via, mine.abort.signal), key)
    },

    stop: () => end(),

    makeTicket: (hitId) => makeTicket(hitId).catch((e: unknown) => refused(reasonOf(e, 'The ticket could not be saved. Try again.'))),

    beside: (runner) => ({
      async start(o) {
        // Counted from now on: a search that is over is not followed by the next one while this check still waits.
        checks++
        try {
          await current?.over
          if (isClosed) throw new Error(STOPPED)
          const run = await runner.start(o)
          void run.done.finally(() => checks--)
          return run
        } catch (e) {
          checks--
          throw e
        }
      }
    }),

    settingsSaved({ slackScope = 'off' }) {
      saves++
      if (current?.scope !== undefined && allowsLess(slackScope, current.scope)) end('You allow less of Slack now, so the search was stopped.')
      if (keptScope !== undefined && allowsLess(slackScope, keptScope)) kept.clear()
    },

    close() {
      isClosed = true
      end()
    }
  }
}
