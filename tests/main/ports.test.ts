// Each ticket has one port of its own: who gives it, when it changes, and what is looked at on this Mac.
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Ticket } from '@shared/ticket'
import { createPortLook, createPorts, isListening, worksIn, type PortsDeps } from '../../src/main/sessions/ports'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { isAlive } from './processes'

let root: string
let store: TicketStore
const ticket = (id: string, over: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: id.toUpperCase(), title: id, createdAt: 1, updatedAt: 7, done: false, ...over })
const portsOf = (over: Partial<PortsDeps> = {}) => createPorts({ store, isListening: async () => false, worksIn: async () => false, ...over })

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'td-ports-')))
  store = createTicketStore(join(root, 'data'))
})
afterEach(async () => rm(root, { recursive: true, force: true, maxRetries: 5 }))

describe('the number of a ticket', () => {
  it('is given once, saved at once, and is no news of the ticket', async () => {
    await store.upsert(ticket('a'))
    const ports = portsOf()
    expect(await ports.forLaunch('a', '/f')).toBe(41000)
    expect(await store.get('a')).toMatchObject({ port: 41000, updatedAt: 7 })
    expect(await ports.forLaunch('a', '/f')).toBe(41000)
    expect((await store.get('a'))!.portWas).toBeUndefined()
  })

  it('is never the same for two that start at the same moment', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f']
    for (const id of ids) await store.upsert(ticket(id))
    const ports = portsOf()
    const given = await Promise.all(ids.map((id) => ports.forLaunch(id, `/${id}`)))
    expect(new Set(given).size).toBe(ids.length)
    expect([...given].sort()).toEqual([41000, 41010, 41020, 41030, 41040, 41050])
  })

  it('is not one that a ticket has which is done, or went into another one', async () => {
    await store.upsert(ticket('done', { done: true, port: 41000 }))
    await store.upsert(ticket('merged', { mergedInto: 'done', port: 41010 }))
    await store.upsert(ticket('a'))
    expect(await portsOf().forLaunch('a', '/f')).toBe(41020)
  })

  it('leaves out a number on which something listens, for one that has none yet, without a word about it', async () => {
    await store.upsert(ticket('a'))
    expect(await portsOf({ isListening: async (p) => p < 41020 }).forLaunch('a', '/f')).toBe(41020)
    expect((await store.get('a'))!.portWas).toBeUndefined()
  })

  it('is the next free one when something of nobody listens on it, and the ticket says which it was until the launch after', async () => {
    await store.upsert(ticket('a', { port: 41000 }))
    await store.upsert(ticket('b', { port: 41010 }))
    const isTaken = vi.fn(async (p: number) => p === 41000)
    const ports = portsOf({ isListening: isTaken })
    expect(await ports.forLaunch('a', '/f')).toBe(41020)
    expect(await store.get('a')).toMatchObject({ port: 41020, portWas: 41000, updatedAt: 7 })
    // Free again: it is not taken back, as the ticket has another one for good now.
    isTaken.mockResolvedValue(false)
    expect(await ports.forLaunch('a', '/f')).toBe(41020)
    expect((await store.get('a'))!.portWas).toBeUndefined()
  })

  it('stays when what listens there works in the folder of the ticket: that is its own server', async () => {
    await store.upsert(ticket('a', { port: 41000 }))
    const worksIn = vi.fn(async () => true)
    expect(await portsOf({ isListening: async () => true, worksIn }).forLaunch('a', '/work/a')).toBe(41000)
    expect(worksIn).toHaveBeenCalledWith(41000, '/work/a')
  })

  it('changes when another ticket has the same one, as after a file that could not be read for a while', async () => {
    await store.upsert(ticket('a', { port: 41000 }))
    await store.upsert(ticket('b', { port: 41000 }))
    expect(await portsOf().forLaunch('a', '/f')).toBe(41010)
    // Nothing listened there, so nothing of the kind is said.
    expect(await store.get('a')).toMatchObject({ portWas: 41000, wasShared: true })
    expect(await portsOf().forLaunch('b', '/f')).toBe(41000)
    expect(await portsOf().forLaunch('a', '/f')).toBe(41010)
    expect(await store.get('a')).toEqual(ticket('a', { port: 41010 }))
  })

  it('never holds up a start: without a free number, or when nobody can look, there is none', async () => {
    await store.upsert(ticket('a'))
    expect(await portsOf({ isListening: async () => true }).forLaunch('a', '/f')).toBeUndefined()
    expect(await portsOf({ store: { ...store, listAll: async () => Promise.reject(new Error('no disk')) } }).forLaunch('a', '/f')).toBeUndefined()
    // The queue goes on after a failure.
    expect(await portsOf().forLaunch('a', '/f')).toBe(41000)
  })
})

describe('whether something listens', () => {
  const servers: Server[] = []
  const listen = async (host: string | undefined): Promise<number> => {
    const s = createServer()
    servers.push(s)
    await new Promise<void>((r, no) => s.once('error', no).listen({ port: 0, ...(host !== undefined && { host }) }, () => r()))
    return (s.address() as { port: number }).port
  }
  afterEach(async () => {
    for (const s of servers.splice(0)) await new Promise((r) => s.close(r))
  })

  // "localhost" is ::1 alone for a server of Node on a Mac, as those of Vite.
  it.each([['127.0.0.1'], ['::1'], ['localhost'], [undefined]])('sees a server on %s', async (host) => {
    expect(await isListening(await listen(host))).toBe(true)
  })
  it('says no where nothing is', async () => {
    const port = await listen('127.0.0.1')
    await new Promise((r) => servers.pop()!.close(r))
    expect(await isListening(port)).toBe(false)
  })
})

describe('whose server it is', () => {
  let child: ChildProcess | undefined
  afterEach(() => void child?.kill())
  it.runIf(process.platform === 'darwin')('is known by the folder in which it runs, and it goes on running', async () => {
    const its = join(root, 'wt', 'packages', 'web')
    await mkdir(its, { recursive: true })
    await mkdir(join(root, 'wt-other'))
    child = spawn(process.execPath, ['-e', "require('net').createServer().listen(0,'127.0.0.1',function(){console.log(this.address().port)})"], { cwd: its, stdio: ['ignore', 'pipe', 'ignore'] })
    const port = Number(await new Promise<string>((r) => child!.stdout!.once('data', (d: Buffer) => r(d.toString()))))
    expect(await worksIn(port, join(root, 'wt'))).toBe(true)
    expect(await worksIn(port, its)).toBe(true)
    expect(await worksIn(port, join(root, 'wt-other'))).toBe(false)
    expect(await worksIn(port, join(root, 'w'))).toBe(false)
    expect(isAlive(child.pid!)).toBe(true)
  })
  it('is not waited for: a program that hangs, and hears no word to end, holds up this start for a moment and no other one', async () => {
    const lsof = join(root, 'lsof')
    await writeFile(lsof, '#!/bin/sh\ntrap "" TERM\nsleep 20\n', { mode: 0o755 })
    await store.upsert(ticket('a', { port: 41000 }))
    await store.upsert(ticket('b'))
    const ports = portsOf({ isListening: async (p) => p === 41000, worksIn: (port, folder) => worksIn(port, folder, lsof) })
    const began = performance.now()
    expect(await Promise.all([ports.forLaunch('a', root), ports.forLaunch('b', root)])).toEqual([41010, 41020])
    expect(performance.now() - began).toBeLessThan(6000)
  })
  it('is nobody that is known where nothing listens, or nobody can be asked', async () => {
    expect(await worksIn(1, root)).toBe(false)
    expect(await worksIn(41000, root, '/nowhere/lsof')).toBe(false)
  })
})

describe('the look for the header', () => {
  it('is at most one every 10 seconds for each port, whoever asks', async () => {
    let at = 1_000_000
    const look = vi.fn(async () => true)
    const { isOpen } = createPortLook({ isListening: look, now: () => at })
    expect(await Promise.all([isOpen(41000), isOpen(41000), isOpen(41010)])).toEqual([true, true, true])
    expect(look).toHaveBeenCalledTimes(2)
    at += 9000
    await isOpen(41000)
    expect(look).toHaveBeenCalledTimes(2)
    at += 1000
    look.mockResolvedValue(false)
    expect(await isOpen(41000)).toBe(false)
    expect(look).toHaveBeenCalledTimes(3)
    // A clock that was set back holds nothing up.
    at -= 3_600_000
    await isOpen(41000)
    expect(look).toHaveBeenCalledTimes(4)
  })
})
