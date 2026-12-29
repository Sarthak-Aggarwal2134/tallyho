import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isFileNotice } from '@shared/ipc'
import { visibleTickets } from '@shared/sameWork'
import { isWaiting, slackAbout, slackPreview, waitingLinked } from '@shared/slackThread'
import type { SlackMessage, SlackRef, Ticket } from '@shared/ticket'
import { mergeDuplicates, planMerges } from '../../src/main/store/mergeDuplicates'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { takeIn } from '../../src/main/watcher/joining'
import { seeded } from '../shared/random'

/** Set by a test: what becomes of the copy before it is checked, and of a folder before it gets another name. */
const disk = vi.hoisted(() => ({ afterCopy: undefined as ((copy: string) => Promise<void>) | undefined, beforeRename: undefined as ((from: string) => void) | undefined, copies: 0 }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return {
    ...real,
    cp: async (from: string, to: string, o: object): Promise<void> => {
      disk.copies++
      await real.cp(from, to, o)
      await disk.afterCopy?.(to)
    },
    rename: async (from: string, to: string): Promise<void> => {
      disk.beforeRename?.(from)
      await real.rename(from, to)
    }
  }
})

const NOW = Date.UTC(2023, 10, 20)
const ts = (n: number): string => `${1_700_000_000 + n}.000100`
const link = (channelId: string, n: number, thread?: number): string =>
  `https://x.slack.com/archives/${channelId}/p${ts(n).replace('.', '')}${thread === undefined ? '' : `?thread_ts=${ts(thread)}&cid=${channelId}`}`
const said = (n: number, text: string, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(n), author: 'Jane Doe', text, ...over })
const mine = (n: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(n), author: 'me', text: `on it ${n}`, mine: true, ...over })

const DM = 'D0123ABCD'
const CHANNEL = 'C0123ABCD'

/** A Slack ticket as version 1.1 saved it: a link and a text, and no messages. The n-th was made n ms after the first. */
const old = (n: number, channelId: string, text = `ask ${n}`, over: Partial<Ticket> = {}, slack: Partial<SlackRef> = {}): Ticket => ({
  id: `slack-${n}`,
  source: 'slack',
  key: `SLACK-${n}`,
  title: `@you in #x: ${text}`,
  url: link(channelId, n),
  description: text,
  permissionMode: 'plan',
  slack: { channel: 'x', author: 'Jane Doe', permalink: link(channelId, n), threadTs: ts(n), channelId, ...slack },
  sourceTime: { at: (1_700_000_000 + n) * 1000, kind: 'sent' },
  createdAt: 1000 + n,
  updatedAt: 1000 + n,
  done: false,
  ...over
})
const read = (t: Ticket, messages: SlackMessage[]): Ticket => ({ ...t, slack: { ...t.slack!, messages, readAt: 5 } })
const jira = (key: string, over: Partial<Ticket> = {}): Ticket => ({ id: key, source: 'jira', key, title: `Title ${key}`, createdAt: 1, updatedAt: 1, done: false, ...over })
const texts = (r: SlackRef | undefined): string[] => (r?.messages ?? []).map((m) => m.text)

describe('planMerges', () => {
  const plan = (list: Ticket[]): string[] => planMerges(list, NOW).map((m) => `${m.from} > ${m.into}`)

  it('open direct messages of one conversation go into the oldest', () => {
    expect(plan([old(3, DM), old(1, DM), old(2, DM), old(4, 'D0999WXYZ')])).toEqual(['slack-2 > slack-1', 'slack-3 > slack-1'])
  })

  it('one thread stored under two names is one', () => {
    const reply = old(5, CHANNEL, 'and now?', {}, { channel: 'Payments', permalink: link(CHANNEL, 5, 1) })
    expect(plan([old(1, CHANNEL), reply, old(6, CHANNEL)])).toEqual(['slack-5 > slack-1'])
  })

  describe('a split stays a split: an older ticket of that thread goes to the one that the user made of it', () => {
    const thread = { permalink: link(CHANNEL, 1), threadTs: ts(1) }
    const [before, own] = [old(1, CHANNEL, 'see ABC-1'), old(2, CHANNEL, 'see ABC-1', { ownTicket: true }, thread)]

    it('and not into the Jira ticket whose key it names', () => {
      expect(plan([jira('ABC-1'), before, own])).toEqual(['slack-1 > slack-2'])
    })

    it('nor when the user has finished that one: done ones are left alone, and it stays', () => {
      expect(plan([jira('ABC-1'), before, { ...own, done: true }])).toEqual([])
    })
  })

  it.each<[string, Partial<Ticket>]>([
    ['a session', { sessionId: 's' }],
    ['a worktree', { worktreePath: '/w', branch: 'b' }],
    ['a folder', { repoPath: '/r' }]
  ])('a ticket with %s only ever takes another one in', (_name, begun) => {
    const same = (n: number, over: Partial<Ticket> = {}): Ticket => old(n, CHANNEL, 'ask', over, { permalink: link(CHANNEL, 1), threadTs: ts(1) })
    expect(plan([same(1), same(2, begun)])).toEqual(['slack-1 > slack-2'])
    expect(plan([same(1, begun), same(2, begun)])).toEqual([])
  })

  it('an ask that a started ticket does not have stays in its own: nobody would see it there', () => {
    const later = old(5, CHANNEL, 'and now?', {}, { permalink: link(CHANNEL, 5, 1) })
    expect(plan([old(1, CHANNEL, 'ask', { sessionId: 's' }), later])).toEqual([])
    expect(plan([old(1, DM, 'ask', { sessionId: 's' }), old(2, DM)])).toEqual([])
  })

  it('done tickets are left alone, on both sides', () => {
    expect(plan([old(1, DM, 'a', { done: true }), old(2, DM), old(3, 'D0999WXYZ'), old(4, 'D0999WXYZ', 'b', { done: true })])).toEqual([])
    expect(plan([jira('ABC-1', { done: true }), old(1, CHANNEL, 'see ABC-1')])).toEqual([])
    // A done key is still a second key.
    expect(plan([jira('ABC-1', { done: true }), jira('DEF-2'), old(1, CHANNEL, 'ABC-1 or DEF-2')])).toEqual([])
  })

  it('a thread that names one Jira key goes to that ticket, a started one too, with the threads it was merged with', () => {
    expect(plan([jira('ABC-1', { sessionId: 's' }), old(1, CHANNEL, 'see ABC-1'), old(2, CHANNEL, 'see UTF-8')])).toEqual(['slack-1 > ABC-1'])
    const reply = old(5, CHANNEL, 'it is ABC-1', {}, { permalink: link(CHANNEL, 5, 1) })
    const steps = plan([jira('ABC-1'), old(1, CHANNEL, 'ask'), reply])
    expect(steps.at(-1)).toMatch(/> ABC-1$/)
    expect(steps).toHaveLength(2)
  })

  it('a thread that lists several keys stays, also when you have only one of them', () => {
    expect(plan([jira('ABC-12'), old(1, CHANNEL, 'Ready for review: ABC-10, ABC-11, ABC-12 and PAY-7')])).toEqual([])
    expect(plan([jira('ABC-12'), old(1, CHANNEL, 'ABC-12, see https://x.atlassian.net/browse/PAY-7')])).toEqual([])
    expect(plan([jira('OLD-1', { done: true }), jira('ABC-12'), old(1, CHANNEL, 'ABC-12 and OLD-3')])).toEqual([])
  })

  it('the same message in two channels goes to the first', () => {
    const text = 'can someone review the export job before the release goes out today?'
    expect(plan([old(2, 'C0999WXYZ', text), old(1, CHANNEL, text)])).toEqual(['slack-2 > slack-1'])
  })

  it('texts without a link, and threads the user split off, are left alone', () => {
    const noLink = (n: number): Ticket => old(n, DM, 'hi', {}, { permalink: '' })
    expect(plan([noLink(1), noLink(2), old(3, DM)])).toEqual([])
    expect(plan([jira('ABC-1'), old(1, CHANNEL, 'see ABC-1', { ownTicket: true })])).toEqual([])
    expect(plan([old(1, DM, 'a', { ownTicket: true, ownThread: ts(1) }), old(2, DM)])).toEqual([])
  })

  it('has nothing left to do once it is done', () => {
    const text = 'please look at ABC-1 today, all of you: it has to go out before the release'
    const start = [jira('ABC-1'), old(1, CHANNEL, text), old(2, 'C0999WXYZ', text), old(3, DM), old(4, DM), old(5, DM, 'x', { done: true })]
    let list = start
    for (const { from, into } of planMerges(start, NOW)) {
      const taken = takeIn(list.find((t) => t.id === into)!, list.find((t) => t.id === from)!, NOW)!
      list = list.map((t) => (t.id === into ? taken : t.id === from ? { ...t, mergedInto: into } : t))
    }
    expect(visibleTickets(list).map((t) => t.id)).toEqual(['ABC-1', 'slack-3', 'slack-5'])
    expect(planMerges(list, NOW)).toEqual([])
  })
})

describe('takeIn: one ticket goes into another', () => {
  it('keeps every message, is named after the one it shows, and gives Claude all the asks', () => {
    const a = old(1, DM, 'can you review the plan?')
    const b = old(2, DM, 'prod is down', {}, { author: 'Jane D' })
    const taken = takeIn(a, b, NOW)!
    expect(taken).toMatchObject({
      id: 'slack-1',
      key: 'SLACK-1',
      title: 'Jane D: prod is down',
      description: 'can you review the plan?\n\nprod is down',
      url: link(DM, 2),
      sourceTime: { at: 1_700_000_002_000 },
      createdAt: 1001,
      updatedAt: 1002
    })
    expect(taken.slack).toMatchObject({ author: 'Jane D', permalink: link(DM, 2) })
    for (const shown of [slackPreview(taken), slackAbout(taken)]) expect(shown).toMatchObject({ author: 'Jane D', text: 'prod is down' })
    expect(texts(taken.slack)).toEqual(['can you review the plan?', 'prod is down'])
    // Neither was read: the next check still has to.
    expect(taken.slack?.readAt).toBeUndefined()
  })

  it('a text longer than a message keeps its end', () => {
    const long = `${'long story '.repeat(250)}the end`
    expect(long.length).toBeGreaterThan(2000)
    expect(takeIn(old(1, DM, long), old(2, DM, 'short'), NOW)?.description).toBe(`${long}\n\nshort`)
    expect(takeIn(old(1, DM, 'short'), old(2, DM, long), NOW)?.description).toBe(`short\n\n${long}`)
  })

  it('a started ticket keeps its title, its text and its session', () => {
    const a = old(1, CHANNEL, 'ask', { sessionId: 's', branch: 'b', title: 'mine' })
    const b = read(old(2, CHANNEL, 'ask', {}, { permalink: link(CHANNEL, 1), threadTs: ts(1) }), [said(1, 'ask', { mentionsMe: true })])
    expect(takeIn(a, b, NOW)).toMatchObject({ sessionId: 's', branch: 'b', title: 'mine', description: 'ask', slack: { readAt: 5 } })
  })

  it('what each left out is joined, and a done mark stays behind', () => {
    const a = read(old(1, DM), [said(1, 'a')])
    const b = read(old(2, DM), [said(2, 'b')])
    a.slack!.leftOut = [ts(10), ts(12)]
    b.slack!.leftOut = [ts(11), ts(12)]
    b.slack!.doneUpTo = ts(2)
    const slack = takeIn(a, b, NOW)!.slack!
    expect(slack.leftOut).toEqual([ts(10), ts(11), ts(12)])
    expect(slack.doneUpTo).toBeUndefined()
  })

  it('goes to a Jira ticket as a thread of its own, which keeps everything else of that ticket', () => {
    const host = jira('ABC-1', { url: 'https://x.atlassian.net/browse/ABC-1', sourceTime: { at: 7, kind: 'assigned' }, description: 'from Jira' })
    const taken = takeIn(host, old(1, CHANNEL, 'see ABC-1'), NOW)!
    expect({ ...taken, linked: undefined, updatedAt: 1 }).toEqual({ ...host, linked: undefined })
    expect(taken.linked).toMatchObject([{ channelId: CHANNEL, threadTs: ts(1), permalink: link(CHANNEL, 1), messages: [{ text: 'see ABC-1', author: 'Jane Doe' }] }])
    expect(waitingLinked(taken)).toBe(true)
    // The same thread again joins the one that is there.
    expect(takeIn(taken, old(3, CHANNEL, 'and?', {}, { permalink: link(CHANNEL, 3, 1) }), NOW)?.linked?.map(texts)).toEqual([['see ABC-1', 'and?']])
  })

  it('a ticket that takes one in is shown, so where it went once itself is no longer noted', () => {
    const into = old(1, CHANNEL, 'ask', { mergedInto: 'ABC-1' })
    for (const from of [old(2, CHANNEL, 'other'), old(3, CHANNEL, 'and?', {}, { permalink: link(CHANNEL, 3, 1) })]) {
      const taken = takeIn(into, from, NOW)!
      expect(taken.id).toBe('slack-1')
      expect('mergedInto' in taken).toBe(false)
    }
  })

  it('brings a done ticket back when it waits, and only then', () => {
    const done = jira('ABC-1', { done: true })
    expect(takeIn(done, old(1, CHANNEL, 'see ABC-1'), NOW)?.done).toBe(false)
    expect(takeIn(done, read(old(1, CHANNEL), [said(1, 'see ABC-1', { mentionsMe: true }), mine(2)]), NOW)?.done).toBe(true)
  })

  it.each<[string, Ticket, Ticket]>([
    ['a started ticket', jira('ABC-1'), old(1, CHANNEL, 'x', { sessionId: 's' })],
    ['a done one', jira('ABC-1'), old(1, CHANNEL, 'x', { done: true })],
    ['one the user split off', jira('ABC-1'), old(1, CHANNEL, 'x', { ownTicket: true })],
    ['one with texts only', jira('ABC-1'), old(1, CHANNEL, 'x', {}, { permalink: '' })],
    ['a conversation of direct messages, into a Jira ticket', jira('ABC-1'), old(1, DM)],
    ['a Jira ticket', old(1, CHANNEL), jira('ABC-1')],
    ['itself', old(1, CHANNEL), old(1, CHANNEL)],
    ['anything, into texts', old(1, CHANNEL, 'x', {}, { permalink: '' }), old(1, CHANNEL, 'x', { id: 'other' })]
  ])('never %s', (_name, into, from) => expect(takeIn(into, from, NOW)).toBeUndefined())

  it('not while its session starts', () => {
    expect(takeIn(jira('ABC-1'), old(1, CHANNEL), NOW, (id) => id === 'slack-1')).toBeUndefined()
  })

  it('random pairs: the one that is left waits exactly when one of the two did, and no message is lost', () => {
    let merged = 0
    let kept = 0
    for (let seed = 1; seed <= 4000; seed++) {
      const random = seeded(seed)
      const channelId = random() < 0.5 ? DM : CHANNEL
      const root = channelId === CHANNEL ? 0 : undefined
      const many = random() < 0.1 ? 34 : 5
      const make = (id: number): Ticket => {
        const t = old(id, channelId, `ask ${id}`)
        const messages: SlackMessage[] = []
        for (let n = 0; n < many; n++) {
          if (random() < 0.5) continue
          const thread = root ?? (random() < 0.4 ? Math.floor(random() * n) : undefined)
          const label = thread !== undefined && thread !== n ? { threadTs: ts(thread) } : {}
          messages.push(random() < 0.4 ? mine(n, label) : said(n, `m${n}`, { ...label, ...(random() < 0.6 && { mentionsMe: true }) }))
        }
        const linked = messages.filter((m) => !m.mine).at(-1)
        const n = linked ? Number(linked.ts.slice(0, 10)) - 1_700_000_000 : id
        const place = { permalink: link(channelId, n, root), threadTs: ts(root ?? n) }
        const it: Ticket = { ...t, slack: { ...t.slack!, ...place }, ...(random() < 0.2 && { sessionId: 's' }) }
        return linked && random() < 0.85 ? read(it, messages) : it
      }
      const [a, b] = [make(1), make(2)]
      const taken = takeIn(a, b, NOW)
      if (!taken) {
        kept++
        continue
      }
      merged++
      expect([seed, isWaiting(taken)]).toEqual([seed, isWaiting(a) || isWaiting(b)])
      const has = new Set([...(taken.slack!.messages ?? []).map((m) => m.ts), ...(taken.slack!.leftOut ?? [])])
      expect([a, b].flatMap((t) => (t.slack!.messages ?? []).filter((m) => !has.has(m.ts)))).toEqual([])
    }
    // It would also find nothing if it merged nothing.
    expect(merged).toBeGreaterThan(1500)
    expect(kept).toBeGreaterThan(100)
  })
})

describe('mergeDuplicates', () => {
  let root: string
  let store: TicketStore
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'td-merge-'))
    store = createTicketStore(root)
    disk.afterCopy = undefined
    disk.copies = 0
  })
  afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

  const save = async (...list: Ticket[]): Promise<void> => {
    for (const t of list) await store.upsert(t)
  }
  const fileOf = (id: string, folder = 'tickets'): string => join(root, folder, id, 'ticket.json')
  const backups = async (): Promise<string[]> => (await readdir(root)).filter((n) => n.startsWith('tickets.bak'))
  /** Every file below a folder, with its text. */
  async function everything(dir: string): Promise<Record<string, string>> {
    const files = (await readdir(dir, { withFileTypes: true, recursive: true })).filter((e) => e.isFile())
    return Object.fromEntries(await Promise.all(files.map(async (e) => [join(e.parentPath, e.name).slice(dir.length), await readFile(join(e.parentPath, e.name), 'utf8')])))
  }

  it('hides the duplicates, keeps every file and message, and says which', async () => {
    await save(old(1, DM), old(2, DM), old(3, DM), jira('ABC-1'), old(4, CHANNEL, 'see ABC-1'))
    await store.appendEvent('slack-2', { kind: 'session-end', at: 1, sessionId: 's', reason: 'x' })
    const before = await everything(join(root, 'tickets'))
    expect(await mergeDuplicates(store, NOW)).toBe(3)

    expect((await store.list()).map((t) => t.id).sort()).toEqual(['ABC-1', 'slack-1'])
    const all = await store.listAll()
    expect(Object.fromEntries(all.map((t) => [t.id, t.mergedInto]))).toEqual({ 'ABC-1': undefined, 'slack-1': undefined, 'slack-2': 'slack-1', 'slack-3': 'slack-1', 'slack-4': 'ABC-1' })
    expect(texts((await store.get('slack-1'))?.slack)).toEqual(['ask 1', 'ask 2', 'ask 3'])
    expect((await store.get('slack-2'))?.description).toBe('ask 2')

    // The copy is what was there before, and nothing is gone from the folder itself.
    expect(await backups()).toEqual([`tickets.bak-${NOW}`])
    expect(await everything(join(root, `tickets.bak-${NOW}`))).toEqual(before)
    expect(Object.keys(await everything(join(root, 'tickets'))).sort()).toEqual(Object.keys(before).sort())

    const notice = store.settingsNotices().join('\n')
    expect(notice).toContain('Merged 3 duplicate Slack tickets into the ones they belong to. Nothing was deleted.')
    expect(notice).toContain('SLACK-2 and SLACK-3 into SLACK-1')
    expect(notice).toContain('SLACK-4 into ABC-1')
    expect(notice).toContain(`tickets.bak-${NOW}`)
    // The window shows it without being asked.
    expect(store.settingsNotices().map(isFileNotice)).toEqual([true])
  })

  it('a second run changes nothing, makes no other copy and says nothing', async () => {
    await save(old(1, DM), old(2, DM))
    await mergeDuplicates(store, NOW)
    const after = await everything(root)
    const again = createTicketStore(root)
    expect(await mergeDuplicates(again, NOW + 1)).toBe(0)
    expect(await everything(root)).toEqual(after)
    expect(again.settingsNotices()).toEqual([])
  })

  it('without a duplicate there is no copy, no notice and no change', async () => {
    await save(old(1, DM), jira('ABC-1'))
    const before = await everything(root)
    expect(await mergeDuplicates(store, NOW)).toBe(0)
    expect(await everything(root)).toEqual(before)
    expect(disk.copies).toBe(0)
    // Nor on a first start, when there is no folder yet.
    expect(await mergeDuplicates(createTicketStore(join(root, 'new')), NOW)).toBe(0)
  })

  it('one is one: the notice is right for a single ticket', async () => {
    await save(old(1, DM), old(2, DM))
    await mergeDuplicates(store, NOW)
    expect(store.settingsNotices()[0]).toMatch(/^Merged 1 duplicate Slack ticket into the one it belongs to\. Nothing was deleted\. /)
  })

  describe('without a complete copy nothing is merged, and the tickets are as they were', () => {
    const lost: Array<[string, (copy: string) => Promise<void>]> = [
      ['a file is missing', (copy) => rm(join(copy, 'slack-2', 'ticket.json'))],
      ['a file was cut', (copy) => writeFile(join(copy, 'slack-2', 'ticket.json'), '{')],
      ['a file has as many other bytes', async (copy) => {
        const file = join(copy, 'slack-2', 'ticket.json')
        await writeFile(file, (await readFile(file, 'utf8')).replace('ask 2', 'ask 9'))
      }],
      ['the disk is full', () => Promise.reject(Object.assign(new Error('ENOSPC: no space left'), { code: 'ENOSPC' }))]
    ]
    it.each(lost)('%s', async (_name, afterCopy) => {
      await save(old(1, DM), old(2, DM))
      const before = await everything(join(root, 'tickets'))
      disk.afterCopy = afterCopy
      expect(await mergeDuplicates(store, NOW)).toBe(0)
      expect(await everything(join(root, 'tickets'))).toEqual(before)
      // Half a copy never passes for one, and does not take room for ever.
      expect(await backups()).toEqual([])
      expect(store.settingsNotices().join()).toMatch(/^The tickets folder could not be copied \((ENOSPC|ENOENT|a file differs in the copy)\), so nothing was merged/)

      disk.afterCopy = undefined
      expect(await mergeDuplicates(store, NOW + 1)).toBe(1)
    })
  })

  it('half a copy of a run that was cut off does not count as one, and goes before the next; nothing else does', async () => {
    const notOurs = ['tickets.bak-1.part.old', 'tickets.bak-x.part', 'my tickets.bak-1.part', 'tickets.bak-1', 'tickets.bak-.part']
    for (const name of [`tickets.bak-${NOW - 5}.part`, 'tickets.bak-7.part', ...notOurs]) {
      await mkdir(join(root, name, 'slack-1'), { recursive: true })
      await writeFile(join(root, name, 'slack-1', 'ticket.json'), '{')
    }
    // Without anything to merge there is no copy, and nothing is touched.
    await save(old(1, DM))
    await mergeDuplicates(store, NOW - 1)
    expect(await backups()).toContain('tickets.bak-7.part')

    await save(old(2, DM))
    expect(await mergeDuplicates(store, NOW)).toBe(1)
    const left = (await readdir(root)).filter((n) => n !== 'tickets')
    expect(left.sort()).toEqual([...notOurs, `tickets.bak-${NOW}`].sort())
    expect(await readFile(join(root, 'tickets.bak-x.part', 'slack-1', 'ticket.json'), 'utf8')).toBe('{')
  })

  it('after a run that was cut off it goes on, without a second copy; for a ticket that the copy lacks there is a new one first', async () => {
    await save(old(1, DM), old(2, DM))
    disk.afterCopy = undefined
    const cut: TicketStore = { ...store, update: () => Promise.reject(new Error('cut off')) }
    expect(await mergeDuplicates(cut, NOW)).toBe(0)
    expect(await mergeDuplicates(store, NOW + 1)).toBe(1)
    expect([await backups(), disk.copies]).toEqual([[`tickets.bak-${NOW}`], 1])

    await save(old(3, DM))
    const before = await everything(join(root, 'tickets'))
    expect(await mergeDuplicates(store, NOW + 2)).toBe(1)
    expect((await store.list()).map((t) => t.id)).toEqual(['slack-1'])
    expect((await backups()).sort()).toEqual([`tickets.bak-${NOW}`, `tickets.bak-${NOW + 2}`])
    expect(await everything(join(root, `tickets.bak-${NOW + 2}`))).toEqual(before)
  })

  it('a ticket that cannot be merged does not cost a copy at every launch', async () => {
    await save(old(1, DM), old(2, DM))
    const flaky: TicketStore = { ...store, update: () => Promise.reject(new Error('EACCES')) }
    for (let n = 0; n < 4; n++) expect(await mergeDuplicates(flaky, NOW + n)).toBe(0)
    expect([await backups(), disk.copies]).toEqual([[`tickets.bak-${NOW}`], 1])
  })

  it('an older copy counts only when it has these tickets as they are now', async () => {
    await save(old(1, DM), old(2, DM), old(3, 'D0999WXYZ'), old(4, 'D0999WXYZ'))
    const cut: TicketStore = { ...store, update: () => Promise.reject(new Error('cut off')) }
    expect(await mergeDuplicates(cut, NOW)).toBe(0)
    // Another ticket, and what a session writes beside one, do not matter: the pass changes neither.
    await save(old(7, 'D0777WXYZ'))
    await store.appendEvent('slack-1', { kind: 'session-end', at: 1, sessionId: 's', reason: 'x' })
    expect(await mergeDuplicates(cut, NOW + 1)).toBe(0)
    expect(await backups()).toEqual([`tickets.bak-${NOW}`])

    await store.update('slack-1', (t) => ({ ...t, title: 'renamed' }))
    expect(await mergeDuplicates(store, NOW + 2)).toBe(2)
    expect((await backups()).sort()).toEqual([`tickets.bak-${NOW}`, `tickets.bak-${NOW + 2}`])
    expect(JSON.parse(await readFile(fileOf('slack-1', `tickets.bak-${NOW + 2}`), 'utf8'))).toMatchObject({ title: 'renamed' })
    expect(store.settingsNotices().join()).toContain(`kept as tickets.bak-${NOW + 2}.`)
  })

  describe('the copies of earlier merges (D6)', () => {
    const earlier = (n: number): string => `tickets.bak-${NOW - n}`
    const makes = async (...names: string[]): Promise<void> => {
      for (const name of names) {
        await mkdir(join(root, name, 'slack-1'), { recursive: true })
        await writeFile(join(root, name, 'slack-1', 'ticket.json'), name)
      }
    }
    beforeEach(() => save(old(1, DM), old(2, DM)))
    afterEach(() => void (disk.beforeRename = undefined))

    it('the oldest and the three newest stay; the others go, once the new one is complete', async () => {
      await makes(...[9, 8, 7, 6, 5].map(earlier))
      disk.afterCopy = () => Promise.reject(Object.assign(new Error('full'), { code: 'ENOSPC' }))
      expect(await mergeDuplicates(store, NOW - 1)).toBe(0)
      expect(await backups()).toHaveLength(5)
      disk.afterCopy = undefined
      expect(await mergeDuplicates(store, NOW)).toBe(1)
      expect((await backups()).sort()).toEqual([earlier(9), earlier(6), earlier(5), `tickets.bak-${NOW}`])
      expect(await readFile(fileOf('slack-1', earlier(9)), 'utf8')).toBe(earlier(9))
    })

    it('only folders that the app made count and go: no link, no file, and no name of somebody else', async () => {
      const outside = await mkdtemp(join(tmpdir(), 'td-elsewhere-'))
      await writeFile(join(outside, 'mine'), 'x')
      await makes(...[9, 8, 7, 6, 5].map(earlier), 'tickets.bak-5', 'tickets.bak-20231120', `${earlier(7)} copy`)
      await symlink(outside, join(root, earlier(4)))
      await writeFile(join(root, earlier(3)), 'a file')
      expect(await mergeDuplicates(store, NOW)).toBe(1)
      expect((await backups()).sort()).toEqual([earlier(9), earlier(6), earlier(5), earlier(4), earlier(3), `tickets.bak-${NOW}`, 'tickets.bak-5', 'tickets.bak-20231120', `${earlier(7)} copy`].sort())
      expect(await readFile(join(outside, 'mine'), 'utf8')).toBe('x')
      await rm(outside, { recursive: true, force: true, maxRetries: 5 })
    })

    it('the one that was just made never goes, also when the clock was set back', async () => {
      await makes(...[9, -5, -6, -7, -8].map(earlier))
      expect(await mergeDuplicates(store, NOW)).toBe(1)
      expect((await backups()).sort()).toEqual([9, 0, -6, -7, -8].map(earlier))
    })

    it('one that cannot be removed stops nothing, and none is ever half there under its own name', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      await makes(...[9, 8, 7, 6, 5].map(earlier))
      const renamed: string[] = []
      disk.beforeRename = (from) => {
        if (!from.includes('.bak-')) return
        renamed.push(from.slice(root.length + 1))
        if (from.endsWith(earlier(8))) throw Object.assign(new Error('no'), { code: 'EPERM' })
      }
      expect(await mergeDuplicates(store, NOW)).toBe(1)
      // First out of the way under the name of an unfinished one, which never counts and goes before the next copy.
      expect(renamed).toEqual([`tickets.bak-${NOW}.part`, earlier(8), earlier(7)])
      expect((await backups()).sort()).toEqual([earlier(9), earlier(8), earlier(6), earlier(5), `tickets.bak-${NOW}`])
      expect(store.settingsNotices().join()).toContain(`kept as tickets.bak-${NOW}.`)
      expect(error).toHaveBeenCalled()
      error.mockRestore()
    })

    it('the newest is told by its time: a folder of another name does not cost a second copy', async () => {
      const cut: TicketStore = { ...store, update: () => Promise.reject(new Error('cut off')) }
      expect(await mergeDuplicates(cut, NOW)).toBe(0)
      await makes('tickets.bak-5')
      await symlink(join(root, 'tickets'), join(root, `tickets.bak-${NOW + 1}`))
      expect(await mergeDuplicates(store, NOW + 2)).toBe(1)
      expect(disk.copies).toBe(1)
    })
  })

  it('cut off between its two writes: both tickets are there, and the next run ends it, behind a copy of what is there then', async () => {
    await save(jira('ABC-1'), old(1, CHANNEL, 'see ABC-1'))
    const cut: TicketStore = { ...store, update: (id, fn) => (id === 'slack-1' ? Promise.reject(new Error('cut off')) : store.update(id, fn)) }
    expect(await mergeDuplicates(cut, NOW)).toBe(0)
    expect((await store.list()).map((t) => t.id).sort()).toEqual(['ABC-1', 'slack-1'])
    expect(await mergeDuplicates(store, NOW + 1)).toBe(1)
    expect((await store.get('ABC-1'))?.linked).toHaveLength(1)
    expect(await backups()).toHaveLength(2)
  })

  it('one ticket that cannot be written does not stop the others', async () => {
    await save(old(1, DM), old(2, DM), old(3, 'D0999WXYZ'), old(4, 'D0999WXYZ'))
    const flaky: TicketStore = { ...store, update: (id, fn) => (id === 'slack-1' ? Promise.reject(new Error('EACCES')) : store.update(id, fn)) }
    expect(await mergeDuplicates(flaky, NOW)).toBe(1)
    expect((await store.list()).map((t) => t.id).sort()).toEqual(['slack-1', 'slack-2', 'slack-3'])
    expect(store.settingsNotices().join()).toContain('SLACK-4 into SLACK-3')
    expect(store.settingsNotices().join()).not.toContain('SLACK-2')
  })

  it('one that was started since the plan was made keeps its ticket', async () => {
    await save(old(1, DM), old(2, DM))
    const late: TicketStore = {
      ...store,
      update: async (id, fn) => {
        if (id === 'slack-1') await store.update('slack-2', (t) => ({ ...t, sessionId: '11111111-1111-4111-8111-111111111111' }))
        return store.update(id, fn)
      }
    }
    expect(await mergeDuplicates(late, NOW)).toBe(0)
    expect((await store.list()).map((t) => t.id).sort()).toEqual(['slack-1', 'slack-2'])
  })

  it('a damaged file is copied as it is, and neither merged nor replaced', async () => {
    await save(old(1, DM), old(2, DM), old(3, DM))
    await writeFile(fileOf('slack-2'), '{"id":"slack-')
    expect(await mergeDuplicates(store, NOW)).toBe(1)
    expect(await readFile(fileOf('slack-2'), 'utf8')).toBe('{"id":"slack-')
    expect(await readFile(fileOf('slack-2', `tickets.bak-${NOW}`), 'utf8')).toBe('{"id":"slack-')
  })

  describe('a thread with a damaged ticket and a readable one', () => {
    const same = (id: string): Ticket => ({ ...old(1, CHANNEL, 'the export fails'), id })
    const DAMAGED = '{"id":"slack-first'
    beforeEach(async () => {
      await save(same('slack-first'), { ...same('slack-second'), key: 'SLACK-2', createdAt: 2000 })
      await writeFile(fileOf('slack-first'), DAMAGED)
    })

    it('is left alone: the damaged one is neither merged nor written, and does not count as a duplicate', async () => {
      const before = await everything(root)
      expect(await mergeDuplicates(store, NOW)).toBe(0)
      expect(await everything(root)).toEqual(before)
      expect((await store.list()).map((t) => t.id)).toEqual(['slack-second'])
      expect(store.settingsNotices().join()).not.toContain('Merged')
    })

    it('also when other tickets are merged beside it', async () => {
      await save(old(2, DM), old(3, DM))
      expect(await mergeDuplicates(store, NOW)).toBe(1)
      expect(await readFile(fileOf('slack-first'), 'utf8')).toBe(DAMAGED)
      expect((await store.get('slack-second'))?.mergedInto).toBeUndefined()
    })

    it('once it is repaired, the next launch makes one of the two, also when there is a copy from before', async () => {
      await rm(join(root, 'tickets', 'slack-second'), { recursive: true })
      await save(old(2, DM), old(3, DM))
      expect(await mergeDuplicates(store, NOW)).toBe(1)
      // The second ticket was made later: the first copy does not have it.
      await save({ ...same('slack-second'), key: 'SLACK-9', createdAt: 2000 })
      await writeFile(fileOf('slack-first'), JSON.stringify(same('slack-first')))
      expect(await mergeDuplicates(store, NOW + 1)).toBe(1)
      expect((await store.list()).map((t) => t.id).sort()).toEqual(['slack-2', 'slack-first'])
      expect((await store.get('slack-second'))?.mergedInto).toBe('slack-first')
      expect(await backups()).toHaveLength(2)
    })
  })

  it('a file that cannot be read cannot be copied, so nothing is merged', async (ctx) => {
    if (process.getuid?.() === 0) ctx.skip()
    await save(old(1, DM), old(2, DM), old(3, DM))
    await chmod(fileOf('slack-3'), 0)
    expect(await mergeDuplicates(store, NOW)).toBe(0)
    await chmod(fileOf('slack-3'), 0o600)
    expect(await store.list()).toHaveLength(3)
  })

  it('a tickets folder that is a link to another one is really copied', async () => {
    await save(old(1, DM), old(2, DM))
    await rename(join(root, 'tickets'), join(root, 'elsewhere'))
    await symlink(join(root, 'elsewhere'), join(root, 'tickets'))
    const before = await everything(join(root, 'elsewhere'))
    expect(await mergeDuplicates(store, NOW)).toBe(1)
    expect(await everything(join(root, `tickets.bak-${NOW}`))).toEqual(before)
  })
})
