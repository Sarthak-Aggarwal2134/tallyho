// One Teams check: one `claude -p` process with a token and a guard of its own, as the checks of Slack and Jira have (runner.ts), but
// apart from them: what is wrong here must not touch those. What came of it is read from the results of the tools. It counts as read
// only when nothing speaks against it, for then the window moves and nobody looks at that time again.
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import * as z from 'zod'
import { plainText } from '@shared/sanitize'
import { shorten } from '@shared/text'
import { APP_TOOL_PREFIX, isTeamsSearch, serverOf, TEAMS_REPORT, TEAMS_WRITING, teamsServer, teamsTools } from '@shared/watcherTools'
import { buildClaudeEnv, buildWatcherArgs, HOOKS_ON, NO_ADVISOR } from '../claude/args'
import { compareVersions, RUN_SETTINGS_SINCE, type Capabilities } from '../claude/capabilities'
import { assistantLine, failureOf, initLine, prefixOf, resultLine, startHeadless, textsOf, toolResult, toolUse, userLine, WAIT_FOR_CONNECTORS, type HeadlessRun } from '../claude/headless'
import { writeWatcherPlugin } from '../claude/plugin'
import type { EventServer } from '../server/eventServer'
import { idAsText, LEFT_OUT, NO_MENTION, THANKS_ALONE } from '../server/mcpTools'
import { ranOutside } from './runner'
import { createTeamsFound, errorIn, isCutShort, isOwnPlace, type TeamsFound } from './teamsFound'
import { MENTION_LEFT, NO_FIRST, NO_IDS_OF_TEAMS, NO_THREAD, NOT_BROUGHT, ONLY_MENTIONS, ONLY_THE_FIRST, WAITING_LEFT } from './teamsInbox'
import { createTeamsGuard, type TeamsGuard } from './teamsGuard'
import { isAllRead, teamsPrompt, teamsSystemPrompt } from './teamsPrompt'
import { oneLine } from './slackTicket'
import { TEAMS_WHY, type TeamsWhy } from './teamsWhy'
import { isToolName } from './watcherState'

export interface TeamsRun {
  id: string
  startedAt: number
  /**
   * `read`: all of its time was read and reported, so the window moves. `part`: it ended well, and something is missing. `too-much`: it
   * ran out of time, or the connector cut an answer off. `not-there`: there is no Teams to read, and no model was asked. `unguarded`:
   * a call went past the app.
   */
  outcome: 'read' | 'part' | 'too-much' | 'failed' | 'cancelled' | 'not-there' | 'unguarded'
  /** Why, in words for the user, without a full stop. For `read` what there is to know besides, if anything. */
  message?: string
  /** The same as a code, for every outcome but `read` and `cancelled`. */
  why?: TeamsWhy
  /** What the app took. */
  reports: number
}

export interface TeamsRunner {
  /** One check, to its end; never rejects. `signal` stops it, also before its process is there. */
  run(o: { since: number | null; until?: number; timeoutMs: number; model?: string }, signal: AbortSignal): Promise<TeamsRun>
  /** What that check has found, while it is alive: this is what lets it report. Undefined for every other session. */
  found(sessionId: string): TeamsFound | undefined
}

export interface TeamsRunnerDeps {
  claudeBinary(): Promise<string | null>
  caps(): Promise<Capabilities>
  server: Pick<EventServer, 'port' | 'registerGuard' | 'revokeSession'> & { registerSession(token: string, sessionId: string): void }
  /** `<appData>/teams-plugin`: the app's MCP server and the guard. */
  pluginDir: string
  promptFile: string
  /** `<appData>/teams`: the empty folder each check runs in. */
  cwd: string
  /** The tools that Claude Code has shown to any check, the latest at the end, and what this one is shown. */
  tools: { known(): Promise<string[]>; saw(tools: string[]): Promise<void> }
  /** As for the watcher's checks. `take`: its time counts as read. */
  finishReports(run: string, take: boolean): Promise<unknown>
  now(): number
  /** Hears each line of the stream, for the test report. */
  onLine?(line: string): void
  env?: NodeJS.ProcessEnv
}

const REASON_CHARS = 200

/** As in runner.ts: a call that was blocked since the hook did not answer, and an input that its schema does not take. */
const UNANSWERED = /blocking because onFailure is "block"/
const BAD_INPUT = /input ?validation|invalid (?:input|arguments?|params?|parameters?)\b/i

/** The messages of a place of Teams' own: a list can show it, and there is nothing to read in it. */
const OWN_ADDRESS = /"teams:\/\/\/chats\/48(?::|%3a)/i

const clean = (s: string): string => shorten(plainText(s), REASON_CHARS)
const text = z.string().catch('')
const reportedMessage = z.object({ id: z.preprocess(idAsText, z.string()), author: text, text, mine: z.boolean().catch(false), mentionsMe: z.boolean().catch(false) })
const reported = z.object({ kind: text, chatId: text, threadId: text, messageId: text, author: text, text, messages: z.array(reportedMessage.nullable().catch(null)).catch([]) })

interface Call {
  tool: string
  input: unknown
}
/** A call without a good answer, until the same one gets one. */
interface Lost extends Call {
  why: 'cut' | 'input' | 'unanswered' | 'failed'
  said: string
}
/** A message by its id, and by its words when Teams has not shown that id: then its right one is another. By its words alone when the id is that of another message. */
interface Needed {
  id?: string
  words?: string
}
/** What the app took no more than a part of, until a report comes that has all of it. */
interface Gap {
  why: TeamsWhy
  /** The same words, or the same time, in another chat are another message. */
  chatId: string
  needs: Needed[]
}
/** What the app says of a report that lacks something of what waits, and what the user hears of it. */
const LACKS: ReadonlyArray<[said: string, why: TeamsWhy]> = [
  [MENTION_LEFT, 'reply-misread'],
  [WAITING_LEFT, 'message-not-shown'],
  [NO_FIRST, 'first-missing'],
  [ONLY_MENTIONS, 'first-missing']
]
/** What is wrong with the ids of a report that the app did not take. `isShown`: Teams has shown the one of its message. */
function misfitOf(said: string, kind: string, isShown: boolean): TeamsWhy | undefined {
  if (said.includes(NO_THREAD)) return 'report-without-thread'
  if (said.includes(NOT_BROUGHT) || (said.includes(NO_IDS_OF_TEAMS) && !isShown)) return 'made-up-id'
  // A kind that there is not at all is refused by the schema of the tool, in words that are not the app's.
  return isShown && (said.includes(NO_IDS_OF_TEAMS) || !['chat', 'group', 'channel'].includes(kind)) ? 'report-of-another-kind' : undefined
}
const wordsOf = ({ author, text }: { author: string; text: string }): string => (oneLine(text) === '' ? '' : `${oneLine(author)}\n${oneLine(text)}`)

/** Why there is no Teams in what Claude Code shows. Signed out, a connector has only the tool to sign in with. */
function whyNotThere({ tools, mcp_servers }: z.infer<typeof initLine>, server: string): TeamsWhy {
  const status = mcp_servers.find((s) => s && prefixOf(s.name) === server)?.status
  if (status === 'needs-auth' || tools.includes(`${server}authenticate`)) return 'signed-out'
  if (status === 'pending') return 'still-loading'
  if (status === 'connected' || tools.some((t) => t.startsWith(server))) return 'no-teams-tools'
  return 'not-connected'
}

type Said = Pick<TeamsRun, 'outcome' | 'message' | 'why'>
const because = (outcome: TeamsRun['outcome'], why: TeamsWhy, message: string = TEAMS_WHY[why]): Said => ({ outcome, why, message })

/** Reads the stream of a check. `read` is true when the rest of it must not happen, or can bring nothing. */
function createReader(server: string, guard: TeamsGuard, found: TeamsFound) {
  const t = teamsTools(server)
  const calls = new Map<string, Call>()
  /** The different calls of each tool that got a whole answer. */
  const answered = new Map<string, Set<string>>()
  const answers = (tool: string): number => answered.get(tool)?.size ?? 0
  let shown: string[] = []
  let lost: Lost[] = []
  let badReports: Array<{ ids: string[]; said: string }> = []
  let gaps: Gap[] = []
  /** Reports of a chat that no call has brought, each by what it is about, with the ids of its messages. */
  const strange = new Map<string, string[]>()
  let [reports, refused] = [0, 0]
  /** The model wanted to read a chat that the app did not know. */
  let wasKeptOut = false
  let ended: Said | undefined
  let result: z.infer<typeof resultLine> | undefined

  const end = (outcome: TeamsRun['outcome'], why: TeamsWhy, message?: string): true => {
    ended ??= because(outcome, why, message)
    return true
  }

  function readInit(line: z.infer<typeof initLine>): boolean {
    shown = line.tools.filter(isToolName)
    // Without the app's plugin there is no hook.
    if (line.plugins && !line.plugins.some((p) => p?.name.startsWith('tallyho'))) return end('unguarded', 'not-asked')
    return line.tools.includes(t.search) ? false : end('not-there', whyNotThere(line, server))
  }

  /** `said`: what the app answered. */
  function readReport({ input }: Call, said: string, isError: boolean): void {
    const report = reported.safeParse(input).data ?? reported.parse({})
    const { kind, chatId, threadId, messageId } = report
    if (isOwnPlace(chatId)) return
    const all = report.messages.filter((m) => m !== null)
    const about = { id: messageId, author: report.author, text: report.text }
    const isShown = ({ id }: { id: string }): boolean => found.isFound({ chatId, messageId: id })
    const messageIds = [messageId, ...all.map((m) => m.id)].filter((id) => id !== '')
    const ids = messageIds.map((id) => `${chatId} ${id}`)
    const misfit = misfitOf(said, kind, isShown(about))
    const lacks = LACKS.filter(([sentence]) => said.includes(sentence))
    const shown = [about, ...all].filter(isShown)
    const unshown = [about, ...all.filter((m) => !m.mine && (kind === 'chat' || m.mentionsMe))].filter((m) => !isShown(m))
    // A second message under the id of the first one of its thread has an id that was shown, and is not that message: only its words say that it has come.
    const seconds = kind === 'channel' ? all.filter((m) => m.id === (threadId || messageId)).slice(1).filter((m) => m.mentionsMe && !m.mine) : []
    const needs: Needed[] = [...shown.map(({ id }) => ({ id })), ...unshown.map((m) => ({ id: m.id, words: wordsOf(m) })), ...seconds.map((m) => ({ words: wordsOf(m) }))]
    gaps.push(...lacks.map(([, why]) => ({ why, chatId, needs })))
    // Of what the app left out for good reasons nothing is missing.
    const isForNobody = [NO_MENTION, LEFT_OUT, ONLY_THE_FIRST, THANKS_ALONE].some((reason) => said.includes(reason))
    if (!isError || isForNobody) {
      if (!isForNobody) reports++
      // Made good only by a report that has each of these messages, and lacks nothing: one without that message says nothing.
      const words = shown.map(wordsOf)
      const has = (n: Needed): boolean => shown.some((m) => m.id === n.id) || (n.words !== undefined && n.words !== '' && words.includes(n.words))
      if (lacks.length === 0) gaps = gaps.filter((gap) => gap.chatId !== chatId || !gap.needs.every(has))
      badReports = badReports.filter((bad) => !bad.ids.some((id) => ids.includes(id)))
      for (const [key, its] of strange) if (its.some((id) => messageIds.includes(id))) strange.delete(key)
    } else if (lacks.length > 0) {
      // Nothing of it was taken, and it is among the gaps.
    } else if (misfit !== undefined && found.isFound({ chatId })) {
      // A message can have the model write such a report. It must not be able to stop Teams, as failures do.
      gaps.push({ why: misfit, chatId, needs })
    } else if (chatId === '' || found.isFound({ chatId })) {
      badReports.push({ ids, said })
    } else {
      // There is nothing to lose: a message has made it up, and must not hold the window. But it is told.
      strange.set(`${chatId} ${messageId}`, messageIds)
    }
  }

  function readResult({ tool_use_id: id, is_error, content }: z.infer<typeof toolResult>): boolean {
    const call = calls.get(id) ?? { tool: '', input: undefined }
    const texts = textsOf(content)
    const said = guard.said(id)
    const error = is_error === true ? clean(texts.join(' ')) || 'it gave no reason' : undefined
    if (error === undefined && said !== 'permitted') return said === 'refused' ? end('unguarded', 'ran-though-refused', ranOutside(clean(call.tool))) : end('unguarded', 'not-asked')
    if (said === 'refused') {
      if (call.tool === t.read && OWN_ADDRESS.test(JSON.stringify(call.input) ?? '')) return false
      refused++
      if (call.tool === t.read && JSON.stringify(call.input)?.includes('teams:///chats/')) wasKeptOut = true
      return false
    }
    if (call.tool === TEAMS_REPORT && error !== undefined && !UNANSWERED.test(error)) {
      readReport(call, texts.join(' ').trim(), true)
      return false
    }
    const isSame = (l: Lost): boolean => l.tool === call.tool && JSON.stringify(l.input) === JSON.stringify(call.input)
    lost = lost.filter((l) => !isSame(l))
    if (error === undefined && call.tool === TEAMS_REPORT) {
      readReport(call, texts.join(' '), false)
      return false
    }
    if (error === undefined) found.heard(call.tool, call.input, texts)
    const inside = errorIn(texts, call.tool !== t.read)
    const failure = error ?? (inside === undefined ? undefined : clean(inside) || 'it gave no reason')
    if (failure !== undefined) {
      lost.push({ ...call, said: failure, why: error !== undefined && UNANSWERED.test(error) ? 'unanswered' : BAD_INPUT.test(failure) ? 'input' : 'failed' })
      return false
    }
    if (isCutShort(texts, call.tool !== t.read)) lost.push({ ...call, said: '', why: 'cut' })
    else {
      answered.set(call.tool, (answered.get(call.tool) ?? new Set()).add(JSON.stringify(call.input) ?? ''))
      // A call that was not made for its input is no lost one once that tool has worked.
      lost = lost.filter((l) => l.why !== 'input' || l.tool !== call.tool)
    }
    return false
  }

  function readOne(line: string): boolean {
    let json: unknown
    try {
      json = JSON.parse(line)
    } catch {
      return false
    }
    const init = initLine.safeParse(json)
    if (init.success) return readInit(init.data)
    for (const block of assistantLine.safeParse(json).data?.message.content ?? []) {
      const { data: use } = toolUse.safeParse(block)
      if (use?.id !== undefined) calls.set(use.id, { tool: use.name, input: use.input })
    }
    result = resultLine.safeParse(json).data ?? result
    const results = (userLine.safeParse(json).data?.message.content ?? []).flatMap((block) => toolResult.safeParse(block).data ?? [])
    return results.map(readResult).includes(true)
  }

  /** Why its time does not count as read, for a check that ended by itself; undefined when it does. */
  function whyNot(): Said | undefined {
    // There was something to read or to report, and no answer has shown the app any of it. Before all else: a long answer in such a
    // form looks like one that was cut off, and then the next check would ask for less, at once.
    if (found.isEmpty() && !found.hasUnknownPlace() && (wasKeptOut || strange.size > 0)) return because('failed', 'not-understood')
    const bad = badReports[0]
    if (bad) return because('failed', 'report-not-taken', notTaken(bad.said))
    if (lost.some((l) => l.why === 'cut')) return because('too-much', 'cut-off')
    const other = lost[0]
    if (other) return other.why === 'unanswered' ? because('part', 'app-not-in-time') : because('part', 'connector-error', `Teams answered: ${other.said}`)
    if (found.hasUnknownPlace()) return because('part', 'id-of-another-kind')
    if (gaps[0]) return because('part', gaps[0].why)
    // Two searches: for what mentions the user, and for what they wrote. The same one twice is one.
    if (answers(t.search) < 2 || (shown.includes(t.chats) && answers(t.chats) === 0)) return because('part', 'not-searched')
    return isAllRead(result?.result) ? undefined : because('part', 'not-all-read')
  }

  return {
    read: (line: string): boolean => ended !== undefined || readOne(line),
    shown: () => shown,
    reports: () => reports,
    ended: () => ended,
    result: () => result,
    /** Of a check that ended by itself, and well. */
    said: (): Said => {
      const left = strange.size
      const notes = [
        ...(refused > 0 ? [`The app refused ${refused === 1 ? 'one call' : `${refused} calls`} that a check of Teams may not make`] : []),
        ...(left > 0 ? [`The app left out ${left === 1 ? 'one report, as Teams had not shown its chat' : `${left} reports, as Teams had not shown their chats`} to the check`] : [])
      ]
      return whyNot() ?? { outcome: 'read', ...(notes.length > 0 && { message: notes.join('. ') }) }
    }
  }
}

/** What the app tells the model goes on with what to do about it: that is not for the user. */
const notTaken = (said: string): string => `${TEAMS_WHY['report-not-taken']}: ${clean(said.split(/\.\s/)[0]!).replace(/\.+$/, '')}`

export function createTeamsRunner(d: TeamsRunnerDeps): TeamsRunner {
  /** What each check that is alive has found. */
  const live = new Map<string, TeamsFound>()

  /** `shown`: what Claude Code showed, when a process was there. */
  async function once(o: Parameters<TeamsRunner['run']>[0], signal: AbortSignal, server: string, known: readonly string[]): Promise<{ run: TeamsRun; shown: string[] }> {
    const id = randomUUID()
    const startedAt = d.now()
    const without = (said: Said): { run: TeamsRun; shown: string[] } => ({ run: { id, startedAt, reports: 0, ...said }, shown: [] })
    const binary = await d.claudeBinary()
    if (!binary) return without(because('not-there', 'no-claude-code'))
    const caps = await d.caps()
    // For Slack there is a way without the guard. Here there is none: the same connector can send, and nobody knows all its names.
    if (compareVersions(caps.version, RUN_SETTINGS_SINCE) < 0 || !caps.supported || !caps.httpHooks || !caps.permissionModeDontAsk || !caps.toolsFlag || !caps.pluginDir) {
      return without(because('not-there', 'old-claude-code'))
    }
    const tools = teamsTools(server)
    const allowedTools = [...Object.values(tools), TEAMS_REPORT]
    const others = ['add_to_inbox', 'sync_jira', 'update_summary'].map((name) => APP_TOOL_PREFIX + name)
    // The search of another server stays: when the connector has a new name, this is how the app hears of it.
    const disallowedTools = [...new Set([...known, ...TEAMS_WRITING.map((name) => server + name), ...others])].filter((x) => !allowedTools.includes(x) && !isTeamsSearch(x))
    const systemPrompt = teamsSystemPrompt()
    await mkdir(d.cwd, { recursive: true })
    await mkdir(dirname(d.promptFile), { recursive: true })
    await writeFile(d.promptFile, systemPrompt)
    // Written each run: the server's port changes between launches.
    await writeWatcherPlugin(d.pluginDir, { port: d.server.port, isGuarded: true })
    const args = buildWatcherArgs(
      {
        prompt: teamsPrompt({ tools, now: startedAt, since: o.since, ...(o.until !== undefined && { until: o.until }) }),
        sessionId: id,
        allowedTools,
        disallowedTools,
        pluginDir: d.pluginDir,
        settings: HOOKS_ON,
        systemPromptFile: d.promptFile,
        systemPrompt,
        ...(o.model !== undefined && { model: o.model })
      },
      caps
    )
    if (signal.aborted) return without({ outcome: 'cancelled' })

    const found = createTeamsFound(server)
    const guard = createTeamsGuard({ server, found })
    const reader = createReader(server, guard, found)
    const token = randomBytes(32).toString('hex')
    let headless: HeadlessRun | undefined
    /** From this moment on it may do nothing more, whatever its process still does. */
    const stop = (): void => {
      guard.end()
      if (live.delete(id)) d.server.revokeSession(token)
      headless?.cancel()
    }
    live.set(id, found)
    d.server.registerSession(token, id)
    d.server.registerGuard(token, guard.permits)
    signal.addEventListener('abort', stop)
    try {
      headless = startHeadless({
        kind: 'teams',
        binary,
        args,
        cwd: d.cwd,
        env: { ...buildClaudeEnv(d.env ?? process.env, { token }), ...WAIT_FOR_CONNECTORS, ...NO_ADVISOR },
        timeoutMs: o.timeoutMs,
        onLine: (line) => {
          d.onLine?.(line)
          if (reader.read(line)) stop()
        }
      })
      const end = await headless.done
      const failure = end.processError ?? failureOf(end, reader.result())
      const said: Said =
        reader.ended() ??
        (signal.aborted ? { outcome: 'cancelled' }
        : end.killed === 'timeout' ? because('too-much', 'out-of-time')
        : failure !== undefined ? because('failed', 'claude-code-failed', clean(failure).replace(/\.+$/, ''))
        : reader.said())
      return { run: await conclude({ id, startedAt, reports: reader.reports(), ...said }), shown: reader.shown() }
    } finally {
      signal.removeEventListener('abort', stop)
      stop()
    }
  }

  /** What is left to do for its reports, before anybody hears of it. */
  async function conclude(run: TeamsRun): Promise<TeamsRun> {
    try {
      await d.finishReports(run.id, run.outcome === 'read')
      return run
    } catch (e) {
      return run.outcome === 'read' ? { ...run, ...because('failed', 'report-not-taken', notTaken(e instanceof Error ? e.message : String(e))) } : run
    }
  }

  return {
    found: (id) => live.get(id),
    async run(o, signal) {
      const startedAt = d.now()
      try {
        const known = await d.tools.known()
        const server = teamsServer(known)
        const first = await once(o, signal, server, known)
        if (first.shown.length > 0) await d.tools.saw(first.shown).catch(() => undefined)
        // The connector has another name now. The first one has cost nothing: it was stopped before a model was asked.
        const renamed = first.run.outcome === 'not-there' ? first.shown.filter(isTeamsSearch).map(serverOf).at(-1) : undefined
        if (renamed === undefined || signal.aborted) return first.run
        const now = [...known.filter((x) => !first.shown.includes(x)), ...first.shown]
        return (await once(o, signal, renamed, now)).run
      } catch (e) {
        return { id: randomUUID(), startedAt, ...(signal.aborted ? { outcome: 'cancelled' } : because('failed', 'app-error', clean(e instanceof Error ? e.message : String(e)))), reports: 0 }
      }
    }
  }
}
