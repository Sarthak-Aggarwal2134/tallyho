// Where a ticket stands in the list "In folders". The worst that can go wrong is one that needs the user and is not in sight, and the
// next worst one that is nowhere, or twice.
import { describe, expect, it } from 'vitest'
import type { OwnFolder } from '@shared/folders'
import type { TicketStatus } from '@shared/status'
import type { Ticket } from '@shared/ticket'
import { countWords, folderOf, inFolders, sharedEpics, type Folder } from '../../src/renderer/src/tickets/folders'
import { newestFirst } from '../../src/renderer/src/tickets/searchTickets'
import { asks, mine, MINUTE, SENT, slackTicket, withThreads } from '../shared/slackTickets'

/** `at`: the higher, the newer. */
const jira = (n: number, at: number, parent?: number | { key: string; title?: string }, over: Partial<Ticket> = {}): Ticket => ({
  id: `SHOP-${n}`,
  source: 'jira',
  key: `SHOP-${n}`,
  title: `Title ${n}`,
  ...(parent !== undefined && { parent: typeof parent === 'number' ? { key: `SHOP-${parent}`, title: `Epic ${parent}` } : parent }),
  sourceTime: { at: at * MINUTE, kind: 'assigned' },
  createdAt: 1,
  updatedAt: at,
  done: false,
  ...over
})
const done = { done: true }
const recordOf = (list: Ticket[]): Record<string, Ticket> => Object.fromEntries(list.map((t) => [t.id, t]))
const foldersOf = (list: Ticket[], status: Record<string, TicketStatus> = {}, shown = list, own: OwnFolder[] = []) => inFolders(newestFirst(shown), recordOf(list), status, own)
/** "231 > 240": 240 stands under 231. */
const drawn = (rows: Folder['rows']): string[] => rows.map(({ ticket, under }) => [under, ticket.key].filter(Boolean).join(' > ').replaceAll('SHOP-', ''))

describe('what stands where', () => {
  it('tasks of one epic, the newest first, and the folder with the newest ticket first', () => {
    const { folders, rest } = foldersOf([jira(1, 1, 100), jira(2, 9, 100), jira(3, 5, 200), jira(4, 7)])
    expect(folders.map((f) => [f.key, f.title, drawn(f.rows)])).toEqual([['SHOP-100', 'Epic 100', ['2', '1']], ['SHOP-200', 'Epic 200', ['3']]])
    expect(rest.map((t) => t.id)).toEqual(['SHOP-4'])
  })

  it('the epic is my own ticket: the first row in its folder, which has its title', () => {
    const { folders } = foldersOf([jira(100, 1), jira(1, 5, 100), jira(2, 9, 100)])
    expect(folders.map((f) => [f.title, drawn(f.rows)])).toEqual([['Title 100', ['100', '2', '1']]])
  })

  it('a subtask: under its task where that stands in a folder, else the task is the folder', () => {
    const inEpic = foldersOf([jira(1, 5, 100), jira(2, 9, 100), jira(10, 8, 1), jira(11, 3, 1)])
    expect(inEpic.folders.map((f) => drawn(f.rows))).toEqual([['2', '1', '1 > 10', '1 > 11']])
    // My task, of which no epic is known, and somebody else's.
    const mineToo = foldersOf([jira(1, 5), jira(10, 8, 1)])
    expect(mineToo.folders.map((f) => [f.key, f.title, drawn(f.rows)])).toEqual([['SHOP-1', 'Title 1', ['1', '10']]])
    const others = foldersOf([jira(10, 8, 1)])
    expect(others.folders.map((f) => [f.key, f.title, drawn(f.rows)])).toEqual([['SHOP-1', 'Epic 1', ['10']]])
  })

  it('above the epic: only when the epic is my own, and never more than one step in', () => {
    const { folders } = foldersOf([jira(100, 1, 900), jira(1, 5, 100), jira(10, 8, 1), jira(2, 9, 100)])
    expect(folders.map((f) => [f.key, drawn(f.rows)])).toEqual([['SHOP-900', ['100', '100 > 2', '100 > 1', '1 > 10']]])
  })

  it('a ticket without an epic, from Slack or by hand is in no folder', () => {
    const slack = slackTicket([asks('Jane Doe', 'x')], {}, { id: 's', key: 'SHOP-100' })
    const { folders, rest } = foldersOf([jira(1, 1), slack, { ...jira(5, 2), id: 'm', source: 'manual', key: 'TD-4' }])
    expect(folders).toEqual([])
    expect(rest).toHaveLength(3)
    // Nor is one from Slack the epic, whatever key the app gave it.
    expect(foldersOf([jira(1, 9, 100), slack]).rest.map((t) => t.id)).toEqual(['s'])
    // But one that I made for the issue is, as it is for a sync.
    expect(drawn(foldersOf([jira(1, 9, 100), { ...jira(100, 1), source: 'manual' }]).folders[0]!.rows)).toEqual(['100', '1'])
  })

  it('without a title that is known the key is the name; of two titles that of an open ticket counts, then the later one', () => {
    expect(foldersOf([jira(1, 1, { key: 'SHOP-100' })]).folders[0]!.title).toBe('SHOP-100')
    const named = (title: string, n: number, at: number, over = {}): Ticket => jira(n, at, { key: 'SHOP-100', title }, over)
    expect(foldersOf([jira(1, 1, { key: 'SHOP-100' }), named('Old', 2, 9, done), named('Before', 3, 2), named('Now', 4, 3)]).folders[0]!.title).toBe('Now')
  })

  it('done ones stand by themselves; a folder with nothing else goes, and they are among the rest', () => {
    const { folders, rest } = foldersOf([jira(1, 1, 100), jira(2, 9, 100, done), jira(3, 5, 200, done), jira(10, 4, 2)])
    expect(folders.map((f) => [f.key, drawn(f.rows), f.done.map((t) => t.id)])).toEqual([['SHOP-100', ['10', '1'], ['SHOP-2']]])
    expect(rest.map((t) => t.id)).toEqual(['SHOP-3'])
  })

  it('a filter takes rows away and moves none into another folder', () => {
    const all = [jira(1, 5, 100), jira(10, 8, 1), jira(2, 9, 100)]
    const { folders } = foldersOf(all, {}, [all[1]!])
    expect(folders.map((f) => [f.key, f.title, drawn(f.rows)])).toEqual([['SHOP-100', 'Epic 100', ['10']]])
  })
})

describe('folders of my own', () => {
  /** `at`: made then, as `jira()` counts. */
  const own = (id: string, name: string, at = 0, ...channels: string[]): OwnFolder => ({ id, name, madeAt: at * MINUTE, conversations: channels.map((c) => ({ app: 'slack', id: c, name: '#x' })) })
  const slack = (id: string, over: Partial<Ticket> = {}): Ticket => slackTicket([asks('Jane Doe', id)], {}, { id, key: 'SHOP-100', ...over })
  const names = (list: Ticket[], own_: OwnFolder[], shown = list): string[] => foldersOf(list, {}, shown, own_).folders.map((f) => f.title)

  it('stand among the epics, the one with the newest ticket first, and say whose they are', () => {
    const all = [jira(1, 1, 100), jira(2, 9, undefined, { inFolder: 'own-1' }), jira(3, 5, 200), jira(4, 7, 200, { inFolder: 'own-1' })]
    const { folders, rest } = foldersOf(all, {}, all, [own('own-1', 'Bugs')])
    expect(folders.map((f) => [f.key, f.title, f.isOwn, drawn(f.rows)])).toEqual([['own-1', 'Bugs', true, ['2', '4']], ['SHOP-200', 'Epic 200', false, ['3']], ['SHOP-100', 'Epic 100', false, ['1']]])
    expect(rest).toEqual([])
  })

  it('one stays when it is empty, among the others by when it was made, or has only done tickets', () => {
    const all = [jira(1, 5, 100), jira(2, 9, undefined, { inFolder: 'own-1', done: true })]
    const folders = foldersOf(all, {}, all, [own('own-3', 'Old', 2), own('own-1', 'Finished'), own('own-2', 'New', 7)]).folders
    expect(folders.map((f) => [f.title, f.rows.length, f.done.length])).toEqual([['Finished', 0, 1], ['New', 0, 0], ['Epic 100', 1, 0], ['Old', 0, 0]])
    expect(folders.map((f) => [countWords(f, false, {}), countWords(f, true, {})])).toEqual([['1 done', '1 done'], ['Empty', 'Empty'], ['1 open', '1 open'], ['Empty', 'Empty']])
    expect(foldersOf([], {}, [], [own('own-2', 'New')]).folders).toHaveLength(1)
  })

  it('under a filter an empty one is there, to put something in, and one whose tickets are all hidden is not', () => {
    const all = [jira(1, 1, undefined, { inFolder: 'own-1' }), slack('s')]
    expect(names(all, [own('own-1', 'Bugs'), own('own-2', 'New', 1)], [all[1]!])).toEqual(['New'])
  })

  it('a ticket from Slack is never the epic, though the app may have given it such a key', () => {
    const all = [jira(1, SENT / MINUTE + 5, 100), slack('s', { inFolder: 'SHOP-100' })]
    const { folders } = foldersOf(all)
    expect(folders.map((f) => f.rows.map((r) => r.ticket.id))).toEqual([['SHOP-1', 's']])
  })

  it('a thread below a task that is in the same folder, and by itself in another', () => {
    const inBoth = [jira(1, 5, 100, { inFolder: 'own-1' }), jira(10, 8, 1, { inFolder: 'own-1' }), jira(11, 9, 1)]
    const { folders } = foldersOf(inBoth, {}, inBoth, [own('own-1', 'Bugs')])
    expect(folders.map((f) => [f.title, drawn(f.rows)])).toEqual([['Epic 100', ['11']], ['Bugs', ['1', '1 > 10']]])
  })

  it('a done ticket stands with the done ones of my folder, also when nothing else is in it, and of an epic it does not', () => {
    const all = recordOf([jira(1, 1, undefined, { inFolder: 'own-1', done: true }), jira(2, 1, 100, { done: true })])
    expect([folderOf(all, 'SHOP-1', [own('own-1', 'Bugs')]), folderOf(all, 'SHOP-2', [])]).toEqual(['own-1', undefined])
    // The same tickets, once the folder is gone.
    expect(folderOf(all, 'SHOP-1', [])).toBeUndefined()
  })
})

describe('tickets that name each other', () => {
  it.each<[string, Ticket[], unknown]>([
    ['itself', [jira(1, 1, 1)], { folders: [], rest: ['SHOP-1'] }],
    ['two each other', [jira(1, 1, 2), jira(2, 2, 1)], { folders: [['SHOP-1', ['1', '2']]], rest: [] }],
    ['three in a ring, and one that hangs on it', [jira(1, 1, 2), jira(2, 2, 3), jira(3, 3, 1), jira(4, 4, 3)], { folders: [['SHOP-1', ['1', '3', '3 > 4', '3 > 2']]], rest: [] }]
  ])('%s: each has one place', (_n, list, is) => {
    const { folders, rest } = foldersOf(list)
    expect({ folders: folders.map((f) => [f.key, drawn(f.rows)]), rest: rest.map((t) => t.id) }).toEqual(is)
  })
})

describe('what a closed folder still shows', () => {
  const waits = withThreads(jira(1, 1, 100), [asks('Ann Poe', 'x')])
  const status: Record<string, TicketStatus> = { 'SHOP-2': 'needs-you', 'SHOP-3': 'your-turn', 'SHOP-4': 'working', 'SHOP-5': 'needs-you' }
  const list = [waits, { ...waits, id: 'SHOP-6', key: 'SHOP-6', todo: { at: 5 } }, { ...waits, id: 'SHOP-7', key: 'SHOP-7', sessionId: 's' }, jira(2, 2, 1), jira(3, 3, 100), jira(4, 4, 100), jira(5, 5, 100, done), withThreads(jira(8, 6, 100), [asks('Ann Poe', 'x'), mine('done', SENT + MINUTE)])]

  it('each in which Claude asks or somebody waits, also in To do or with a session; not a finished, an answered or a done one', () => {
    const [folder] = foldersOf(list, { ...status, 'SHOP-7': 'working' }).folders
    expect(drawn(folder!.inSight).sort()).toEqual(['1', '1 > 2', '6', '7'])
    expect(countWords(folder!, false, { ...status, 'SHOP-7': 'working' })).toBe('3 more, 1 working, 1 your turn, 1 done')
    expect(countWords(folder!, true, { ...status, 'SHOP-7': 'working' })).toBe('7 open, 2 working, 1 your turn')
  })

  it('counts nothing as more when nothing is hidden', () => {
    const only = foldersOf([jira(2, 2, 100)], status).folders[0]!
    expect(countWords(only, false, status)).toBe('1 open')
    expect(countWords(foldersOf([jira(3, 2, 100)]).folders[0]!, false, {})).toBe('1 open')
  })
})

describe('any tree', () => {
  it.each(Array.from({ length: 200 }, (_, n) => n + 1))('has each ticket once, and all that need me in sight: seed %i', (seed) => {
    let x = seed * 7919
    const rnd = (n: number): number => ((x = (x * 48271) % 2147483647), x % n)
    const statuses: TicketStatus[] = ['not-started', 'working', 'your-turn', 'needs-you', 'ended', 'helpers-running']
    const count = 1 + rnd(30)
    // Parents are drawn among the tickets, themselves too, and among issues of others: rings, long chains and whole forests.
    const list = Array.from({ length: count }, (_, n): Ticket => {
      const parent = [undefined, { key: `SHOP-${1 + rnd(count)}`, title: 'x' }, { key: `SHOP-${1 + rnd(count + 4)}` }][rnd(3)]
      const choice = [undefined, undefined, 'own-1', 'own-2', 'own-9', `SHOP-${1 + rnd(count + 4)}`][rnd(6)]
      const t = jira(n + 1, rnd(20), parent, { done: rnd(5) === 0, ...(choice !== undefined && { inFolder: choice }), ...(rnd(6) === 0 && { todo: { at: 5 } }), ...(rnd(3) === 0 && { sessionId: 's' }), ...(rnd(9) === 0 && { source: 'manual' }) })
      return rnd(4) === 0 ? withThreads(t, [asks('Ann Poe', 'x'), ...(rnd(2) ? [mine('done', SENT + MINUTE)] : [])]) : rnd(9) === 0 ? slackTicket([asks('Jane Doe', 'x')], {}, { id: t.id, key: t.key, ...(choice !== undefined && { inFolder: choice }) }) : t
    })
    const own = ([['own-1', []], ['own-2', ['C0123ABCD']]] as const).slice(rnd(3)).map(([id, channels]): OwnFolder => ({ id, name: id, madeAt: rnd(20) * MINUTE, conversations: channels.map((c) => ({ app: 'slack', id: c, name: 'x' })) }))
    const status = Object.fromEntries(list.map((t) => [t.id, statuses[rnd(statuses.length)]!]))
    const shown = rnd(2) ? list : list.filter(() => rnd(3) > 0)
    const { folders, rest } = foldersOf(list, status, shown, own)
    const placed = [...folders.flatMap((f) => [...f.rows.map((r) => r.ticket.id), ...f.done.map((t) => t.id)]), ...rest.map((t) => t.id)]
    expect(placed.toSorted()).toEqual(shown.map((t) => t.id).toSorted())
    for (const f of folders) {
      if (!f.isOwn) expect(f.rows.length, 'an open one in each folder of an epic').toBeGreaterThan(0)
      // By the test's own reading of the rule.
      const needs = f.rows.map((r) => r.ticket).filter((t) => status[t.id] === 'needs-you' || t.source === 'slack' || (t.linked ?? []).some((l) => l.messages!.at(-1)!.mine !== true))
      expect(f.inSight.map((r) => r.ticket.id).toSorted()).toEqual(needs.map((t) => t.id).toSorted())
      for (const rows of [f.rows, f.inSight]) rows.forEach((r, i) => r.under !== undefined && expect(rows.slice(0, i).map((b) => b.ticket.key)).toContain(r.under))
    }
    // The same places, whichever order they come in.
    expect(inFolders(newestFirst(shown), recordOf(list.toReversed()), status, own).folders.map((f) => [f.key, drawn(f.rows)])).toEqual(folders.map((f) => [f.key, drawn(f.rows)]))
  })
})

describe('how many tickets belong to an epic, for the line that offers the folders', () => {
  const shared = (list: Ticket[], shown = list) => sharedEpics(foldersOf(list, {}, shown).folders)

  it('counts those in a folder of my own too, from the first one on, and speaks of folders then', () => {
    const own: OwnFolder[] = [{ id: 'own-1', name: 'Bugs', madeAt: 1, conversations: [] }, { id: 'own-2', name: 'New', madeAt: 1, conversations: [] }]
    const offered = (list: Ticket[]) => sharedEpics(foldersOf(list, {}, list, own).folders)
    expect(offered([jira(1, 1), jira(2, 2, 200)])).toBeNull()
    expect(offered([jira(1, 1, undefined, { inFolder: 'own-1' }), jira(2, 2, 200)])).toEqual({ tickets: 2, epics: 1, own: 1 })
    expect(offered([jira(1, 1, undefined, { inFolder: 'own-1', done: true })])).toBeNull()
  })

  it('counts the open ones and their epics, once two of them share one', () => {
    expect(shared([jira(1, 1, 100), jira(2, 2, 200), jira(3, 3)])).toBeNull()
    expect(shared([jira(1, 1, 100), jira(2, 2, 200), jira(3, 3), jira(4, 4, 100), jira(10, 5, 4)])).toEqual({ tickets: 4, epics: 2, own: 0 })
    expect(shared([])).toBeNull()
  })

  it('counts no done one, and not the epic itself when it is my own ticket', () => {
    expect(shared([jira(1, 1, 100), jira(2, 2, 100, done)])).toBeNull()
    expect(shared([jira(100, 1), jira(1, 2, 100)])).toBeNull()
    expect(shared([jira(100, 1), jira(200, 1), jira(1, 2, 100), jira(2, 2, 100), jira(3, 1, 200, done)])).toEqual({ tickets: 2, epics: 1, own: 0 })
  })

  it('counts those of the filter alone', () => {
    const list = [jira(1, 1, 100), jira(2, 2, 100), jira(3, 3, 200)]
    expect(shared(list, list.slice(1))).toBeNull()
  })
})
