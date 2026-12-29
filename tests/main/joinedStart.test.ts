// A Start of a ticket that leads others, with a real repo and a stand-in for the terminal: its first message has the texts of all, and what Claude
// was told of is noted with each of them.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { knows, toldOf } from '@shared/joined'
import type { Ticket } from '@shared/ticket'
import type { PtyLike } from '../../src/main/sessions/sessionManager'
import { createJoinDesk } from '../../src/main/joined/joinDesk'
import { asks, slackTicket } from '../shared/slackTickets'
import { sessionWorld, type World } from './sessionWorld'

const ON = '\x1b[?2004h'
let world: World
let terminals: Array<{ writes: string[]; print(d: string): void; exit(code: number): void }>
const pty = (): PtyLike => {
  let onData: (d: string) => void = () => undefined
  let onExit: (e: { exitCode: number }) => void = () => undefined
  let isAlive = true
  const exit = (exitCode: number): void => {
    if (isAlive) onExit({ exitCode })
    isAlive = false
  }
  const writes: string[] = []
  terminals.push({ writes, print: (d) => onData(d), exit })
  return { pid: 90_000 + terminals.length, onData: (cb) => void (onData = cb), onExit: (cb) => void (onExit = cb), write: (d) => void writes.push(d), resize: () => undefined, kill: () => exit(129) }
}
const until = async (isSo: () => boolean | Promise<boolean>): Promise<void> => {
  for (let i = 0; i < 400; i++) {
    if (await isSo()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error('It did not come')
}
const get = async (id: string): Promise<Ticket> => (await world.store.get(id))!
const slack = (over: Partial<Ticket> = {}): Ticket => slackTicket([asks('Ann Poe', 'can you look?')], {}, { id: 'slack-8', key: 'SLACK-8', joinedTo: 'lead', ...over })

beforeEach(async () => {
  terminals = []
  world = await sessionWorld()
  await world.settings()
  await world.ticket('lead', { description: 'My own words' })
})
afterEach(() => world.end())

describe('a Start', () => {
  it('types the texts of all as a draft, and notes it with each; one that is separated later is not told of', async () => {
    await world.store.upsert(slack())
    await world.store.upsert(slack({ id: 'slack-9', key: 'SLACK-9', joinedTo: 'other' }))
    await world.store.upsert(slack({ id: 'slack-10', key: 'SLACK-10', joinedTo: 'slack-8' }))
    const manager = world.manager({ pty })
    const changed: string[] = []
    manager.onTicketChanged((t) => changed.push(t.id))
    const lead = await manager.start('lead', { mode: 'new-branch' })
    terminals[0]!.print(`> ${ON}`)
    await until(() => terminals[0]!.writes.length > 0)
    const [typed] = terminals[0]!.writes
    expect(typed).toContain('My own words')
    expect(typed).toContain('SLACK-8 belongs to this ticket too.')
    expect(typed).toContain('> can you look?')
    expect([typed!.includes('SLACK-9'), typed!.includes('\r')]).toEqual([false, false])
    const joined = await get('slack-8')
    expect(toldOf(joined)?.sessionId).toBe(lead.sessionId)
    expect(toldOf(await get('slack-10'))?.sessionId).toBe(lead.sessionId)
    expect(changed.toSorted()).toEqual(['slack-10', 'slack-8'])
    expect(knows(await get('lead'), joined, await world.store.readEvents('lead'), true)).toBe(true)
    expect([joined.joinedTo, joined.sessionId, (await get('slack-9')).toldIn]).toEqual(['lead', undefined, undefined])
  })

  it('says of a paused one whose page could not be read that it is so, and does not note it as told', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const sessionId = '22222222-2222-4222-8222-222222222222'
    await world.store.upsert(slack({ sessionId }))
    await world.store.upsert(slack({ id: 'slack-10', key: 'SLACK-10', sessionId }))
    await world.manager({ pty, handover: async (t) => (t.id === 'slack-8' ? Promise.reject(new Error('no')) : { text: '> (what SLACK-10 knew)' }) }).start('lead', { mode: 'new-branch' })
    terminals[0]!.print(`> ${ON}`)
    await until(() => terminals[0]!.writes.length > 0)
    const [typed] = terminals[0]!.writes
    expect(typed).toContain('What SLACK-8 asked for. Its session has worked on this already, but its page could not be read.')
    expect(typed).toContain('> (what SLACK-10 knew)')
    await until(async () => toldOf(await get('slack-10')) !== undefined)
    expect((await get('slack-8')).toldIn).toBeUndefined()
    vi.restoreAllMocks()
  })

  it('of a ticket by itself is as it was', async () => {
    await world.store.upsert(slack({ joinedTo: undefined }))
    await world.manager({ pty }).start('lead', { mode: 'new-branch' })
    terminals[0]!.print(`> ${ON}`)
    await until(() => terminals[0]!.writes.length > 0)
    expect(terminals[0]!.writes[0]).toBe('\x1b[200~Ticket LEAD: Work on lead\n\nMy own words\x1b[201~')
    expect((await get('slack-8')).toldIn).toBeUndefined()
  })
})

describe('a Resume', () => {
  it('types nothing of one that was joined meanwhile, and the page says that Claude does not know', async () => {
    const manager = world.manager({ pty })
    await manager.start('lead', { mode: 'new-branch' })
    const { sessionId } = await get('lead')
    await world.store.appendEvent('lead', { kind: 'prompt', at: Date.now(), sessionId: sessionId!, text: 'x', fromHelper: false })
    terminals[0]!.exit(0)
    await world.store.upsert(slack())
    await manager.resume('lead')
    terminals[1]!.print(`> ${ON}`)
    await new Promise((r) => setTimeout(r, 200))
    expect(terminals[1]!.writes).toEqual([])
    expect(knows(await get('lead'), await get('slack-8'), await world.store.readEvents('lead'), true)).toBe(false)
  })

  it('that begins anew, as Claude Code kept no conversation, gives the texts of all in the new one', async () => {
    await world.store.upsert(slack())
    const manager = world.manager({ pty })
    const first = await manager.start('lead', { mode: 'new-branch' })
    terminals[0]!.exit(0)
    await manager.resume('lead')
    terminals[1]!.print('No conversation found with session ID: x')
    terminals[1]!.exit(1)
    await until(() => terminals.length === 3)
    terminals[2]!.print(`> ${ON}`)
    await until(() => terminals[2]!.writes.length > 0)
    expect(terminals[2]!.writes[0]).toContain('SLACK-8 belongs to this ticket too.')
    await until(async () => toldOf(await get('slack-8'))?.sessionId === (await get('lead')).sessionId)
    expect((await get('lead')).sessionId).not.toBe(first.sessionId)
  })
})

describe('"Tell Claude"', () => {
  it('types a draft into the running session once, never with Enter, and not behind words of the user', async () => {
    const manager = world.manager({ pty })
    await manager.start('lead', { mode: 'new-branch' })
    terminals[0]!.print(`> ${ON}`)
    await until(() => terminals[0]!.writes.length > 0)
    const desk = createJoinDesk({ store: world.store, isRunning: manager.isRunning, onTicketChanged: () => undefined, now: Date.now, sessions: { ...manager, end: manager.stop }, work: { look: async () => [], handover: async () => undefined, page: async () => undefined } })
    await world.store.upsert(slack({ joinedTo: undefined }))
    // The first message stands there and was not sent.
    expect(await desk.join('lead', 'slack-8', 'lead')).toMatchObject({ lead: 'lead', told: { ok: false } })
    const { sessionId } = await get('lead')
    const sent = { kind: 'prompt', at: Date.now(), sessionId: sessionId!, text: 'x', fromHelper: false } as const
    manager.write('lead', '\r')
    await manager.followSession('lead', sent)
    expect(await desk.tell('lead')).toEqual({ ok: true })
    const pasted = terminals[0]!.writes.at(-1)!
    expect(pasted).toMatch(/^\x1b\[200~SLACK-8 belongs to this ticket too\./)
    expect(pasted.includes('\r')).toBe(false)
    const count = terminals[0]!.writes.length
    expect(await desk.tell('lead')).toEqual({ ok: true })
    expect(terminals[0]!.writes).toHaveLength(count)
  })
})
