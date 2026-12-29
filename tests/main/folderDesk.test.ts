// The folders that the user has made, in folders.json, and the window's calls about them: nothing of a file is lost that this version cannot
// read, and no ticket is ever lost or changed with a folder.
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { whereTicketsStand, type Chat, type FolderMoved, type OwnFolder } from '@shared/folders'
import { IPC, isFileNotice, type Face, type Refusal } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'
import { openFolderDesk, type FolderDesk } from '../../src/main/folders/folderDesk'
import { registerFolders } from '../../src/main/folders/foldersIpc'
import { takeNewIssue } from '../../src/main/jira/applySync'
import { mergeOne } from '../../src/main/store/mergeDuplicates'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { hiddenAs } from '../../src/main/watcher/joining'
import { whyRefused } from '../../src/main/windows/gate'
import { asks, directTicket, MINUTE, SENT, slackLink, slackTicket, withThreads } from '../shared/slackTickets'
import { asks as teamsAsks, teamsTicket } from '../shared/teams'

const PAYMENTS: Chat = { app: 'slack', id: 'C0123ABCD', name: '#payments' }

let root: string
let store: TicketStore
let desk: FolderDesk
let errors: unknown[]
let told: OwnFolder[][]
let changed: Ticket[]
let made: number
/** Every file of a ticket can be read. */
let isAllRead: boolean
const file = (): string => join(root, 'folders.json')
const onDisk = async (): Promise<{ folders: Array<Record<string, unknown>> } & Record<string, unknown>> => JSON.parse(await readFile(file(), 'utf8'))
const open = async (): Promise<FolderDesk> => openFolderDesk({ file: file(), now: () => 1000 + made, newId: () => `own-${++made}`, tickets: async () => (isAllRead ? store.list() : undefined), onChanged: (all) => told.push(all), onError: (err) => errors.push(err) })

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-folders-'))
  store = createTicketStore(root)
  ;[errors, told, changed, made, isAllRead] = [[], [], [], 0, true]
  desk = await open()
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

const names = (): string[] => desk.list().map((f) => f.name)
const make = async (name: string, chat?: Chat): Promise<string> => ((await desk.make(name, chat)) as OwnFolder).id

describe('the file', () => {
  it('is not there before the first folder, holds each with its id, its name and its time, and is for this user alone', async () => {
    expect(desk.list()).toEqual([])
    await expect(stat(file())).rejects.toThrow('ENOENT')
    await desk.make('  Pay\u200Bments\n EU ', PAYMENTS)
    expect(await onDisk()).toEqual({ folders: [{ id: 'own-1', name: 'Payments EU', madeAt: 1001, conversations: [PAYMENTS] }] })
    expect((await stat(file())).mode & 0o077).toBe(0)
    expect(told).toEqual([desk.list()])
    expect((await open()).list()).toEqual(desk.list())
    expect(errors).toEqual([])
  })

  it.each([['no JSON', '{"folders": ['], ['another form', '{"folders": {"a": 1}}'], ['a list', '[]'], ['nothing', '']])('one that is %s is never replaced, and every change says why it does not go', async (_name, text) => {
    await writeFile(file(), text)
    desk = await open()
    expect(desk.list()).toEqual([])
    expect(isFileNotice((errors[0] as Error).message)).toBe(true)
    for (const change of [() => desk.make('A'), () => desk.rename('own-1', 'A'), () => desk.remove('own-1'), () => desk.putBack('own-1'), () => desk.giveChat(PAYMENTS, null)]) await expect(change()).rejects.toThrow('folders.json')
    expect(await readFile(file(), 'utf8')).toBe(text)
    // Nobody knows which folders there are, so none counts as gone.
    expect(await desk.isThere('own-1')).toBe(true)
    // Put right meanwhile, it works again.
    await writeFile(file(), '{"folders": []}')
    await desk.make('A')
    expect(names()).toEqual(['A'])
  })

  it('keeps what another version has written, in the file, in a folder and in a conversation, and folders that it does not know', async () => {
    const odd = [{ id: 'own-x', name: 'Later', madeAt: 5, conversations: { rule: 'words' } }, 'text', { id: 'UP-1', name: 'x', madeAt: 1, conversations: [] }, { id: 'own-y', name: ' ', madeAt: 1, conversations: [] }]
    const other = { app: 'mail', id: 'm1' }
    await writeFile(file(), JSON.stringify({ version: 3, folders: [odd[0], { id: 'own-a', name: 'A', madeAt: 5, colour: 'red', conversations: [{ ...PAYMENTS, since: 7 }, other] }, ...odd.slice(1)] }))
    desk = await open()
    expect(errors).toEqual([])
    expect(desk.list()).toEqual([{ id: 'own-a', name: 'A', madeAt: 5, conversations: [PAYMENTS] }])
    await desk.rename('own-a', 'B')
    const b = await make('New')
    await desk.giveChat(PAYMENTS, b)
    await desk.remove(b)
    await desk.putBack(b)
    const { version, folders } = await onDisk()
    expect(version).toBe(3)
    expect(folders.filter((f) => f['id'] !== b)).toEqual([odd[0], { id: 'own-a', name: 'B', madeAt: 5, colour: 'red', conversations: [other] }, ...odd.slice(1)])
    // One that is there and not understood is not gone.
    expect([await desk.isThere('own-x'), await desk.isThere('own-z')]).toEqual([true, false])
  })
})

describe('a folder', () => {
  it('has a name of its own: the same twice, none and a long one are refused, in plain words', async () => {
    const a = await make('Payments')
    await desk.make('Bugs')
    expect(await desk.make('payments ')).toEqual({ refused: 'You have a folder "Payments" already.' })
    expect(await desk.make(' \u200B')).toEqual({ refused: 'Give it a name.' })
    expect(await desk.rename(a, 'BUGS')).toEqual({ refused: 'You have a folder "Bugs" already.' })
    expect(await desk.rename(a, 'x'.repeat(61))).toEqual({ refused: 'A name has at most 60 characters.' })
    expect(await desk.rename(a, 'PAYMENTS')).toBeUndefined()
    expect(await desk.rename('own-9', 'x')).toEqual({ refused: 'That folder is not there any more.' })
    expect(names()).toEqual(['PAYMENTS', 'Bugs'])
  })

  it('that is made twice at once is made once', async () => {
    const both = await Promise.all([desk.make('A'), desk.make('a')])
    expect(both.map((x) => 'refused' in x)).toEqual([false, true])
    expect(names()).toEqual(['A'])
  })

  it('that is deleted comes back where it was, with its conversations, under its id', async () => {
    await make('A')
    const b = await make('B', PAYMENTS)
    await make('C')
    const before = await onDisk()
    await desk.remove(b)
    expect(names()).toEqual(['A', 'C'])
    expect(await desk.isThere(b)).toBe(false)
    expect(await desk.putBack(b)).toBeUndefined()
    expect(await onDisk()).toEqual(before)
    // Once more says nothing.
    expect(await desk.putBack(b)).toBeUndefined()
    expect(names()).toEqual(['A', 'B', 'C'])
  })

  it('comes back without a conversation that has another folder by now, and not beside one of its name', async () => {
    const a = await make('A', PAYMENTS)
    const b = await make('B')
    await desk.remove(a)
    await desk.giveChat(PAYMENTS, b)
    const again = await make('a')
    expect(await desk.putBack(a)).toEqual({ refused: 'You have a folder "a" already.' })
    await desk.rename(again, 'Other')
    await desk.putBack(a)
    expect(desk.list().map((f) => [f.name, f.conversations.length])).toEqual([['A', 0], ['B', 1], ['Other', 0]])
  })

  it('a conversation belongs to one, and can be taken out', async () => {
    const [a, b] = [await make('A', PAYMENTS), await make('B')]
    await desk.giveChat({ ...PAYMENTS, name: '#payments-eu' }, b)
    expect(desk.list().map((f) => f.conversations.map((c) => c.name))).toEqual([[], ['#payments-eu']])
    expect(await desk.giveChat(PAYMENTS, 'own-9')).toEqual({ refused: 'That folder is not there any more.' })
    await desk.giveChat(PAYMENTS, null)
    expect(desk.list().map((f) => f.conversations)).toEqual([[], []])
    const writes = told.length
    await desk.giveChat(PAYMENTS, null)
    expect([told.length, a]).toEqual([writes, 'own-1'])
  })
})

describe('the folder that counts when two tickets become one', () => {
  const issue = (over: Partial<Ticket> = {}): Ticket => ({ id: 'ABC-1', source: 'jira', key: 'ABC-1', title: 'Refunds', sourceStatus: 'To Do', url: 'https://x.atlassian.net/browse/ABC-1', createdAt: 1, updatedAt: 1, done: false, ...over })
  const naming = (inFolder: string): Ticket => slackTicket([asks('Jane Doe', 'see ABC-1')], {}, { id: 's1', key: 'SLACK-1', inFolder })
  const merge = async (into: Ticket, from: Ticket): Promise<unknown> => {
    await store.upsert(into)
    await store.upsert(from)
    return (await mergeOne(store, { from: 's1', into: 'ABC-1' }, SENT + 1, { isFolderThere: desk.isThere }))?.inFolder
  }

  it('an epic is there while a ticket of mine is it or names it, also a done one, and not once nobody does', async () => {
    await store.upsert(issue({ id: 'ABC-5', key: 'ABC-5', parent: { key: 'ABC-90' }, done: true }))
    await store.upsert(slackTicket([asks('Jane Doe', 'x')], {}, { id: 's9', key: 'ABC-7' }))
    const isThere = async (): Promise<boolean[]> => Promise.all(['ABC-5', 'ABC-90', 'ABC-80', 'ABC-7'].map((key) => desk.isThere(key)))
    // The app itself has given one from Slack its key.
    expect(await isThere()).toEqual([true, true, false, false])
    // One that cannot be read may name any.
    isAllRead = false
    expect(await isThere()).toEqual([true, true, true, true])
  })

  it('is one that is there, and not an epic that is no folder any more', async () => {
    const mine = await make('Mine')
    expect(await merge(issue({ parent: { key: 'ABC-90' }, inFolder: 'ABC-80' }), naming(mine))).toBe(mine)
    // Named by another ticket the epic is a folder, and mine: the choice of the one that stays counts.
    await store.upsert(issue({ id: 'ABC-2', key: 'ABC-2', parent: { key: 'ABC-80' } }))
    expect(await merge(issue({ parent: { key: 'ABC-90' }, inFolder: 'ABC-80' }), naming(mine))).toBe('ABC-80')
  })

  it('and of two that are gone that of the one that stays, which can come back', async () => {
    expect(await merge(issue({ inFolder: 'ABC-80' }), naming('own-9'))).toBe('ABC-80')
  })

  it('also when the app has asked Jira for the issue, and a list was quicker', async () => {
    const mine = await make('Mine')
    await store.upsert(issue({ inFolder: 'ABC-80' }))
    await store.upsert({ id: 'TD-1', source: 'manual', key: 'TD-1', title: 'Refunds', inFolder: mine, jiraNew: { site: 'x.atlassian.net', key: 'ABC', title: 'Refunds', at: 5, isOpen: true }, createdAt: 1, updatedAt: 1, done: false })
    await takeNewIssue(store, 'TD-1', { key: 'ABC-1' }, { now: () => SENT, isFolderThere: desk.isThere })
    expect((await store.list()).map((t) => [t.id, t.inFolder])).toEqual([['ABC-1', mine]])
  })

  it('no ticket is read for it when only one of the two was put somewhere', async () => {
    const isFolderThere = vi.fn(desk.isThere)
    await store.upsert(issue())
    await store.upsert(naming('own-9'))
    expect(await mergeOne(store, { from: 's1', into: 'ABC-1' }, SENT + 1, { isFolderThere })).toMatchObject({ inFolder: 'own-9' })
    expect(isFolderThere).not.toHaveBeenCalled()
  })
})

describe('the calls of the window', () => {
  const calls = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const call = async <T,>(channel: string, ...args: unknown[]): Promise<T> => (await calls.get(channel)!({}, ...args)) as T
  const move = (id: string, to: unknown, all = false): Promise<FolderMoved & Refusal> => call(IPC.foldersPut, id, to, all)
  const listen = (): void => registerFolders({ ipcMain: { handle: (c, fn) => void calls.set(c, fn), on: () => undefined }, desk, store, onTicketChanged: (t) => changed.push(t) })
  /** The app is opened again. */
  const start = async (): Promise<void> => {
    desk = await open()
    listen()
  }
  beforeEach(listen)

  const slack = slackTicket([asks('Jane Doe', 'x')], {}, { updatedAt: 7 })
  const jira: Ticket = { id: 'SHOP-1', source: 'jira', key: 'SHOP-1', title: 'x', createdAt: 1, updatedAt: 1, done: false }

  it('a ticket goes into a new folder, into one that is there, into an epic, and out again; its time stays', async () => {
    await store.upsert(slack)
    const first = await move('slack-1', { name: ' Payments ' })
    expect(first).toMatchObject({ folder: 'own-1', folders: [{ name: 'Payments', conversations: [] }], ticket: { id: 'slack-1', inFolder: 'own-1', updatedAt: 7 } })
    const b = await make('B')
    expect((await move('slack-1', { folder: b })).ticket.inFolder).toBe(b)
    expect((await move('slack-1', { folder: 'SHOP-100' })).ticket.inFolder).toBe('SHOP-100')
    const out = await move('slack-1', null)
    expect([out.folder, 'inFolder' in out.ticket]).toEqual([null, false])
    expect(await store.get('slack-1')).toEqual(slack)
    expect(changed).toHaveLength(4)
  })

  it('a whole conversation belongs to a folder: the ticket follows it, and has no choice of its own any more', async () => {
    await store.upsert({ ...slack, inFolder: 'own-old' })
    const { ticket, folders, folder } = await move('slack-1', { name: 'Payments' }, true)
    expect(folders).toEqual([{ id: 'own-1', name: 'Payments', madeAt: 1001, conversations: [PAYMENTS] }])
    expect([folder, 'inFolder' in ticket]).toEqual(['own-1', false])
    const b = await make('B')
    expect((await move('slack-1', { folder: b }, true)).folders.map((f) => f.conversations.length)).toEqual([0, 1])
    expect((await move('slack-1', null, true)).folders.map((f) => f.conversations.length)).toEqual([0, 0])
  })

  it('a whole conversation that is taken out leaves each choice that I made by hand, also that of the ticket it was asked on', async () => {
    const [bugs] = [await make('Bugs'), await make('Payments', PAYMENTS)]
    await store.upsert({ ...slack, inFolder: bugs })
    const before = await readFile(join(root, 'tickets/slack-1/ticket.json'), 'utf8')
    const { ticket, folder, folders } = await move('slack-1', null, true)
    expect([ticket.inFolder, folder, folders.map((f) => f.conversations.length)]).toEqual([bugs, null, [0, 0]])
    expect(await readFile(join(root, 'tickets/slack-1/ticket.json'), 'utf8')).toBe(before)
    expect(changed).toEqual([])
    // Alone it is the choice that goes.
    expect((await move('slack-1', null)).ticket).not.toHaveProperty('inFolder')
  })

  it('what another version has noted in its own form stays when the conversation goes, or the ticket is taken out: it is no choice', async () => {
    const path = join(root, 'tickets/slack-1/ticket.json')
    const noted = async (): Promise<unknown> => JSON.parse(await readFile(path, 'utf8')).inFolder
    await store.upsert({ ...slack, inFolder: ['own-1', 'own-2'] })
    for (const [to, all] of [[{ name: 'A' }, true], [null, true], [null, false]] as const) {
      await move('slack-1', to, all)
      expect(await noted()).toEqual(['own-1', 'own-2'])
    }
    // A choice of the user's for this very ticket takes its place.
    await move('slack-1', { folder: 'own-1' })
    expect(await noted()).toBe('own-1')
  })

  it.each([['into a folder', (a: string) => ({ folder: a })], ['into a new one', () => ({ name: 'B' })], ['out of its folder', () => null]])('the answer about a whole conversation that goes %s has the ticket as it is then, also when something else has changed it meanwhile', async (_name, to) => {
    await store.upsert(slack)
    const a = await make('A')
    await desk.giveChat(PAYMENTS, await make('Before'))
    // While folders.json is written the ticket is marked done elsewhere, or its session ends. That is told by itself, maybe before the answer.
    const elsewhere = (): void => void store.update('slack-1', (t) => ({ ...t, done: true, updatedAt: 99 }))
    const { giveChat, make: makeOne } = desk
    desk.giveChat = async (...args) => giveChat(...args).finally(elsewhere)
    desk.make = async (...args) => makeOne(...args).finally(elsewhere)
    const { ticket } = await move('slack-1', to(a), true)
    expect(ticket).toEqual(await store.get('slack-1'))
    expect(ticket).toMatchObject({ done: true, updatedAt: 99 })
    // Nothing was written to it, so there is nothing to tell.
    expect(changed).toEqual([])
  })

  it('a direct message is a conversation too, with the name of the other one', async () => {
    await store.upsert(directTicket([asks('Ivo Brandt', 'hi')], { channel: 'DM' }, { id: 'd' }))
    expect((await move('d', { name: 'Ivo' }, true)).folders[0]!.conversations).toEqual([{ app: 'slack', id: 'D0123ABCD', name: 'Ivo Brandt' }])
  })

  it.each(['channel', 'group', 'chat'] as const)('a conversation of Teams (%s) is kept over a restart, and what comes later follows it', async (kind) => {
    const first = teamsTicket(kind, [teamsAsks(1, 'x')])
    await store.upsert(first)
    await move(first.id, { name: 'T' }, true)
    await store.upsert({ ...teamsTicket(kind, [teamsAsks(9, 'y')]), id: 'later', key: 'TEAMS-9' })
    const { places } = whereTicketsStand(await store.list(), (await open()).list())
    expect([first.id, 'later'].map((id) => places.get(id)?.folder)).toEqual(['own-1', 'own-1'])
  })

  it('a ticket whose conversation is known only by its link', async () => {
    const ref = { ...slack.slack! }
    delete ref.channelId
    await store.upsert({ ...slack, slack: ref })
    await store.upsert({ ...slack, id: 's2', key: 'SLACK-2' })
    await move('slack-1', { name: 'L' }, true)
    expect([...whereTicketsStand(await store.list(), desk.list()).places.values()].map((p) => p.folder)).toEqual(['own-1', 'own-1'])
  })

  it('through random days each ticket stands where a simple model says, also after deletions, their Undo and restarts', async () => {
    let seed = 11
    const r = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(r() * list.length)]!
    interface Model {
      id: string
      name: string
      chats: string[]
    }
    for (let day = 0; day < 25; day++) {
      const at = new Map<string, string>()
      for (let i = 0; i < 6; i++) {
        const [id, channelId] = [`d${day}-${i}`, `${pick(['C0AAAA', 'C0BBBB', 'D0CCCC'])}${String(day).padStart(3, '0')}`]
        at.set(id, channelId)
        await store.upsert(slackTicket([asks('Jane Doe', `ask ${i}`, SENT + i * MINUTE)], { channelId, permalink: slackLink(SENT + i * MINUTE, channelId) }, { id, key: id.toUpperCase() }))
      }
      const wish = new Map<string, string | undefined>()
      let folders: Model[] = []
      let gone: Model[] = []
      for (const f of desk.list()) await call(IPC.foldersRemove, f.id)
      const log: string[] = [`day ${day}`]
      for (let step = 0; step < 25; step++) {
        const [id, what, all] = [pick([...at.keys()]), r(), r() < 0.4]
        const chat = at.get(id)!
        const target = folders.length > 0 && r() < 0.6 ? pick(folders) : undefined
        if (what < 0.5) {
          const name = `F${Math.floor(r() * 5)}`
          const answer = await move(id, target ? { folder: target.id } : { name }, all)
          log.push(`${id} to ${target?.id ?? name}${all ? ', all' : ''}`)
          if (!target && folders.some((f) => f.name === name)) expect(answer).toHaveProperty('refused')
          else {
            const its = target ?? { id: answer.folder!, name, chats: [] }
            if (!target) folders.push(its)
            if (all) {
              for (const f of folders) f.chats = f.chats.filter((x) => x !== chat)
              its.chats.push(chat)
            }
            wish.set(id, all ? undefined : its.id)
          }
        } else if (what < 0.64) {
          await move(id, null, all)
          log.push(`${id} out${all ? ', all' : ''}`)
          // All of a conversation leaves what was put somewhere by hand.
          if (all) for (const f of folders) f.chats = f.chats.filter((x) => x !== chat)
          else wish.set(id, undefined)
        } else if (what < 0.76 && target) {
          await call(IPC.foldersRemove, target.id)
          log.push(`${target.id} deleted`)
          folders = folders.filter((f) => f !== target)
          gone.push(target)
        } else if (what < 0.88 && gone.length > 0) {
          const back = pick(gone)
          const answer = await call<object>(IPC.foldersPutBack, back.id)
          log.push(`${back.id} back`)
          if (folders.some((f) => f.name === back.name)) expect(answer).toHaveProperty('refused')
          else {
            back.chats = back.chats.filter((x) => !folders.some((f) => f.chats.includes(x)))
            folders.push(back)
            gone = gone.filter((f) => f !== back)
          }
        } else if (what < 0.94) {
          await start()
          log.push('restart')
          gone = []
        }
        const { places } = whereTicketsStand(await store.list(), desk.list())
        for (const [t, its] of at) {
          const should = folders.find((f) => f.id === wish.get(t)) ?? folders.find((f) => f.chats.includes(its))
          expect(places.get(t)?.folder, `${log.join('; ')}: ${t}`).toBe(should?.id)
        }
        expect(names().toSorted()).toEqual(folders.map((f) => f.name).toSorted())
      }
      for (const id of at.keys()) await rm(join(root, 'tickets', id), { recursive: true })
    }
  })

  it('refuses in plain words, and changes nothing', async () => {
    await store.upsert(slack)
    await store.upsert(withThreads(jira, [asks('Ann Poe', 'x')]))
    await make('Payments', PAYMENTS)
    const before = await onDisk()
    expect(await move('slack-1', { name: 'payments' })).toEqual({ refused: 'You have a folder "Payments" already.' })
    expect(await move('slack-1', { folder: 'own-9' })).toEqual({ refused: 'That folder is not there any more.' })
    // The conversation of an attached thread is not that of the ticket.
    expect(await move('SHOP-1', { folder: 'own-1' }, true)).toHaveProperty('refused')
    expect(await move('slack-1', { folder: 'SHOP-100' }, true)).toHaveProperty('refused')
    expect(await onDisk()).toEqual(before)
    expect(changed).toEqual([])
  })

  it('refuses a ticket that is not there, that went into another one, or is the watcher, and what is not in the right form', async () => {
    const a = slackTicket([asks('Jane Doe', 'x')], {}, { id: 'a' })
    await store.upsert(a)
    await store.upsert(hiddenAs({ ...a, id: 'b', key: 'SLACK-2' }, 'a', 5))
    await expect(move('b', { name: 'A' })).rejects.toThrow('SLACK-2 is part of SLACK-1 now.')
    await expect(move('nobody', { name: 'A' })).rejects.toThrow('Unknown ticket')
    await expect(move('watcher', { name: 'A' })).rejects.toThrow('managed by the app')
    for (const args of [['../a', null, false], ['a', {}, false], ['a', { name: 'A', folder: 'B' }, false], ['a', { folder: '' }, false], ['a', null], ['a', { name: 'x'.repeat(2000) }, false]]) await expect(call(IPC.foldersPut, ...args)).rejects.toThrow()
    await expect(call(IPC.foldersRename, 'own-1', 7)).rejects.toThrow()
    expect(desk.list()).toEqual([])
  })

  it('a folder that is deleted takes no ticket along, and each finds its place again when it is back', async () => {
    await store.upsert(slack)
    await move('slack-1', { name: 'A' })
    const before = await readFile(join(root, 'tickets/slack-1/ticket.json'), 'utf8')
    expect(await call(IPC.foldersRemove, 'own-1')).toEqual([])
    expect(await readFile(join(root, 'tickets/slack-1/ticket.json'), 'utf8')).toBe(before)
    expect(await call(IPC.foldersPutBack, 'own-1')).toMatchObject([{ id: 'own-1', name: 'A' }])
    expect(await call(IPC.foldersList)).toEqual(desk.list())
    expect(await call(IPC.foldersRename, 'own-1', 'B')).toMatchObject([{ name: 'B' }])
  })

  it('are for the window of the app alone', () => {
    const windows = { whose: () => ({ is: 'small' as const, ticketId: 'slack-1', face: 'ticket' as Face }), holderOf: () => undefined, isResting: () => false, cameByItself: () => false, leavingFrom: () => undefined }
    for (const channel of [IPC.foldersList, IPC.foldersPut, IPC.foldersRename, IPC.foldersRemove, IPC.foldersPutBack]) expect(whyRefused(windows as unknown as Parameters<typeof whyRefused>[0], channel, 1, 'slack-1'), channel).toBe('This is done in the main window.')
  })
})
