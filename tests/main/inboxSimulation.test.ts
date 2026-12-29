// Invented conversations, reported to the inbox in the many ways a model may word them, with tickets started, marked done and
// opened again in between. The truth is kept here, after "Waiting on you" in section 4 of
// docs/specs/2026-12-22-real-data-design.md: who asked, who answered and what was finished. Only what the tickets say is
// compared with it.
import { describe, expect, it } from 'vitest'
import { attachedFor, isUntouched, jiraKeysIn, samePlace, slackRefs, visibleTickets } from '@shared/sameWork'
import { GROUP_THREAD, isDirectMessage, isWholeChat, parseSlackLink, teamsKindOf, teamsLink } from '@shared/slackLink'
import { isWaiting, threadOf } from '@shared/slackThread'
import type { SlackMessage, SlackRef, Ticket } from '@shared/ticket'
import { withTodo } from '@shared/todo'
import type { InboxItemInput } from '../../src/main/server/mcpTools'
import { planMerges } from '../../src/main/store/mergeDuplicates'
import { applyInboxItem } from '../../src/main/watcher/inbox'
import { belongsTo, hiddenAs, hiddenFor, splitOff, takeIn } from '../../src/main/watcher/joining'
import type { CheckedReport } from '../../src/main/watcher/mentions'
import { markDone } from '../../src/main/watcher/slackTicket'
import { seeded } from '../shared/random'
import { CHANNEL, CHAT, GROUP } from '../shared/teams'

interface World {
  /** The reports of a check come in the order the messages were written. */
  inOrder?: boolean
  /** How often a check misses a message, which the next one finds. */
  late?: number
  /** How often an ask is reported as a text only: without a usable link, or with one whose time cannot be. */
  texts?: number
  /** Checks bring up to 25 messages, so that tickets have more than the 30 they keep. */
  busy?: boolean
  /** Two people whose direct messages the model calls by the same name. */
  sameName?: boolean
  /** One thread of a channel, which the user marks done and opens again all the time. */
  restless?: boolean
  /** The link of a report about a channel is that of any message, and a check also reports messages that ask for nobody. */
  links?: boolean
  /** Two Jira tickets, and threads in three channels beside a conversation: some name a key, and some are posted in two channels. */
  work?: boolean
  /** With `work`: the list begins as version 1.1 left it, one ticket for each message that asked, and is merged at launch. */
  old?: boolean
  /** With `work`: now and then version 1.1 runs for a day, whose Jira sync saves only what it knows, or the app is started again. */
  versions?: boolean
  /** The user puts tickets and messages in To do and takes them out again. */
  tags?: boolean
  /**
   * A conversation of Microsoft Teams, as the app makes one of its reports: a chat, in which there are no threads, a group chat, which
   * is one thread, or a thread of a channel. With `work` a chat, a group chat and two channels of Teams beside those of Slack.
   */
  teams?: boolean
}

/** What has to happen in the worlds with `work`, or they would prove nothing. */
interface Joins {
  attached: number
  crossPosted: number
  gone: number
  merged: number
  /** Attached threads, and threads of direct messages, that the user gave a ticket. */
  split: number
  /** Threads that were shown again after version 1.1 had dropped `linked`. */
  back: number
  /** Tags that moved with a merge and with a split, done tickets that one opened, and those that a second press gave back. */
  tagsJoined: number
  tagsSplit: number
  tagsOpened: number
  tagsBack: number
}

/** What the user has tagged of a ticket: itself, and messages of it by their ts, in this order. */
interface Tags {
  whole: boolean
  messages: string[]
}

/** A conversation of direct messages, or a thread of a channel, which message `root` began. Of a group chat it is only the first one. */
interface Talk {
  channelId: string
  name: string
  root?: number
}

/** A message: the n-th of all, ten seconds after the one before. `thread`: the first message of the thread it is a reply in. */
interface Said {
  n: number
  talk: Talk
  mine: boolean
  asks: boolean
  thread?: number
  text: string
}

const OTHER_CHANNEL = CHANNEL.replace('fedc', '0000')
const secondsOf = (n: number): number => 1_700_000_000 + n * 10

/** Some conversations from their first message to their last check. Gives what went wrong, and how many reports it took. */
export function simulate(seed: number, world: World, trail: string[] = []): { wrong: string[]; reports: number; joins: Joins } {
  const random = seeded(seed)
  const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)]!
  // The ids of Teams have no more than the thousandth of a second.
  const tsOf = (n: number): string => `${secondsOf(n)}.${world.teams ? '227000' : '000100'}`
  const teamsId = (n: number): string => tsOf(n).replace('.', '').slice(0, 13)
  const wrong = new Set<string>()
  const blame = (what: string): void => {
    wrong.add(what)
    trail.push(`  !! ${what}`)
  }
  const teams = world.teams && !world.work ? pick(world.restless || world.links ? [GROUP, CHANNEL] : [CHAT, GROUP, CHANNEL]) : undefined
  const direct = teams !== undefined ? teams === CHAT : !world.work && !world.restless && !world.links && (world.sameName || random() < 0.65)
  const isDirect = (talk: Talk): boolean => talk.root === undefined
  /** What the place of a thread is called. */
  const startOf = (talk: Talk): string => (teamsKindOf(talk.channelId) === 'group' ? GROUP_THREAD : tsOf(talk.root!))
  const joins: Joins = { attached: 0, crossPosted: 0, gone: 0, merged: 0, split: 0, back: 0, tagsJoined: 0, tagsSplit: 0, tagsOpened: 0, tagsBack: 0 }
  const talks: Talk[] = teams !== undefined
    ? [{ channelId: teams, name: 'Jane', ...(!direct && { root: 0 }) }]
    : world.work
    ? [{ channelId: 'D0123ABCD', name: 'DM with Jane' }, ...(world.teams ? [{ channelId: CHAT, name: 'DM with Jane' }, { channelId: GROUP, name: '#x', root: 0 }] : [])]
    : world.sameName
    ? [{ channelId: 'D0123ABCD', name: 'DM' }, { channelId: 'D0999WXYZ', name: 'DM' }]
    : [direct ? { channelId: 'D0123ABCD', name: 'DM with Jane' } : { channelId: 'C0123ABCD', name: '#x', root: 0 }]

  // --- The truth ---
  // A thread's first message is not known to the app until a report brings it.
  const all: Said[] = direct || (world.work && !world.teams) ? [] : [{ n: 0, talk: talks.at(-1)!, mine: false, asks: false, text: 'the first one' }]
  const known = new Set<number>()
  /** Asks that were reported as a text, with the moment the app saved it. The same one may be known by its link too. */
  const texts = new Map<number, number>()
  /** What the user has finished by marking a ticket done, by ticket, until it is opened again. */
  const finished = new Map<string, { known: Set<number>; texts: Set<number> }>()
  const isFinished = (kind: 'known' | 'texts', n: number): boolean => [...finished.values()].some((f) => f[kind].has(n))
  const told = { known: new Set<number>(), texts: new Set<number>() }
  /** Asks that a done mark covered before they were found: they are saved without a word, also for when the ticket is opened again. */
  const quiet = new Set<number>()

  /** The scopes of the design: outside threads, and each thread with its first message. A thread of a channel is one. */
  const answers = (mine: Said, ask: Said): boolean =>
    mine.mine && mine.n > ask.n && mine.talk === ask.talk && (ask.talk.root !== undefined || mine.thread === ask.thread || mine.thread === ask.n)
  const isAnswered = (ask: Said, seen: (m: Said) => boolean): boolean => all.some((m) => known.has(m.n) && seen(m) && answers(m, ask))
  const isTextAnswered = (ask: Said, seen: (m: Said) => boolean): boolean =>
    all.some((m) => m.mine && m.talk === ask.talk && known.has(m.n) && seen(m) && secondsOf(m.n) * 1000 > texts.get(ask.n)!)

  // --- What the tickets say ---
  const jira = (key: string): Ticket => ({ id: key, source: 'jira', key, title: key, createdAt: 1, updatedAt: 1, done: false })
  let tickets: Ticket[] = world.work ? [jira('ABC-1'), jira('DEF-2')] : []
  const running = new Set<string>()
  /** Of its own thread and of the attached ones. One that was not read yet has the message its link names. */
  const messagesOf = (ref: SlackRef): string[] => ref.messages?.map((m) => m.ts) ?? [parseSlackLink(ref.permalink)?.messageTs ?? '']
  const messagesIn = (t: Ticket): string[] => slackRefs(t).flatMap(messagesOf)
  const hasMessage = (t: Ticket, n: number): boolean => messagesIn(t).includes(tsOf(n))
  const holds = (t: Ticket, talk: Talk): boolean =>
    slackRefs(t).some((ref) => (threadOf(ref)?.channelId ?? ref.channelId) === talk.channelId && (isDirect(talk) || (threadOf(ref)?.threadTs ?? ref.threadTs) === startOf(talk)))
  /** The keys that say what a thread is about: UTF-8 is none, but one of a project of the user's is, and any in a link. */
  const keysOf = (texts: string[]): string[] => jiraKeysIn(texts).filter((key) => /^(ABC|DEF)-/.test(key) || texts.some((text) => text.toUpperCase().includes(`/BROWSE/${key}`)))
  /** What the user sees: a ticket that went into another one is nowhere. */
  const seen = (): Ticket[] => visibleTickets(tickets)
  const hasText = (t: Ticket, m: Said): boolean => t.slack?.textAt !== undefined && (t.description ?? '').split('\n\n').includes(m.text)
  const holdsText = (t: Ticket): boolean => t.slack?.textAt !== undefined
  /** An answer that came when no ticket was open, or that a long ticket keeps no more, is nowhere: the app cannot know of it. */
  const inTickets = (m: Said): boolean => seen().some((t) => hasMessage(t, m.n))
  const doneAtLaunch = new Set<string>()
  /** Those that the user changed by hand: opened again, or a thread split off. They go where they belong at their next report. */
  const opened = new Set<string>()
  /** All that a ticket ever showed: over 30 messages it keeps only some. */
  const shown = new Map<string, Set<number>>()
  /** What is in To do, by the ticket that has to say so, and what was there when the user marked a ticket done. */
  const later = new Map<string, Tags>()
  const ticked = new Map<string, Tags>()
  /** What one press took out of an open ticket, with what the ticket was then: the next press gives it back, unless there was news. */
  const takenOut = new Map<string, { tags: Tags; updatedAt: number; latest: string }>()

  /**
   * Version 1.1 made two tickets for this one's thread, and they stay two when one is started or done; or it dropped what a ticket
   * had attached, and two hidden ones are shown for it. Nothing is hidden then, but the two are told, answered and moved each for
   * itself.
   */
  let mixed = world.old === true
  const twice = (t: Ticket): boolean => mixed && talks.some((talk) => !isDirect(talk) && holds(t, talk) && seen().filter((x) => holds(x, talk)).length > 1)

  let n = 0
  let now = 0
  let reports = 0
  const short = (t: Ticket): string =>
    `     ${t.key}${t.mergedInto ? ` in ${t.mergedInto}` : ''}${t.ownTicket ? ' own' : ''}${t.done ? ' done' : ''}${t.sessionId ? ' started' : ''}${isWaiting(t) ? ' waits' : ''} ${slackRefs(t).map((ref) => `${ref.channelId ?? '?'} [${(ref.messages ?? []).map((m) => `${(Number(m.ts.slice(0, 10)) - 1_700_000_000) / 10}${m.mine ? 'me' : ''}${m.mentionsMe ? '!' : ''}`).join(' ')}]`).join(' + ')} ${t.slack?.textAt ? t.description?.replaceAll('\n\n', ' | ') : ''}`
  /** One ticket goes into another, in the list: as the handler and the pass at launch do it, without the disk. */
  function joined(list: Ticket[], from: Ticket, into: Ticket): Ticket[] | undefined {
    const taken = takeIn(into, from, now, (id) => running.has(id))
    return taken && list.map((t) => (t.id === into.id ? taken : t.id === from.id ? hiddenAs(t, into.id, now) : t))
  }
  /** The same in the books: what was shown and finished there. `was`: the ticket as it went. */
  function moveBooks(from: string, into: string, was?: Ticket): void {
    shown.set(into, new Set([...(shown.get(into) ?? []), ...(shown.get(from) ?? [])]))
    // It may have been finished once, and opened again by another of its threads.
    const over = finished.get(from)
    const both = finished.get(into) ?? { known: [], texts: [] }
    if (over) finished.set(into, { known: new Set([...both.known, ...over.known]), texts: new Set([...both.texts, ...over.texts]) })
    finished.delete(from)
    const [its, theirs] = [later.get(from), later.get(into)]
    if (its) {
      later.set(into, { whole: its.whole || theirs?.whole === true, messages: [...new Set([...(theirs?.messages ?? []), ...its.messages])] })
      later.delete(from)
      joins.tagsJoined++
    }
    // Of two old tickets of one thread the user may have finished one and opened the other again: then their thread is open.
    if (was && opened.has(from)) {
      const open = slackRefs(was).filter((slack) => isWaiting({ slack, done: was.done }))
      for (const m of all) if (open.some((slack) => holds({ ...was, slack, linked: [] }, m.talk))) finished.get(into)?.known.delete(m.n)
    }
    // What it is in now may name a key that it did not before.
    if (opened.has(from)) opened.add(into)
  }
  /** The pass at launch. */
  function launch(): void {
    for (const { from, into } of planMerges(tickets, now)) {
      joins.merged++
      const next = joined(tickets, tickets.find((t) => t.id === from)!, tickets.find((t) => t.id === into)!)
      if (!next) throw new Error(`seed ${seed}: ${from} does not go into ${into}`)
      tickets = next
      moveBooks(from, into)
    }
    if (planMerges(tickets, now).length > 0) blame('a second launch merges more')
  }

  /** What the handler does with a report, on a list of tickets. */
  function take(list: Ticket[], item: CheckedReport, at: number): { list: Ticket[]; result: ReturnType<typeof applyInboxItem>; home?: string; askToo: string[] } {
    const isRunning = (id: string): boolean => running.has(id)
    const result = applyInboxItem(list, item, at, isRunning)
    const { ticket, change, also = [] } = result
    const save = (saved: Ticket): void => void (list = list.map((t) => (t.id === saved.id ? saved : t)))
    if (change === 'new') list = [...list, ticket]
    else if (change !== 'none') save(ticket)
    let home = list.includes(ticket) ? belongsTo(list, ticket, at, isRunning) : undefined
    const next = home === undefined ? undefined : joined(list, ticket, list.find((t) => t.id === home)!)
    // My answer is not in the other old ticket of its thread yet: the two would wait differently, and stay two until the next report.
    if (home !== undefined && !next && !mixed) throw new Error(`seed ${seed}: ${ticket.key} does not go into ${home}`)
    if (next) list = next
    else home = undefined
    // The others as the handler saves them: each is worked out again on what is saved, and then the one that asks comes first.
    const askToo: string[] = []
    for (const { id } of also) {
      const again = applyInboxItem(list, item, at, isRunning)
      const other = [...(again.change === 'none' ? [] : [again.ticket]), ...(again.also ?? [])].find((t) => t.id === id)
      if (!other) continue
      if (again.change === 'asked' && other === again.ticket) askToo.push(id)
      save(other)
    }
    // An attached thread has a hidden ticket as well, which says the same.
    for (const host of visibleTickets(list)) {
      const its = attachedFor(host, item)
      const hidden = its && hiddenFor(list, host, its, at)
      if (hidden) list = list.some((t) => t.id === hidden.id) ? list.map((t) => (t.id === hidden.id ? hidden : t)) : [...list, hidden]
    }
    return { list, result, askToo, ...(home !== undefined && { home }) }
  }

  /** The app says that this ticket asks. `again`: one of two old tickets for its thread, where the other may have told it. */
  function tell(ticket: Ticket, again: boolean): void {
    if (!isWaiting(ticket)) return
    const asks = all.filter((m) => m.asks && known.has(m.n) && hasMessage(ticket, m.n) && !told.known.has(m.n) && !isFinished('known', m.n) && !isAnswered(m, inTickets))
    const news = all.filter((m) => texts.has(m.n) && hasText(ticket, m) && !told.texts.has(m.n) && !isFinished('texts', m.n))
    if (asks.length + news.length === 0 && !again) blame('told twice, or of something finished or answered')
    for (const m of asks) told.known.add(m.n)
    for (const m of news) told.texts.add(m.n)
  }

  function report(item: CheckedReport): void {
    reports++
    const wereTwo = seen().filter(twice).map((t) => t.id)
    const before = tickets
    const { list, result, home, askToo } = take(tickets, item, now)
    const { change, ticket: main } = result
    if (change === 'new') {
      if (holdsText(main) && before.some((t) => holdsText(t) && !t.done && !t.sessionId && !running.has(t.id))) blame('a second open ticket for texts was made')
      if (before.some((t) => t.id.toLowerCase() === main.id.toLowerCase())) blame('an id was used twice')
    }
    const thread = (main.linked?.length ?? 0) > (before.find((t) => t.id === main.id)?.linked?.length ?? 0) ? main.linked!.at(-1) : undefined
    if (thread && main.source === 'jira' && keysOf((thread.messages ?? []).map((m) => m.text)).some((key) => key !== main.key)) blame('a thread about something else was attached')
    if (thread) joins[main.source === 'jira' ? 'attached' : 'crossPosted']++
    tickets = list
    if (home !== undefined) {
      joins.gone++
      if (before.find((t) => t.id === home)?.done && !isWaiting(main) && later.has(main.id)) joins.tagsOpened++
      moveBooks(main.id, home, main)
    }
    for (const t of tickets) shown.set(t.id, new Set([...(shown.get(t.id) ?? []), ...all.filter((m) => hasMessage(t, m.n)).map((m) => m.n)]))
    trail.push(`${item.permalink.replace('https://x.slack.com/archives', '')} ${item.author}: ${item.text} [${item.messages?.map((m) => `${(Number(m.ts.slice(0, 10)) - 1_700_000_000) / 10}${m.mine ? 'me' : ''}${m.threadTs ? 't' : ''}`).join(' ') ?? '-'}] -> ${change}`, ...tickets.map(short))
    if (change === 'new' || change === 'asked') tell(tickets.find((t) => t.id === (home ?? main.id))!, wereTwo.includes(main.id))
    // A report of direct messages can bring news for a thread with a ticket of its own, and for the conversation.
    for (const id of askToo) tell(tickets.find((t) => t.id === id)!, wereTwo.includes(id))
    const again = take(tickets, item, now + 1)
    if ((again.result.change !== 'none' || again.result.also) && !wereTwo.includes(main.id)) blame(`the same report again was a change: ${again.result.change}`)
    // Whatever it still puts right, a report without news never shows one more ticket, and twice it makes none at all.
    if (visibleTickets(again.list).length > seen().length) blame('the same report again shows one more ticket')
    if (take(again.list, item, now + 2).list.length > again.list.length) blame('the same report makes a ticket each time')
  }

  // --- The words of a report ---
  const messageOf = (m: Said, marks: boolean): SlackMessage => ({
    ts: tsOf(m.n),
    author: m.mine ? 'me' : 'Jane',
    text: m.text,
    ...(m.mine && { mine: true }),
    ...(m.asks && !isDirect(m.talk) && marks && { mentionsMe: true }),
    ...(m.thread !== undefined && (isDirect(m.talk) || random() < 0.5) && { threadTs: teamsKindOf(m.talk.channelId) === 'group' ? GROUP_THREAD : tsOf(m.thread) })
  })
  const linkOf = (m: Said): string => {
    // The link to the first message of a thread sometimes names itself as the thread.
    const thread = m.thread ?? (all.some((x) => x.thread === m.n) && random() < 0.4 ? m.n : undefined)
    const kind = teamsKindOf(m.talk.channelId)
    if (kind) return teamsLink({ kind, chat: m.talk.channelId, ...(thread !== undefined && { thread: teamsId(thread) }), message: teamsId(m.n) })!
    return `https://x.slack.com/archives/${m.talk.channelId}/p${tsOf(m.n).replace('.', '')}${thread === undefined ? '' : `?thread_ts=${tsOf(thread)}&cid=${m.talk.channelId}`}`
  }
  const itemOf = (m: Said, messages?: SlackMessage[]): InboxItemInput => ({
    channel: world.texts ? m.talk.name : pick(['#x', 'x', m.talk.channelId, 'DM with Jane']),
    author: m.mine ? 'me' : pick(['Jane', 'Jane D']),
    permalink: linkOf(m),
    // The thread of a channel is told rightly, or the app cannot know that a text is from there.
    threadTs: !isDirect(m.talk) ? startOf(m.talk) : world.sameName ? '' : pick(['', tsOf(m.n), tsOf(m.thread ?? m.n)]),
    text: m.text,
    ...(messages && { messages })
  })
  function reportText(m: Said): void {
    // One that begins an older text is taken for that one, as long as the ticket with it waits.
    const same = tickets.some((t) => holdsText(t) && isWaiting(t) && all.some((x) => x !== m && x.talk === m.talk && texts.has(x.n) && x.text.startsWith(m.text) && hasText(t, x)))
    if (!same && !texts.has(m.n)) texts.set(m.n, now)
    const future = `https://x.slack.com/archives/${m.talk.channelId}/p9999999999000100${m.thread === undefined ? '' : `?thread_ts=${tsOf(m.thread)}`}`
    report({ ...itemOf(m), author: 'Jane', permalink: pick(['', 'https://app.slack.com/client/T1/x', ...(world.sameName ? [] : [future])]) })
  }
  function reportList(link: Said, list: Said[], marks: boolean): void {
    const item = itemOf(link, list.map((m) => messageOf(m, marks)))
    if (world.links && !isDirect(link.talk) && isRefused(link.talk, item)) return
    // In a channel an ask is known by its mark alone: a thread sent without says nothing of it, whatever its link points to.
    for (const m of list) if (m.mine || !m.asks || isDirect(link.talk) || marks) known.add(m.n)
    report(item)
  }
  /** What the handler does not take: a thread that no ticket has, in which nothing asks for the user. */
  const isRefused = (talk: Talk, item: CheckedReport): boolean => !seen().some((t) => holds(t, talk)) && !(item.messages ? item.messages.some((m) => m.mentionsMe) : item.mentionsMe)

  /** One check of one conversation. */
  function check(talk: Talk): void {
    const direct = isDirect(talk)
    const its = all.filter((m) => m.talk === talk)
    // A search finds the asks and the user's own messages since the last check, and sometimes one or two from before.
    const isNew = (m: Said): boolean => !known.has(m.n) && !texts.has(m.n)
    const missed = new Set(its.filter((m) => isNew(m) && random() < (world.late ?? 0)).map((m) => m.n))
    const overlap = random() < 0.5 ? 0 : 2
    const isFound = (m: Said): boolean => m.asks || m.mine || (world.links === true && !direct && random() < 0.4)
    const found = its.filter((m) => isFound(m) && !missed.has(m.n) && (isNew(m) || n - m.n < overlap))
    if (!world.inOrder) found.sort(() => random() - 0.5)
    // By its name alone the app knows a conversation again only after it has seen a link of it, and of the other one.
    const linked = talks.every((x) => tickets.some((t) => t.slack?.channelId === x.channelId && t.slack.messages?.some((m) => !m.mine)))
    const asText = found.filter((m) => m.asks && linked && random() < (world.texts ?? 0))
    const timed = found.filter((m) => !asText.includes(m) && !(texts.has(m.n) && !known.has(m.n) && random() < 0.7))
    const shape = pick(['one by one', 'whole', 'by thread'])
    if (timed.length > 0 && shape === 'whole') {
      // Of direct messages those of the window, or all there ever were.
      const history = random() < 0.4
      const list = its.filter((m) => !missed.has(m.n) && (known.has(m.n) || timed.includes(m) || !m.asks) && (!direct || history || timed.includes(m)))
      const last = timed.filter((m) => m.asks).sort((a, b) => b.n - a.n)[0]
      reportList(direct ? pick(timed) : world.links ? pick(list) : (last ?? timed[0]!), list, random() < 0.7)
    } else if (direct && shape === 'by thread') {
      for (const place of new Set(timed.map((m) => m.thread))) {
        const list = its.filter((m) => (m.n === place && !missed.has(m.n)) || (m.thread === place && timed.includes(m)))
        reportList(pick(list.filter((m) => m.thread === place)), list, true)
      }
    } else {
      for (const m of timed) {
        const item: CheckedReport = itemOf(m, m.mine || random() < 0.5 ? [messageOf(m, true)] : undefined)
        // What the app finds in the text of a report without messages.
        if (world.links && !item.messages) item.mentionsMe = m.asks
        if (world.links && !direct && isRefused(talk, item)) continue
        known.add(m.n)
        report(item)
      }
    }
    for (const m of asText) reportText(m)
    // A text of long ago comes again, also when its ticket is done.
    const old = its.filter((m) => texts.has(m.n))
    if (old.length > 0 && random() < 0.4) reportText(pick(old))
  }

  /** The tickets against the truth. */
  function judge(): void {
    const visible = seen()
    const waiting = visible.filter(isWaiting)
    for (const talk of talks) {
      const due = all.filter((m) => m.talk === talk && m.asks && known.has(m.n) && !isFinished('known', m.n) && !isAnswered(m, () => true))
      // Of a thread the latest ask speaks for the older ones. A conversation keeps each, as long as there is room: when more than
      // 22 wait at once, a ticket leaves the oldest of them out, and says which.
      for (const m of isDirect(talk) ? due : due.slice(-1)) {
        if (visible.some((t) => slackRefs(t).some((ref) => ref.leftOut?.includes(tsOf(m.n))))) continue
        if (!waiting.some((t) => hasMessage(t, m.n))) blame('an ask is hidden')
        if (!told.known.has(m.n) && !quiet.has(m.n)) blame('an ask was never told')
      }
    }
    for (const m of all.filter((x) => texts.has(x.n) && !isFinished('texts', x.n) && !isTextAnswered(x, () => true))) {
      if (!waiting.some((t) => hasText(t, m))) blame('a text is hidden')
      if (!told.texts.has(m.n)) blame('a text was never told')
    }
    for (const t of waiting.filter((x) => !twice(x))) {
      // What the user has finished with a ticket stays so when a report opens it again. Only a thread of a direct message with a
      // ticket of its own can come back for an older ask, and then waits for its finished ones as well.
      const forAsk = all.some((m) => m.asks && known.has(m.n) && hasMessage(t, m.n) && (t.ownThread !== undefined || !isFinished('known', m.n)) && !isAnswered(m, inTickets))
      // Whose text it is may be unknown: then no answer is known to be one to it.
      const forText = all.some((m) => texts.has(m.n) && hasText(t, m) && (t.slack?.channelId === undefined || !isTextAnswered(m, (x) => hasMessage(t, x.n))))
      if (!forAsk && !forText) blame('a ticket waits for nothing')
    }
    for (const talk of talks.filter((x) => !isDirect(x))) {
      // Of the old ones a second one is there only when it is started or done, or was done at launch and came back.
      const isOld = (t: Ticket): boolean => t.source === 'jira' || t.done || !isUntouched(t) || running.has(t.id) || opened.has(t.id) || doneAtLaunch.has(t.id)
      const its = visible.filter((t) => !holdsText(t) && holds(t, talk) && !(mixed && isOld(t)))
      if (its.length > 1) blame('one thread has two tickets')
    }
    // Whatever the app has marked: by who was asked, and by nothing else.
    const asked = new Set(all.filter((m) => m.asks).map((m) => `${m.talk.channelId}/${tsOf(m.n)}`))
    for (const ref of visible.flatMap((t) => slackRefs(t).filter((slack) => isWaiting({ slack, done: t.done })))) {
      const { channelId } = threadOf(ref) ?? ref
      if (channelId !== undefined && !isDirectMessage(channelId) && ref.textAt === undefined && !messagesOf(ref).some((ts) => asked.has(`${channelId}/${ts}`))) blame('a thread waits without a message that asks')
    }
    if (tickets.some((t) => holdsText(t) && t.slack?.messages?.some((m) => !m.mine))) blame('a message is among the texts')
    if (all.some((m) => !m.mine && (!mixed || isDirect(m.talk)) && visible.filter((t) => hasMessage(t, m.n)).length > 1)) blame('one message is in two tickets')
    for (const t of tickets) {
      if (visible.includes(t)) continue
      if (t.sessionId !== undefined || running.has(t.id) || t.ownTicket || t.done) blame('a ticket that is begun, finished or split off is hidden')
      // Mostly in the ticket it went into, and after a split in that thread's own one.
      const kept = visible.flatMap((x) => [...messagesIn(x), ...slackRefs(x).flatMap((ref) => ref.leftOut ?? [])])
      if (messagesIn(t).some((ts) => !kept.includes(ts))) blame('a message of a hidden ticket is lost')
    }
    for (const t of visible) {
      const texts = slackRefs(t).flatMap((ref) => (ref.messages ?? []).map((m) => m.text))
      const named = keysOf(texts)
      const mayGo = t.source === 'slack' && !t.done && isUntouched(t) && !running.has(t.id) && !t.ownTicket && !opened.has(t.id) && !twice(t) && !isWholeChat(t.slack?.channelId ?? 'D')
      if (mayGo && named.length === 1) blame('a thread about a Jira ticket has a ticket of its own')
    }
    // A chat goes on about other things.
    if (tickets.some((t) => t.linked?.some((ref) => isWholeChat(ref.channelId ?? '')))) blame('a whole chat is attached to a ticket')
    // Without what other tickets say of it, each attached thread is still there, and waits as it did.
    for (const host of visible) {
      for (const ref of host.linked ?? []) {
        const alone = visibleTickets(tickets.filter((t) => t.id !== host.id)).filter((t) => slackRefs(t).some((x) => samePlace(x, ref)))
        if (alone.length === 0) blame('an attached thread is only in the file of its host')
        // An outdated copy may wait for what is answered in another ticket.
        const isDue = all.some((m) => m.asks && known.has(m.n) && ref.messages?.some((x) => x.ts === tsOf(m.n)) && !isFinished('known', m.n) && !isAnswered(m, inTickets))
        if (isDue && isWaiting({ slack: ref, done: host.done }) && !alone.some(isWaiting)) blame('an attached thread that waits is quiet without its host')
      }
    }
    if (new Set(tickets.map((t) => t.key)).size !== tickets.length) blame('a key was used twice')
    if (tickets.some((t) => slackRefs(t).some((ref) => (ref.messages ?? []).length > (world.tags ? 50 : 30)))) blame('more than 30 messages are kept')
    judgeTags(visible)
  }

  /** Only the user sets and clears a tag, and whatever is tagged is in To do: in an open ticket that is shown, with the message. */
  function judgeTags(visible: Ticket[]): void {
    for (const t of visible) {
      const due = later.get(t.id) ?? { whole: false, messages: [] }
      const has = t.todo?.messages ?? []
      if (due.messages.some((ts) => !has.includes(ts))) blame('a message is not in To do any more')
      if (due.whole && !(t.todo && (t.todo.whole || has.length === 0))) blame('a ticket is not in To do any more')
      if (has.some((ts) => !due.messages.includes(ts)) || (!due.whole && t.todo && (t.todo.whole || has.length === 0))) blame('a tag that nobody set')
      if (due.messages.slice(-10).some((ts) => !messagesIn(t).includes(ts))) blame('a tagged message is trimmed away')
      if (t.todo && t.done) blame('a to-do is under Done')
    }
    for (const id of later.keys()) if (!visible.some((t) => t.id === id)) blame('a to-do is hidden')
  }

  function tagSomething(): void {
    const t = pick(seen())
    const its = messagesIn(t).filter((ts) => all.some((m) => tsOf(m.n) === ts))
    // Texts have no ts to be tagged by.
    const ts = its.length > 0 && !holdsText(t) && random() < 0.7 ? pick(its) : undefined
    const on = random() < 0.75
    trail.push(`  the user: ${on ? 'puts' : 'takes'} ${ts ?? 'all'} of ${t.key} ${on ? 'in' : 'out of'} To do`)
    const had = t.done ? undefined : later.get(t.id)
    const latest = messagesIn(t).sort().at(-1) ?? ''
    const note = takenOut.get(t.id)
    if (note && note.updatedAt === t.updatedAt && latest > note.latest) blame('a ticket got a later message, and does not say so')
    const back = !t.done && !had && note?.updatedAt === t.updatedAt ? note.tags : undefined
    if (on || had) takenOut.delete(t.id)
    if (!on && ts === undefined && had && had.messages.length > 0) takenOut.set(t.id, { tags: had, updatedAt: t.updatedAt, latest })
    tickets = tickets.map((x) => (x.id === t.id ? withTodo(x, on, now, ts) : x))
    if (on) {
      if (t.done) openedByHand(t)
      if (back && ts === undefined) joins.tagsBack++
      later.set(t.id, ts === undefined ? { ...((t.done ? ticked.get(t.id) : had ? { ...had, whole: true } : back) ?? { whole: true, messages: [] }) } : { whole: had?.whole === true, messages: [...new Set([...(had?.messages ?? []), ts])] })
    } else if (had) {
      const left = { whole: had.whole && ts !== undefined, messages: ts === undefined ? [] : had.messages.filter((x) => x !== ts) }
      if (left.whole || left.messages.length > 0) later.set(t.id, left)
      else later.delete(t.id)
    }
  }

  /** The books of a done ticket that is open again: it waits for its unanswered asks again. */
  function openedByHand(t: Ticket): void {
    finished.delete(t.id)
    opened.add(t.id)
  }

  function finish(t: Ticket): void {
    const had = shown.get(t.id) ?? new Set()
    const latest = (talk: Talk): number => Math.max(-1, ...all.filter((m) => m.talk === talk && had.has(m.n)).map((m) => m.n))
    // In a direct message it covers what the ticket has; in a thread also each older one, found or not.
    const covered = all.filter((m) => (known.has(m.n) && had.has(m.n)) || (!isDirect(m.talk) && t.slack?.textAt === undefined && m.n < latest(m.talk)))
    for (const m of covered) if (!known.has(m.n)) quiet.add(m.n)
    finished.set(t.id, { known: new Set(covered.map((m) => m.n)), texts: new Set(all.filter((m) => texts.has(m.n) && hasText(t, m)).map((m) => m.n)) })
    const its = later.get(t.id)
    if (its) ticked.set(t.id, its)
    else ticked.delete(t.id)
    later.delete(t.id)
    takenOut.delete(t.id)
  }

  /** Undefined also when the app says why it cannot: nothing changes then. */
  function splitOrNot(at: { id: string; channelId: string; threadTs: string }): ReturnType<typeof splitOff> {
    try {
      return splitOff(tickets, at.id, at, now)
    } catch {
      return undefined
    }
  }

  /** "Show as its own ticket", on an attached thread or on one of a conversation. */
  function splitOne(): void {
    const places = seen()
      .filter((t) => !t.done && t.ownThread === undefined)
      .flatMap((t) => [
        ...(t.linked ?? []).map((ref) => ({ id: t.id, channelId: ref.channelId!, threadTs: ref.threadTs })),
        ...(isDirectMessage(t.slack?.channelId ?? '') ? (t.slack?.messages ?? []).flatMap((m) => (m.threadTs ? [{ id: t.id, channelId: t.slack!.channelId!, threadTs: m.threadTs }] : [])) : [])
      ])
    if (places.length === 0) return
    const at = pick(places)
    const r = splitOrNot(at)
    // A thread in which only I wrote is none to split off.
    if (!r) return
    joins.split++
    // Without that thread it may name only one key by now.
    opened.add(at.id)
    trail.push(`  the user: splits ${at.threadTs} off ${at.id}`)
    const changed = new Map([r.own, ...(r.rest ? [r.rest] : []), ...r.also].map((t) => [t.id, t]))
    if (!tickets.some((t) => t.id === r.own.id)) tickets = [...tickets, r.own]
    tickets = tickets.map((t) => changed.get(t.id) ?? t)
    // What left is shown in its own ticket only: marking the other one done does not finish it.
    const gone = new Set(all.filter((m) => hasMessage(r.own, m.n) && !(r.rest && hasMessage(r.rest, m.n))).map((m) => m.n))
    if (r.rest) shown.set(r.rest.id, new Set([...(shown.get(r.rest.id) ?? [])].filter((x) => !gone.has(x))))
    // So does what the user has finished: each is opened again, and marked done again, for itself.
    const over = finished.get(at.id)
    if (over) {
      // Its own ticket may be there already, with what was finished in it.
      const had = finished.get(r.own.id)
      finished.set(r.own.id, { known: new Set([...(had?.known ?? []), ...[...over.known].filter((x) => gone.has(x))]), texts: new Set(had?.texts) })
      finished.set(at.id, { known: new Set([...over.known].filter((x) => !gone.has(x))), texts: over.texts })
    }
    shown.set(r.own.id, new Set(all.filter((m) => hasMessage(r.own, m.n)).map((m) => m.n)))
    // The tags of the thread's messages go along, and one on the ticket stays.
    const its = later.get(at.id)
    if (its && r.rest) {
      const isIn = (ts: string): boolean => all.some((m) => tsOf(m.n) === ts && m.talk.channelId === at.channelId && (isDirect(m.talk) ? tsOf(m.thread ?? m.n) : startOf(m.talk)) === at.threadTs)
      const [goes, stays] = [its.messages.filter(isIn), its.messages.filter((ts) => !isIn(ts))]
      if (goes.length > 0) {
        joins.tagsSplit++
        later.set(r.own.id, { whole: false, messages: goes })
      }
      if (its.whole || stays.length > 0) later.set(at.id, { whole: its.whole, messages: stays })
      else later.delete(at.id)
    }
    trail.push(...tickets.map(short))
  }

  /**
   * A day on version 1.1, or a new start of the app. That version's Jira sync saves the Jira tickets without the fields it does not
   * know, so what was attached to one, and what the user had finished there, is known only from the hidden tickets. That it would
   * do so with a ticket from Slack as well, when the user marks one done or starts it there, is left out.
   */
  function versionsChange(): void {
    if (random() < 0.5) {
      const before = seen()
      tickets = tickets.map((t) => {
        if (t.source !== 'jira' || random() < 0.3) return t
        const { id, source, key, title, sessionId, createdAt, updatedAt, done } = t
        finished.delete(id)
        shown.delete(id)
        return { id, source, key, title, ...(sessionId !== undefined && { sessionId }), createdAt, updatedAt, done }
      })
      const back = seen().filter((t) => !before.some((x) => x.id === t.id))
      for (const t of back) opened.add(t.id)
      joins.back += back.length
      mixed = true
      trail.push('  a day on version 1.1', ...tickets.map(short))
      judge()
    }
    // A start that was still running has ended with the app: such a ticket goes where it belongs at its next report.
    for (const id of running) opened.add(id)
    running.clear()
    launch()
    trail.push('  the app starts', ...tickets.map(short))
    judge()
  }

  function userActs(): void {
    if (world.versions && random() < 0.35) versionsChange()
    if (world.work && random() < 0.3) splitOne()
    if (world.tags) for (let left = Math.floor(random() * (world.work ? 9 : 4)); left > 0 && seen().length > 0; left--) tagSomething()
    const open = seen().filter((t) => !t.done)
    const done = seen().filter((t) => t.done)
    if (done.length > 0 && random() < (world.restless ? 0.5 : 0.25)) {
      // Opened again, by hand or by resuming it: it waits for its unanswered asks again.
      const t = pick(done)
      const over: Partial<Ticket> = { done: false, ...(random() < 0.5 && { sessionId: 's' }) }
      openedByHand(t)
      tickets = tickets.map((x) => (x.id === t.id ? { ...x, ...over } : x))
      trail.push(`  the user: opens ${t.key} again`)
    }
    if (open.length === 0 || random() > (world.restless ? 0.8 : 0.45)) return
    const t = pick(open)
    const act = pick(['done', 'done', 'start', 'starting'])
    trail.push(`  the user: ${act} ${t.key}`)
    if (act === 'starting') running.add(t.id)
    if (act === 'start') tickets = tickets.map((x) => (x.id === t.id ? { ...x, sessionId: 's' } : x))
    if (act === 'done') {
      finish(t)
      tickets = tickets.map((x) => (x.id === t.id ? markDone(x, now) : x))
    }
  }

  /** In a world with `work`: what is said names a key now and then, and a new thread may be one that is posted a second time. */
  function saySomething(): void {
    const key = (): string => (random() < 0.3 ? ` It is about ${pick(['ABC-1', 'ABC-1', 'DEF-2', 'UTF-8', 'ABC-1 and DEF-2', 'https://x.atlassian.net/browse/def-2', 'ABC-1 and not ABC-9', 'ABC-1, as in https://x.atlassian.net/browse/XYZ-4'])}.` : '')
    const mine = random() < 0.25
    if (random() < 0.4) {
      const first = pick([undefined, ...all.filter((m) => m.n === m.talk.root)])
      const channelId = pick((world.teams ? ['C0123ABCD', CHANNEL, OTHER_CHANNEL] : ['C0123ABCD', 'C0456EFGH', 'C0789JKLM']).filter((c) => c !== first?.talk.channelId))
      const talk: Talk = { channelId, name: '#x', root: ++n }
      talks.push(talk)
      all.push({ n, talk, mine: false, asks: random() < 0.7, text: first?.text ?? `Can you look at case ${n} of the list? It has to be done before the release goes out.${key()}` })
      return
    }
    const talk = pick(talks)
    const roots = isDirect(talk) && talk.channelId !== CHAT ? all.filter((m) => m.talk === talk && m.thread === undefined && n - m.n < 8) : []
    const thread = talk.root ?? (roots.length > 0 && random() < 0.35 ? pick(roots).n : undefined)
    all.push({ n: ++n, talk, mine, asks: !mine && (isDirect(talk) || random() < 0.5), ...(thread !== undefined && { thread }), text: `Any news on number ${n}?${key()}` })
  }

  if (world.old) {
    // What was said while version 1.1 ran: each ask that it found has a ticket, some of them begun or finished.
    for (let left = 4 + Math.floor(random() * 8); left > 0; left--) saySomething()
    for (const m of all.filter((x) => x.asks && random() < 0.8)) {
      const [begun, over] = [random() < 0.15, random() < 0.15]
      known.add(m.n)
      told.known.add(m.n)
      const t: Ticket = {
        id: `old-${m.n}`,
        source: 'slack',
        key: `SLACK-${m.n}`,
        title: `@you in #x: ${m.text}`,
        description: m.text,
        slack: { channel: pick(['x', 'X team']), author: 'Jane', permalink: linkOf(m), threadTs: pick(['odd', '']), channelId: m.talk.channelId },
        // The store fills it in from the link whenever it reads one.
        sourceTime: { at: secondsOf(m.n) * 1000, kind: 'sent' },
        createdAt: 1000 + m.n,
        updatedAt: 1000 + m.n,
        done: over,
        ...(begun && { sessionId: 's' })
      }
      tickets = [...tickets, t]
      shown.set(t.id, new Set([m.n]))
      if (over) {
        doneAtLaunch.add(t.id)
        finish(t)
      }
    }
    now = secondsOf(n) * 1000 + 5000
    if (world.tags) for (let left = 6; left > 0; left--) tagSomething()
    trail.push('as version 1.1 left it', ...tickets.map(short))
    launch()
    trail.push('merged at launch', ...tickets.map(short))
    judge()
  }

  const checks = 3 + Math.floor(random() * 4)
  for (let i = 0; i < checks; i++) {
    for (let left = 1 + Math.floor(random() * (world.busy ? 25 : 4)); left > 0; left--) {
      if (world.work) {
        saySomething()
        continue
      }
      const talk = pick(talks)
      const mine = random() < 0.3
      const roots = talk.channelId === CHAT ? [] : all.filter((m) => m.talk === talk && m.thread === undefined && n - m.n < 8)
      const thread = talk.root ?? (roots.length > 0 && random() < 0.35 ? pick(roots).n : undefined)
      const before = all.filter((m) => m.talk === talk && m.asks)
      // Some asks begin with the words of an earlier one.
      const text = before.length > 0 && random() < 0.3 ? `${pick(before).text} Also number ${n + 1}.` : `Can you look at case ${n + 1} of the list?`
      all.push({ n: ++n, talk, mine, asks: !mine && (direct || random() < 0.4), ...(thread !== undefined && { thread }), text })
    }
    now = secondsOf(n) * 1000 + 5000
    for (const talk of talks) check(talk)
    judge()
    userActs()
    judge()
  }
  return { wrong: [...wrong], reports, joins }
}

describe('invented conversations: each ask is told and shown until it is answered or finished, and a repeat changes nothing', () => {
  // The seeds beside a world found something once that the first 60 do not.
  it.each<[string, World, number[]?]>([
    ['reported in order', { inOrder: true }],
    ['reported in any order, with messages that a check misses', { late: 0.2 }],
    ['with more messages than a ticket keeps', { busy: true, late: 0.1 }],
    ['with texts that have no time', { inOrder: true, texts: 0.3 }],
    ['with two people of the same name', { texts: 0.2, sameName: true }],
    ['in a thread that is marked done and opened again', { restless: true, late: 0.3 }],
    ['with links that point to any message, and messages that ask for nobody', { links: true, late: 0.2 }],
    ['with all of it', { late: 0.15, texts: 0.2, busy: true }],
    ['with threads about Jira tickets, and posts in two channels', { work: true, late: 0.2 }],
    ['the same, reported in order', { work: true, inOrder: true }],
    ['the same, with links that point to any message', { work: true, links: true, late: 0.1 }, [1328]],
    ['with the tickets of version 1.1, merged at launch', { work: true, old: true, late: 0.1 }],
    ['with days on version 1.1 in between, and the app started again', { work: true, versions: true, late: 0.1 }, [1267, 1364, 3835]],
    ['and with its tickets merged at launch', { work: true, versions: true, old: true, late: 0.1 }, [1318, 2357, 2691, 3270, 4287]],
    ['with tickets and messages in To do', { tags: true, late: 0.2, texts: 0.1 }],
    ['the same, with more messages than a ticket keeps', { tags: true, busy: true, late: 0.1 }],
    ['the same, in a thread that is marked done and opened again', { tags: true, restless: true, late: 0.3 }],
    ['the same, with threads about Jira tickets, merges and splits', { tags: true, work: true, late: 0.2 }],
    ['the same, with the tickets of version 1.1, merged at launch', { tags: true, work: true, old: true, late: 0.1 }],
    ['in Teams, in any order, with messages that a check misses', { teams: true, late: 0.2 }],
    ['in Teams, with more messages than a ticket keeps', { teams: true, busy: true, late: 0.1 }],
    ['in Teams, in a thread that is marked done and opened again', { teams: true, restless: true, late: 0.3 }],
    ['in Teams, with links that point to any message, and messages that ask for nobody', { teams: true, links: true, late: 0.2 }],
    ['in Teams, with tickets and messages in To do', { teams: true, tags: true, late: 0.2 }],
    ['in Slack and Teams, with threads about Jira tickets, and posts in both', { teams: true, work: true, late: 0.2 }],
    ['the same, with tickets and messages in To do, merges and splits', { teams: true, tags: true, work: true, late: 0.2 }]
  ])('%s', (_name, world, more = []) => {
    const wrong: string[] = []
    let reports = 0
    const joins: Joins = { attached: 0, crossPosted: 0, gone: 0, merged: 0, split: 0, back: 0, tagsJoined: 0, tagsSplit: 0, tagsOpened: 0, tagsBack: 0 }
    // The long conversations take ten times as long. Of the merges and splits only some have a tag to take along, and a chat of Teams
    // is in none of them.
    for (const seed of [...Array.from({ length: world.busy ? 12 : world.tags && world.work ? (world.teams ? 500 : 200) : 60 }, (_, i) => i + 1), ...more]) {
      const run = simulate(seed, world)
      reports += run.reports
      for (const k of Object.keys(joins) as Array<keyof Joins>) joins[k] += run.joins[k]
      wrong.push(...run.wrong.map((w) => `seed ${seed}: ${w}`))
    }
    expect(wrong).toEqual([])
    // It would also find nothing if it reported nothing.
    expect(reports).toBeGreaterThan(250)
    if (world.work) for (const k of ['attached', 'crossPosted', 'gone', 'split', ...(world.old ? (['merged'] as const) : []), ...(world.versions ? (['back'] as const) : []), ...(world.tags ? (['tagsJoined', 'tagsSplit', 'tagsBack'] as const) : [])] as const) expect([k, joins[k] > 5]).toEqual([k, true])
  })
})
