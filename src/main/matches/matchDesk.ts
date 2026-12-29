// Tickets that look like the same work (docs/architecture/matches.md): when the rules and the small model look, what is remembered, and what the window
// is told. It joins nothing. A run costs money, so all that decides about one stands here: `lookIfDue()` for the app itself, `lookNow()` for a press.
import { matchesByRule, pairOf, pairsBetween, pairsOf, standingOf, type Match, type MatchView } from '@shared/matches'
import { slackRefs, threadIdOf } from '@shared/sameWork'
import type { Settings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import type { Presence } from '../watcher/presence'
import type { MatchFile } from './matchFile'
import { matchList, type MatchList } from './matchPrompt'
import type { MatchRunner } from './matchRun'

const MINUTE = 60_000
export const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** Reports of one check come one after the other: so long nothing new has come. */
export const QUIET_MS = MINUTE
/** The user is away, or a check runs: so long until the app asks again. That costs nothing. */
const AGAIN_MS = MINUTE
/** Many tickets can change at once. */
const SETTLE_MS = 500
const MAX_SEEN = 50
const MAX_FOUND = 100

/** Why "Look now" did not look. */
export const SAME_LIST = 'Nothing has changed since the last look, so there was nothing to look at.'
export const TOO_FEW = 'There are no two open tickets to compare.'
export const TOO_SOON = 'Claude looked less than a minute ago. Wait a moment.'
export const NOT_SAVED = 'This Mac could not save that a look begins, so Claude did not look.'
const BUSY = 'It looks already.'
const TURNED_OFF = 'It was turned off, so the look was ended.'

export interface MatchDesk {
  view(): Promise<MatchView>
  /** A ticket has changed, whoever did it. */
  onTicket(): void
  settingsSaved(): void
  /** The question is on the screen, with these groups: whoever saw it was asked about each pair in one of them. */
  asked(groups: readonly (readonly string[])[]): Promise<void>
  /** For good. Each pair is of two tickets, and stands for their rows. Rejects when it could not be saved: then it holds until the app ends. */
  keepApart(pairs: readonly (readonly [string, string])[]): Promise<void>
  /** The user has taken these apart, in whatever way: the rows in which they stand now are not the same work. Never rejects. */
  takenApart(ids: readonly string[]): Promise<void>
  /** For a press alone. */
  lookNow(): Promise<{ ok: true } | { refused: string }>
  start(): Promise<void>
  stop(): Promise<unknown> | undefined
}

export interface MatchDeskDeps {
  file: MatchFile
  /** All there are. */
  tickets(): Promise<Ticket[]>
  runner: MatchRunner
  settings(): Promise<Pick<Settings, 'findMatches' | 'watcherEnabled' | 'slackScope' | 'teamsEnabled' | 'idleThresholdMin'>>
  /** The channels of Slack that are known to be public. */
  publicChannels(): Promise<readonly string[]>
  presence: Pick<Presence, 'isOnline' | 'idleState'>
  /** A check of the watcher or of Teams runs: more may come. */
  isChecking(): boolean
  onChanged(view: MatchView): void
  onError(err: unknown): void
  now(): number
  setTimer(fn: () => void, ms: number): () => void
  /** Why no run may begin in this launch. */
  offReason?: string
}

/** What a check or a sync can bring: a ticket of Jira, and a message of somebody else. By these alone a look gets due. */
function newsIn(tickets: readonly Ticket[]): string[] {
  return tickets.flatMap((t) => [
    ...(t.source === 'jira' ? [t.key] : []),
    ...slackRefs(t).flatMap((ref) => (ref.messages ?? []).filter((m) => !m.mine).map((m) => `${threadIdOf(ref)?.channelId ?? ''}/${m.ts}`))
  ])
}

export function createMatchDesk(d: MatchDeskDeps): MatchDesk {
  const { file } = d
  const { kept } = file
  const startedAt = d.now()
  const known = new Set<string>()
  let isStarted = false
  let isStopped = false
  let isBusy = false
  let isLooking = false
  /** Of the look that goes on. */
  let ending = new AbortController()
  let newsAt = -Infinity
  let told = ''
  let stopSettle: (() => void) | undefined
  let stopWait: (() => void) | undefined

  const save = (): Promise<void> => file.save().catch(d.onError)

  async function view(): Promise<MatchView> {
    const { findMatches } = await d.settings()
    const look = { ...(isLooking && { isLooking: true as const }), ...(kept.lookedAt !== undefined && { at: kept.lookedAt }), ...((file.problem ?? kept.problem) !== undefined && { problem: file.problem ?? kept.problem! }) }
    if (!findMatches || file.problem !== undefined) return { question: [], mayAskAt: null, lines: {}, look }
    const tickets = await d.tickets()
    const memory = { apart: new Set(kept.apart), asked: new Set(kept.asked) }
    return { ...standingOf([...matchesByRule(tickets), ...kept.found], tickets, memory), mayAskAt: Math.max(startedAt + MINUTE, (kept.askedAt ?? -Infinity) + DAY), look }
  }
  /** One after the other, so that nothing older ever comes after something newer. */
  let telling: Promise<void> = Promise.resolve()
  const tell = (): Promise<void> =>
    (telling = telling
      .then(async () => {
        const next = await view()
        const text = JSON.stringify(next)
        if (isStopped || text === told) return
        told = text
        d.onChanged(next)
      })
      .catch(d.onError))

  // When the model looks

  function wait(ms: number): void {
    stopWait?.()
    stopWait = isStopped ? undefined : d.setTimer(() => void lookIfDue(), ms)
  }

  const sinceBegun = (): number => (kept.beganAt === undefined || kept.beganAt > d.now() ? Infinity : d.now() - kept.beganAt)

  /** Begins a look when one is due and may begin by itself, or waits until then. While none is due nothing waits. */
  async function lookIfDue(): Promise<void> {
    stopWait?.()
    stopWait = undefined
    if (!isStarted || isStopped || isBusy || !kept.isDue || kept.hasNoHaiku || d.offReason !== undefined || file.problem !== undefined) return
    const s = await d.settings().catch(() => undefined)
    // Without an answer about Slack nothing of the user's goes anywhere by itself, and a pause is one for all that the app does so.
    if (!s?.findMatches || !s.watcherEnabled || s.slackScope === undefined) return
    // By a clock that was set back since, the news would come only then.
    newsAt = Math.min(newsAt, d.now())
    const left = Math.max(Math.min(HOUR * 2 ** kept.misses, DAY) - sinceBegun(), newsAt + QUIET_MS - d.now())
    if (left > 0) return wait(left)
    if (d.isChecking() || !d.presence.isOnline() || d.presence.idleState(s.idleThresholdMin * 60) !== 'active') return wait(AGAIN_MS)
    if (isBusy) return
    await look().catch(d.onError)
    if (kept.isDue) wait(HOUR)
  }

  /** Whoever calls it has seen that a run may begin. Gives why none did. */
  async function look(isPress = false): Promise<string | undefined> {
    if (isBusy) return BUSY
    isBusy = true
    const { signal } = (ending = new AbortController())
    try {
      const [tickets, { slackScope, teamsEnabled }, publicChannels] = await Promise.all([d.tickets(), d.settings(), d.publicChannels()])
      const list = matchList(tickets, { slackScope, teamsEnabled, publicChannels: new Set(publicChannels) })
      const { print } = list
      const none = list.ids.size < 2 ? TOO_FEW : kept.seen.includes(print) ? SAME_LIST : undefined
      if (none !== undefined) {
        kept.isDue = false
        await save()
        return none
      }
      if (isPress && sinceBegun() < MINUTE) return TOO_SOON
      const before = { isDue: kept.isDue, beganAt: kept.beganAt, seen: kept.seen }
      Object.assign(kept, { isDue: false, beganAt: d.now(), seen: [...kept.seen, print].slice(-MAX_SEEN) })
      // First of all: a quit in the middle must not pay for the same list again. Not noted, it is not begun.
      try {
        await file.save()
      } catch (err) {
        Object.assign(kept, before)
        d.onError(err)
        return NOT_SAVED
      }
      if (isStopped) return undefined
      isLooking = true
      void tell()
      const end = await d.runner.look(list, signal)
      if (isStopped) return undefined
      isLooking = false
      if ('found' in end) take(end.found, list)
      else {
        kept.seen = kept.seen.filter((x) => x !== print)
        // The same list again would bring the same answer: that waits for news, or for a press.
        kept.isDue = !end.wasAnswer
        // Ended by the user, it has not failed. That it had begun stays noted, as it has cost something.
        if (!signal.aborted) {
          kept.problem = end.problem
          kept.hasNoHaiku = end.hasNoHaiku
          kept.misses++
        }
      }
      await save()
      return signal.aborted ? TURNED_OFF : undefined
    } finally {
      isBusy = false
      isLooking = false
      void tell()
    }
  }

  function take(found: Match[], { ids }: MatchList): void {
    const listed = new Set(ids.values())
    const asked = new Set(kept.asked)
    // What the user was asked about stays on the page, and what the list did not have is not taken back by it.
    const before = kept.found.filter((m) => m.ids.some((id) => !listed.has(id)) || pairsOf(m.ids).every((p) => asked.has(p)))
    const all = [...found, ...before]
    kept.found = all.filter((m, i) => !all.slice(0, i).some((x) => m.ids.every((id) => x.ids.includes(id)))).slice(0, MAX_FOUND)
    kept.lookedAt = d.now()
    kept.misses = 0
    kept.problem = undefined
    kept.hasNoHaiku = undefined
  }

  /** What has come since the last time. Of a ticket that is hidden too, as its messages may be new. */
  async function hear(): Promise<void> {
    const news = newsIn(await d.tickets()).filter((x) => !known.has(x))
    news.forEach((x) => known.add(x))
    if (news.length > 0 && isStarted) {
      newsAt = d.now()
      if (!kept.isDue) {
        kept.isDue = true
        await save()
      }
    }
    isStarted = true
    void lookIfDue()
  }

  async function add(to: 'apart' | 'asked', pairs: readonly string[]): Promise<void> {
    kept[to] = [...new Set([...kept[to], ...pairs])]
    try {
      await file.save()
    } finally {
      await tell()
    }
  }

  return {
    view,
    onTicket() {
      if (isStopped || !isStarted) return
      stopSettle ??= d.setTimer(() => {
        stopSettle = undefined
        void hear().catch(d.onError).then(tell)
      }, SETTLE_MS)
    },
    settingsSaved() {
      void d.settings().then(({ findMatches }) => void (!findMatches && ending.abort()), d.onError)
      void tell()
      void lookIfDue()
    },
    async asked(groups) {
      const tickets = await d.tickets()
      kept.askedAt = d.now()
      await add('asked', groups.flatMap((ids) => pairsBetween(ids, tickets)))
    },
    async keepApart(pairs) {
      const tickets = await d.tickets()
      await add('apart', pairs.flatMap((pair) => [pairOf(...pair), ...pairsBetween(pair, tickets)]))
    },
    takenApart: (ids) => d.tickets().then((tickets) => add('apart', pairsBetween(ids, tickets))).catch(d.onError),
    async lookNow() {
      const problem = d.offReason ?? file.problem
      if (problem !== undefined) return { refused: problem }
      if (!(await d.settings()).findMatches) return { refused: 'Turn it on first.' }
      if (!d.presence.isOnline()) return { refused: 'This Mac is offline.' }
      const none = await look(true)
      void lookIfDue()
      return none === undefined ? { ok: true } : { refused: none }
    },
    async start() {
      await hear().catch(d.onError)
      await tell()
    },
    stop() {
      isStopped = true
      stopSettle?.()
      stopWait?.()
      return d.runner.stop()
    }
  }
}
