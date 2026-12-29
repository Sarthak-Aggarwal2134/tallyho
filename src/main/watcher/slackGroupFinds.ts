// Which Slack groups the user may be in, and what he has said of them, kept in <appData>/slack-groups.json (docs/architecture/slack-groups.md).
// Slack is looked through once, beside a check, and after that only when the user asks for it. The groups that he is in are in the settings.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import { groupCandidates, tagsInTickets, threadKey, type GroupsView, type GroupTag } from '@shared/groupCandidates'
import type { Refusal } from '@shared/ipc'
import { GROUP_ID_PATTERN, isGroupId, type Settings, type SlackScope } from '@shared/settings'
import { GROUP_ASK_MS, isToGroup, withGroups } from '@shared/slackGroups'
import { openGroupAsks, threadOf } from '@shared/slackThread'
import { appOf, CHANNEL_ID_PATTERN, isDirectMessage, MESSAGE_TS_PATTERN, parseSlackLink, slackTsToMs } from '@shared/slackLink'
import type { Ticket } from '@shared/ticket'
import { createSaver, unlessMissing, UnreadableFileError, writeAtomic } from '../store/files'
import { ID_BEGINS, type FindRequest, type TrackedPlace } from './slackCourier'

const NAME = 'slack-groups.json'
/** A look that brings no whole answer is made twice more, and then only when the user asks for it. */
export const MAX_TRIES = 3
const MAX_FOUND = 400
const MAX_WROTE = 300
const MAX_LINKS = 10
const MAX_IDS = 500
const SETTLED_MS = 2000
const HOUR_MS = 3_600_000
/**
 * A group costs a check its search and no thread. So whether somebody has answered is looked for only by a check that has no other thread to
 * read, which then goes on for one round more: in so many threads a day, those that were not looked at for longest, each only after so long.
 */
export const LOOKS_AGAIN_MS = 6 * HOUR_MS
export const READS_A_DAY = 2
/** So many searches of the look go with one check. All seven at once made its request so long that it cost 40 times as much. */
const PARTS_A_CHECK = 2
/** Nobody has answered yet, most likely. */
const TOO_NEW_MS = HOUR_MS

interface Kept {
  /** When Slack was last looked through, to the end. */
  lookedAt?: number | undefined
  /** Of the look that goes on: what has been searched for already, and how often in a row a part of it has failed. */
  looked: string[]
  tries: number
  found: GroupTag[]
  /** Threads in which a look has found words of the user, as channel id/ts. */
  wrote: string[]
  /** The groups that he is not in. */
  no: string[]
  /** Of the groups that he is in, those that a check has looked for: the first search of one goes further back. */
  searched: string[]
  /** Threads of links that he gave. `isRead`: no check reads it again. */
  links: Array<{ channelId: string; threadTs: string; isRead?: boolean | undefined; tries?: number | undefined }>
  /** When a check has last looked whether somebody has answered in the thread of a row, by channel id/ts. */
  looks: Record<string, number>
  /** When a check last did that, for each thread that it asked for. */
  reads: number[]
}

const key = z.string().regex(/^[A-Z0-9]{3,20}\/\d{10}\.\d{6}$/)
const ids = z.array(z.string().regex(GROUP_ID_PATTERN)).default(() => [])
const channelId = z.string().regex(CHANNEL_ID_PATTERN)
const ts = z.string().regex(MESSAGE_TS_PATTERN)
const text = z.string().max(5000)
const fileSchema = z.looseObject({
  lookedAt: z.number().optional(),
  looked: z.array(z.string().max(5)).default(() => []),
  tries: z.number().int().min(0).default(0),
  found: z.array(z.object({ id: z.string().regex(GROUP_ID_PATTERN), channelId, threadTs: ts, ts, place: text, author: text, text, mine: z.literal(true).optional() }).transform(({ mine, ...t }) => ({ ...t, ...(mine && { mine }) }))).default(() => []),
  wrote: z.array(key).default(() => []),
  no: ids,
  searched: ids,
  links: z.array(z.object({ channelId, threadTs: ts, isRead: z.boolean().optional(), tries: z.number().int().min(0).optional() })).default(() => []),
  looks: z.record(key, z.number()).default(() => ({})),
  reads: z.array(z.number()).default(() => [])
})

export interface GroupFile {
  readonly kept: Kept
  readonly problem?: string
  save(): Promise<void>
}

/** With nothing in it yet, and kept nowhere: for tests. */
export const noGroupFile = (): GroupFile => ({ kept: fileSchema.parse({}), save: () => Promise.resolve() })

/** One that cannot be read is never written over, and then Slack is not looked through: that would be done at every start. */
export async function openGroupFile(root: string, onError: (err: unknown) => void): Promise<GroupFile> {
  const path = join(root, NAME)
  try {
    const said = await unlessMissing(NAME, () => readFile(path, 'utf8'))
    let kept: Kept
    try {
      kept = fileSchema.parse(said === undefined ? {} : JSON.parse(said))
    } catch {
      throw new UnreadableFileError(`${NAME} is damaged or from a newer version of the app`)
    }
    return { kept, save: createSaver(() => writeAtomic(path, kept)) }
  } catch (err) {
    onError(err)
    return { kept: fileSchema.parse({}), problem: 'What the app has found of Slack groups cannot be read, so it does not look for any.', save: () => Promise.resolve() }
  }
}

/** What a check has brought beside its reports (`tags()` in slackCourier.ts). `isWhole`: nothing of it is still to come. */
export interface GroupFinds {
  found: GroupTag[]
  wrote: string[]
  isWhole: boolean
  /** Slack has refused a search of the look, or answered it in a form that the app does not know. */
  hasErrors: boolean
}

/** What the next check does beside its own work. */
export interface GroupWork {
  find?: FindRequest
  newGroups?: string[]
  spare?: TrackedPlace[]
}
/** What came of that. `isRead`: the check has read Slack. `spared`: the rows that it has looked at, by channel id/ts. */
export interface GroupNews {
  finds?: GroupFinds | undefined
  isRead: boolean
  spared: string[]
}

export interface GroupDesk {
  view(): Promise<GroupsView>
  /** What the user has said. Only of what he was shown. */
  answer(said: { mine: Array<{ id: string; name?: string | undefined }>; not: string[] }): Promise<void>
  /** For his own press: the next check looks through Slack again, and what he has said no to is asked about again. He may have joined one. */
  lookAgain(): Promise<void>
  /** `isThere`: the app has the message, so its group is asked about at once. Else the next check reads its thread. */
  addLink(url: string): Promise<{ ok: true; isThere: boolean } | Refusal>
  /** `hasReads`: the check is known to have a thread to read. A thread that no search has found is read only where all may be read. */
  forCheck(o: Pick<Settings, 'teamHandles'> & { scope: SlackScope; hasReads: boolean }): Promise<GroupWork>
  /** Of a check that had `work` and has made calls. */
  heard(work: GroupWork, news: GroupNews): Promise<void>
  settingsSaved(saved: Pick<Settings, 'teamHandles'>): Promise<void>
  onTicket(): void
}

export function createGroupDesk(d: {
  file: GroupFile
  tickets(): Promise<Ticket[]>
  /** Saves a ticket and tells the windows of it. */
  update(id: string, change: (t: Ticket) => Ticket): Promise<void>
  settings(): Promise<Settings>
  saveSettings(change: (s: Settings) => Settings): Promise<unknown>
  onChanged(view: GroupsView): void
  now(): number
  onError(err: unknown): void
  setTimer?(fn: () => void, ms: number): () => void
}): GroupDesk {
  const { kept, problem } = d.file
  const setTimer = d.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t) })
  const isDue = (): boolean => problem === undefined && kept.lookedAt === undefined && kept.tries < MAX_TRIES
  const toLookFor = (): string[] => ID_BEGINS.filter((begin) => !kept.looked.includes(begin))
  const toRead = (): Kept['links'] => (problem === undefined ? kept.links.filter((l) => !l.isRead) : [])
  const save = (): Promise<void> => d.file.save()
  let told: string | undefined
  let cancel: (() => void) | undefined
  let known: string[] | undefined

  /** The thread of the latest link was asked for, and the app knows of no group in it. */
  function isLinkForNothing(tickets: Ticket[]): boolean {
    const last = kept.links.at(-1)
    return last?.isRead === true && ![...kept.found, ...tagsInTickets(tickets).tags].some((t) => threadKey(t) === threadKey(last))
  }
  async function view(): Promise<GroupsView> {
    const [tickets, { teamHandles }] = await Promise.all([d.tickets(), d.settings()])
    const mine = teamHandles.filter(isGroupId)
    return {
      candidates: groupCandidates({ tickets, found: kept.found, wrote: kept.wrote, linked: kept.links.map(threadKey), answered: new Set([...mine, ...kept.no]) }),
      hasAnswered: mine.length > 0 || kept.no.length > 0,
      ...(kept.lookedAt !== undefined && { lookedAt: kept.lookedAt }),
      isDue: isDue(),
      toRead: toRead().length,
      ...(isLinkForNothing(tickets) && { isLinkForNothing: true }),
      ...(problem !== undefined && { problem })
    }
  }
  async function tell(): Promise<void> {
    const next = await view()
    const said = JSON.stringify(next)
    if (said === told) return
    told = said
    d.onChanged(next)
  }
  const latest = <T>(all: T[], max: number): T[] => all.slice(-max)
  /** The rows whose threads a check may look at, the longest not looked at first, and of those that never were the oldest. */
  function rowsToRead(tickets: Ticket[]): TrackedPlace[] {
    const now = d.now()
    const left = READS_A_DAY - kept.reads.filter((at) => now - at < 24 * HOUR_MS).length
    if (left <= 0) return []
    const rows = tickets.flatMap((t) => {
      const thread = isToGroup(t, now) ? threadOf(t.slack!) : undefined
      const [first, last] = thread ? [openGroupAsks(t.slack!)[0], openGroupAsks(t.slack!).at(-1)] : []
      return thread && first && last && now - (slackTsToMs(last.ts) ?? now) >= TOO_NEW_MS ? [{ thread, at: kept.looks[threadKey(thread)] ?? 0, since: first.ts }] : []
    })
    return rows
      .filter((r) => now - r.at >= LOOKS_AGAIN_MS)
      .sort((a, b) => a.at - b.at || (a.since < b.since ? -1 : 1))
      .slice(0, left)
      .map((r) => r.thread)
  }

  return {
    view,

    async answer({ mine, not }) {
      const names = Object.fromEntries(mine.flatMap(({ id, name }) => (name?.trim() ? [[id, name.trim()]] : [])))
      if (mine.length > 0) await d.saveSettings((s) => ({ ...s, teamHandles: [...new Set([...s.teamHandles, ...mine.map((g) => g.id)])], groupNames: { ...s.groupNames, ...names } }))
      kept.no = latest([...new Set([...kept.no.filter((id) => !mine.some((g) => g.id === id)), ...not])], MAX_IDS)
      await save()
      await tell()
    },

    async lookAgain() {
      delete kept.lookedAt
      kept.looked = []
      kept.tries = 0
      kept.no = []
      await save()
      await tell()
    },

    async addLink(url) {
      const link = parseSlackLink(url.trim())
      if (!link || appOf({ permalink: url.trim() }) !== 'slack') return { refused: 'That is no link to a message in Slack.' }
      if (isDirectMessage(link.channelId)) return { refused: 'That is a direct message. Take a message in a channel that tags the group.' }
      if (problem !== undefined) return { refused: problem }
      const thread = { channelId: link.channelId, threadTs: link.threadTs ?? link.messageTs }
      const { teamHandles, slackScope } = await d.settings()
      const its = [...tagsInTickets(await d.tickets()).tags, ...kept.found].filter((t) => threadKey(t) === threadKey(thread))
      if (its.length > 0 && its.every((t) => teamHandles.includes(t.id))) return { refused: 'The groups that are tagged there are in your list already.' }
      if (its.length === 0 && slackScope !== 'all') return { refused: 'The checks do not read all of your Slack, so the app cannot open that thread. Add the group by its id.' }
      // The user means it: what he has said no to is asked about again.
      kept.no = kept.no.filter((id) => !its.some((t) => t.id === id))
      kept.links = latest([...kept.links.filter((l) => threadKey(l) !== threadKey(thread)), { ...thread, ...(its.length > 0 && { isRead: true }) }], MAX_LINKS)
      await save()
      await tell()
      return { ok: true, isThere: its.length > 0 }
    },

    async forCheck({ teamHandles, scope, hasReads }) {
      const threads: FindRequest['threads'] = (scope === 'all' ? toRead() : []).map(({ channelId, threadTs }) => ({ channelId, threadTs }))
      const newGroups = teamHandles.filter((id) => isGroupId(id) && !kept.searched.includes(id))
      const spare = scope === 'all' && !hasReads && !isDue() && threads.length === 0 ? rowsToRead(await d.tickets()) : []
      return { ...(spare.length > 0 && { spare }), ...((isDue() || threads.length > 0) && { find: { begins: isDue() ? toLookFor().slice(0, PARTS_A_CHECK) : [], threads } }), ...(newGroups.length > 0 && { newGroups }) }
    },

    async heard({ find, newGroups = [] }, { finds, isRead, spared }) {
      if (!find && newGroups.length === 0 && spared.length === 0) return
      if (spared.length > 0) {
        kept.reads = [...kept.reads, ...spared.map(() => d.now())].slice(-READS_A_DAY)
        const stay = Object.entries(kept.looks).filter(([, at]) => d.now() - at < GROUP_ASK_MS)
        kept.looks = Object.fromEntries([...stay, ...spared.map((entry) => [entry, d.now()] as const)])
      }
      if (isRead) kept.searched = latest([...new Set([...kept.searched, ...newGroups])], MAX_IDS)
      if (find) {
        const all = [...kept.found, ...(finds?.found ?? []).map((t) => ({ ...t, text: t.text.slice(0, 1000), author: t.author.slice(0, 200), place: t.place.slice(0, 200) }))]
        kept.found = latest([...new Map(all.map((t) => [`${t.id}/${t.channelId}/${t.ts}`, t])).values()], MAX_FOUND)
        kept.wrote = latest([...new Set([...kept.wrote, ...(finds?.wrote ?? [])])], MAX_WROTE)
        if (find.begins.length > 0) {
          const isGood = finds?.isWhole === true && !finds.hasErrors
          kept.tries = isGood ? 0 : kept.tries + 1
          if (isGood) kept.looked = [...new Set([...kept.looked, ...find.begins])]
          if (toLookFor().length === 0) [kept.lookedAt, kept.looked] = [d.now(), []]
        }
        // Whatever came of it, a thread that is not read has an end too: it would cost each check a run more.
        const asked = new Set(find.threads.map((t) => threadKey(t)))
        kept.links = kept.links.map((l) => (!asked.has(threadKey(l)) ? l : { ...l, tries: (l.tries ?? 0) + 1, ...((finds?.isWhole || (l.tries ?? 0) + 1 >= MAX_TRIES) && { isRead: true }) }))
      }
      await save()
      await tell()
    },

    async settingsSaved({ teamHandles }) {
      const next = teamHandles.filter(isGroupId)
      const before = known
      known = next
      // At the start nothing has changed: a settings file that was set aside as damaged must take no mark off a ticket.
      if (before === undefined || before.join() === next.join()) return
      const out = before.filter((id) => !next.includes(id))
      if (out.length > 0) {
        // Taken out in Settings: that is an answer too. Put in again, its messages of the last days are looked for again.
        kept.no = latest([...new Set([...kept.no, ...out])], MAX_IDS)
        kept.searched = kept.searched.filter((id) => !out.includes(id))
        await save()
      }
      for (const t of await d.tickets()) if (withGroups(t, next) !== t) await d.update(t.id, (cur) => withGroups(cur, next)).catch(d.onError)
      await tell()
    },

    onTicket() {
      cancel ??= setTimer(() => {
        cancel = undefined
        void tell().catch(d.onError)
      }, SETTLED_MS)
    }
  }
}
