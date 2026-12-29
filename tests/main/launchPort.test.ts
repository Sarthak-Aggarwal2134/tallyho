// What a session and the setup command get of a ticket's port.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPorts } from '../../src/main/sessions/ports'
import { sessionWorld, type World } from './sessionWorld'

let w: World
const listening = new Set<number>()
const ports = () => createPorts({ store: w.store, isListening: async (p) => listening.has(p), worksIn: async () => false })
beforeEach(async () => {
  listening.clear()
  w = await sessionWorld()
})
afterEach(() => w.end())

describe('the port of a launch', () => {
  it('is in the session, in the setup command and in the prompt, under the name of the setting', async () => {
    const said = join(w.root, 'said')
    await w.settings({ portVariable: 'WEB_PORT', setupCommand: `echo "$WEB_PORT" > '${said}'` })
    await w.ticket('a')
    const saved = await w.manager({ ports: ports() }).start('a', { mode: 'new-branch' })
    expect(saved.port).toBe(41000)
    expect((await readFile(said, 'utf8')).trim()).toBe('41000')
    expect(w.spawned[0]!.env['WEB_PORT']).toBe('41000')
    expect('TD_PORT' in w.spawned[0]!.env).toBe(false)
    expect(await w.prompt('a')).toMatch(/\$WEB_PORT.*41000/)
  })

  it('is TD_PORT without a setting, and another one for a ticket that starts at the same moment', async () => {
    await w.settings()
    for (const id of ['a', 'b', 'c']) await w.ticket(id)
    const manager = w.manager({ ports: ports() })
    const all = await Promise.all(['a', 'b', 'c'].map((id) => manager.start(id, { mode: 'new-branch' })))
    expect(new Set(all.map((t) => t.port)).size).toBe(3)
    expect(w.spawned.map((s) => s.env['TD_PORT']).sort()).toEqual(['41000', '41010', '41020'])
  })

  it('a ticket of an older version gets one at its next Resume, and keeps it', async () => {
    await w.settings()
    await w.ticket('a')
    const old = w.manager()
    const first = await old.start('a', { mode: 'new-branch' })
    expect([first.port, w.spawned[0]!.env['TD_PORT']]).toEqual([undefined, undefined])
    old.stop('a')
    const manager = w.manager({ ports: ports() })
    expect((await manager.resume('a')).port).toBe(41000)
    manager.stop('a')
    expect((await manager.resume('a')).port).toBe(41000)
    expect(w.spawned.map((s) => s.env['TD_PORT'])).toEqual([undefined, '41000', '41000'])
  })

  it('is the next free one when something else listens there, also when a new conversation takes the place of one that was not kept', async () => {
    await w.settings()
    await w.ticket('a')
    const manager = w.manager({ ports: ports() })
    await manager.start('a', { mode: 'new-branch' })
    manager.stop('a')
    listening.add(41000)
    const back = await manager.resume('a')
    expect(back).toMatchObject({ port: 41010, portWas: 41000 })
    expect(w.spawned[1]!.env['TD_PORT']).toBe('41010')
    w.spawned[1]!.print('No conversation found with session ID: x\r\n')
    w.spawned[1]!.exit(1)
    await vi.waitFor(() => expect(w.spawned).toHaveLength(3))
    expect(w.spawned[2]!.env['TD_PORT']).toBe('41010')
    // It is the same press: what it changed is still to be read.
    await vi.waitFor(async () => expect((await w.store.get('a'))!.sessionId).not.toBe(back.sessionId))
    expect(await w.store.get('a')).toMatchObject({ port: 41010, portWas: 41000 })
  })

  it('without one a start goes on', async () => {
    await w.settings()
    await w.ticket('a')
    const saved = await w.manager({ ports: { forLaunch: async () => undefined } }).start('a', { mode: 'no-copy' })
    expect(saved.sessionId).toBeDefined()
    expect('TD_PORT' in w.spawned[0]!.env).toBe(false)
  })
})
