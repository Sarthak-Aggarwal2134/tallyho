import { describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TdEvent } from '@shared/events'
import type { TicketStatus } from '@shared/status'
import { WATCHER_TICKET_ID } from '@shared/ticket'
import { createAlertFeed } from '../../src/main/alerts/alertService'
import { createKeepAwake } from '../../src/main/power/keepAwake'
import { createTicketStore } from '../../src/main/store/ticketStore'

const MINUTE = 60_000

/** A Mac that knows which blockers hold it, and a clock that is moved by hand. Its first blocker has the id 0. */
function setup(o: { on?: boolean; graceMs?: number; refuses?: () => boolean } = {}) {
  const held = new Set<number>()
  const shown: boolean[] = []
  const timers = new Set<{ fn: () => void; at: number }>()
  const onError = vi.fn<(err: unknown) => void>()
  let ids = 0
  let now = 0
  const awake = createKeepAwake({
    start: () => {
      if (o.refuses?.()) throw new Error('no blocker')
      expect(held.size, 'a second blocker beside the first').toBe(0)
      held.add(ids)
      return ids++
    },
    stop: (id) => {
      expect(held.delete(id), `blocker ${id} is stopped while it holds`).toBe(true)
    },
    setTimer: (fn, ms) => {
      const timer = { fn, at: now + ms }
      timers.add(timer)
      return () => void timers.delete(timer)
    },
    onChange: (active) => void shown.push(active),
    onError,
    ...(o.graceMs !== undefined && { graceMs: o.graceMs })
  })
  if (o.on !== false) awake.setEnabled(true)
  return {
    awake,
    onError,
    /** What the window was told, in order. */
    shown,
    held: (): boolean => {
      expect(awake.active()).toBe(held.size === 1)
      return held.size === 1
    },
    /** How often a blocker was started. */
    starts: (): number => ids,
    waiting: (): number => timers.size,
    pass(ms: number): void {
      now += ms
      for (const t of [...timers]) {
        if (t.at > now || !timers.delete(t)) continue
        t.fn()
      }
    }
  }
}

describe('keeping the Mac awake', () => {
  it('never does so while the setting is off, which it is until told otherwise', () => {
    const t = setup({ on: false })
    t.awake.onRunning(['a'])
    t.awake.onStatus('a', 'working')
    t.pass(10 * MINUTE)
    expect(t.held()).toBe(false)
    expect(t.starts()).toBe(0)
    expect(t.shown).toEqual([])
  })

  it('takes one blocker for any number of working tickets, and lets go 60 s after the last one stops', () => {
    const t = setup()
    t.awake.onRunning(['a', 'b', 'c'])
    t.awake.onStatus('a', 'working')
    t.awake.onStatus('b', 'helpers-running')
    t.awake.onStatus('c', 'working')
    t.awake.onStatus('a', 'working') // every event says it again
    expect(t.held()).toBe(true)
    t.awake.onStatus('a', 'your-turn')
    t.awake.onStatus('b', 'your-turn')
    t.pass(10 * MINUTE)
    expect(t.held()).toBe(true)
    t.awake.onStatus('c', 'your-turn')
    t.pass(MINUTE - 1)
    expect(t.held()).toBe(true)
    t.pass(1)
    expect(t.held()).toBe(false)
    expect(t.starts()).toBe(1)
    expect(t.shown).toEqual([true, false])
  })

  it('keeps the same blocker when a ticket starts to work within the 60 s, and counts them anew after it', () => {
    const t = setup()
    t.awake.onRunning(['a', 'b'])
    t.awake.onStatus('a', 'working')
    t.awake.onStatus('a', 'your-turn')
    t.awake.onStatus('a', 'your-turn') // said twice, it still is one wait, which the next work ends
    t.pass(MINUTE - 1)
    t.awake.onStatus('b', 'working')
    expect(t.waiting()).toBe(0)
    t.pass(10 * MINUTE)
    expect(t.held()).toBe(true)
    t.awake.onStatus('b', 'your-turn')
    t.pass(MINUTE - 1)
    expect(t.held()).toBe(true)
    t.pass(1)
    expect(t.held()).toBe(false)
    expect(t.starts()).toBe(1)
  })

  it('the 60 s run from when the last one stopped: what the tickets say later does not put them off', () => {
    const t = setup()
    t.awake.onRunning(['a', 'b'])
    t.awake.onStatus('a', 'working')
    t.awake.onStatus('a', 'your-turn')
    t.pass(MINUTE / 2)
    t.awake.onStatus('a', 'your-turn')
    t.awake.onStatus('b', 'needs-you')
    t.awake.onRunning(['a', 'b', 'c'])
    t.pass(MINUTE / 2)
    expect(t.held()).toBe(false)
  })

  it.each<TicketStatus>(['needs-you', 'your-turn', 'ended', 'not-started'])('%s does not hold it', (status) => {
    const t = setup()
    t.awake.onRunning(['a'])
    t.awake.onStatus('a', status)
    expect(t.starts()).toBe(0)
    t.awake.onStatus('a', 'working')
    t.awake.onStatus('a', status)
    t.pass(MINUTE)
    expect(t.held()).toBe(false)
  })

  it('a session whose process dies releases it, although nothing says that its work is over', () => {
    const t = setup()
    t.awake.onRunning(['a', 'b'])
    t.awake.onStatus('a', 'working')
    t.awake.onRunning(['b'])
    t.pass(MINUTE)
    expect(t.held()).toBe(false)
  })

  it('what a ticket did in a process that is gone does not count for the next one, nor does a late word about it', () => {
    const t = setup()
    t.awake.onRunning(['a'])
    t.awake.onStatus('a', 'working')
    t.awake.onRunning([])
    t.pass(MINUTE)
    t.awake.onStatus('a', 'working')
    t.awake.onRunning(['a'])
    expect(t.held()).toBe(false)
    t.awake.onStatus('a', 'working')
    expect(t.held()).toBe(true)
  })

  it('a ticket that runs but of which nothing is known does not hold it, nor does the watcher', () => {
    const t = setup()
    t.awake.onRunning(['a', WATCHER_TICKET_ID])
    t.awake.onStatus(WATCHER_TICKET_ID, 'working')
    expect(t.starts()).toBe(0)
  })

  it('turning the setting off releases it at once, and turning it on takes it at once for what works by then', () => {
    const t = setup({ on: false })
    t.awake.onRunning(['a'])
    t.awake.onStatus('a', 'working')
    t.awake.setEnabled(true)
    t.awake.setEnabled(true) // every save of the settings says it again
    expect(t.held()).toBe(true)
    t.awake.setEnabled(false)
    expect(t.held()).toBe(false)
    t.awake.setEnabled(true)
    expect(t.held()).toBe(true)
    expect(t.shown).toEqual([true, false, true])
  })

  it('turned off within the 60 s it is released at once, and turning it on again does not take it back', () => {
    const t = setup()
    t.awake.onRunning(['a'])
    t.awake.onStatus('a', 'working')
    t.awake.onStatus('a', 'your-turn')
    t.awake.setEnabled(false)
    expect(t.held()).toBe(false)
    expect(t.waiting()).toBe(0)
    t.awake.setEnabled(true)
    expect(t.held()).toBe(false)
  })

  it('once the app ends it is released at once and for good, whatever is still said', () => {
    const t = setup()
    t.awake.onRunning(['a'])
    t.awake.onStatus('a', 'working')
    t.awake.stop()
    expect(t.held()).toBe(false)
    t.awake.stop()
    t.awake.onStatus('a', 'working')
    t.awake.setEnabled(true)
    t.awake.onRunning(['a', 'b'])
    t.awake.onStatus('b', 'working')
    expect(t.held()).toBe(false)
    expect(t.waiting()).toBe(0)
    expect(t.starts()).toBe(1)
  })

  it('a blocker that cannot be started breaks nothing: it is reported once, and tried again with what comes next', () => {
    let refuses = true
    const t = setup({ on: false, refuses: () => refuses })
    t.awake.onRunning(['a'])
    t.awake.onStatus('a', 'working')
    t.awake.setEnabled(true)
    t.awake.onStatus('a', 'working')
    t.awake.onStatus('a', 'your-turn')
    t.awake.onStatus('a', 'working')
    expect(t.held()).toBe(false)
    expect(t.shown).toEqual([])
    expect(t.onError.mock.calls).toEqual([[new Error('no blocker')]])
    refuses = false
    t.awake.onStatus('a', 'working')
    expect(t.held()).toBe(true)
    t.awake.setEnabled(false)
    refuses = true
    t.awake.setEnabled(true)
    expect(t.onError).toHaveBeenCalledTimes(2)
  })

  it('ends the wait of the 60 s too', () => {
    const t = setup({ graceMs: 5 })
    t.awake.onRunning(['a'])
    t.awake.onStatus('a', 'working')
    t.awake.onStatus('a', 'your-turn')
    expect(t.waiting()).toBe(1)
    t.awake.stop()
    expect(t.waiting()).toBe(0)
    expect(t.held()).toBe(false)
  })
})

describe('with the statuses of the alerts feed', () => {
  const s = { sessionId: 's' }
  const launched = (at: number): TdEvent => ({ kind: 'session-launched', at, ...s, mode: 'resume' })
  const prompt = (at: number): TdEvent => ({ kind: 'prompt', at, ...s, text: 'go', fromHelper: false })
  const stop = (at: number, helper?: string): TdEvent => ({ kind: 'turn-stop', at, ...s, backgroundTasks: helper ? [{ id: helper, type: 'subagent', status: 'running' }] : [{ id: 'dev', type: 'shell', status: 'running' }] })

  const idle = (at: number): TdEvent => ({ kind: 'notification', at, ...s, notificationType: 'idle_prompt', message: 'Waiting' })
  const call = (at: number, helper?: string, agentType: string | undefined = 'Explore'): TdEvent => ({ kind: 'tool-start', at, ...s, toolUseId: `t${at}`, tool: 'Read', input: {}, ...(helper && { agentId: helper, ...(agentType && { agentType }) }) })

  function rig(history: TdEvent[] = [], o: Parameters<typeof setup>[0] = {}) {
    const t = setup(o)
    const heard: string[] = []
    const feed = createAlertFeed({
      store: { readEvents: async () => [...history], get: async () => Promise.reject(new Error('ticket.json could not be read')) },
      // An alert that fails must not keep the Mac awake, nor let it sleep.
      service: { onStatus: () => { throw new Error('no alerts here') }, reset: () => undefined },
      onStatus: (id, status, e) => {
        heard.push(status)
        t.awake.onStatus(id, status, e)
      },
      onError: () => undefined
    })
    return { ...t, heard, send: (e: TdEvent, id = 'a') => feed.onEvent(id, e) }
  }

  it('holds it from the prompt to the end of the helpers, and not for a dev server that goes on', async () => {
    const r = rig()
    r.awake.onRunning(['a'])
    await r.send(launched(1))
    expect(r.held()).toBe(false)
    await r.send(prompt(2))
    expect(r.held()).toBe(true)
    await r.send(stop(3, 'h'))
    r.pass(10 * MINUTE)
    expect(r.held()).toBe(true)
    await r.send({ kind: 'helper-stop', at: 4, ...s, agentId: 'h', agentType: 'Explore' })
    r.pass(MINUTE)
    expect(r.held()).toBe(false)
    await r.send(prompt(5))
    await r.send(stop(6))
    r.pass(MINUTE)
    expect(r.held()).toBe(false)
    expect(r.heard).toEqual(['your-turn', 'working', 'helpers-running', 'your-turn', 'working', 'your-turn'])
  })

  it('a ticket that was working when the app was quit does not hold it after a Resume', async () => {
    const r = rig([prompt(1)])
    r.awake.onRunning(['a'])
    expect(r.held()).toBe(false)
    await r.send(launched(2))
    expect(r.held()).toBe(false)
  })

  it('a log that cannot be read is an empty one: nothing from before holds it, and what happens from then on counts', async () => {
    const root = await mkdtemp(join(tmpdir(), 'td-awake-'))
    try {
      const store = createTicketStore(root)
      await store.appendEvent('a', prompt(1))
      const log = join(root, 'tickets', 'a', 'events.jsonl')
      await rm(log)
      await mkdir(log) // there, but not to be read
      const events = await store.readEvents('a')
      expect(events).toEqual([])
      const r = rig(events)
      r.awake.onRunning(['a'])
      await r.send({ kind: 'summary-updated', at: 2, ...s })
      expect(r.starts()).toBe(0)
      await r.send(prompt(3))
      expect(r.held()).toBe(true)
      await r.send(stop(4))
      r.pass(MINUTE)
      expect(r.held()).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 5 })
    }
  })

  it('a blocker that cannot be started loses no alert', async () => {
    const t = setup({ refuses: () => true })
    const alerts: string[] = []
    const feed = createAlertFeed({
      store: { readEvents: async () => [], get: async () => undefined },
      service: { onStatus: (_id, status) => void alerts.push(status), reset: () => undefined },
      onStatus: t.awake.onStatus
    })
    t.awake.onRunning(['a'])
    await feed.onEvent('a', launched(1))
    await feed.onEvent('a', prompt(2))
    expect(alerts).toEqual(['your-turn', 'working'])
    expect(t.onError).toHaveBeenCalledTimes(1)
  })

  describe('when Claude says that it waits, although no Stop came', () => {
    /** The end of the turn was lost, so the status still is "working"; then the notice comes. */
    async function idling() {
      const r = rig()
      r.awake.onRunning(['a'])
      for (const e of [launched(1), prompt(2), call(3)]) await r.send(e)
      expect(r.held()).toBe(true)
      await r.send(idle(4))
      expect(r.heard.at(-1)).toBe('working')
      return r
    }

    it('lets go after the usual 60 s, and nothing that only ends or reports something brings it back', async () => {
      const r = await idling()
      r.pass(MINUTE - 1)
      expect(r.held()).toBe(true)
      r.pass(1)
      expect(r.held()).toBe(false)
      const rest: TdEvent[] = [
        { kind: 'summary-updated', at: 5, ...s },
        { kind: 'tool-end', at: 6, ...s, toolUseId: 't3', tool: 'Read', ok: true },
        idle(7),
        call(8, 'internal', ''), // a hidden helper of Claude Code's own
        { kind: 'helper-stop', at: 9, ...s, agentId: 'x', agentType: 'Explore' },
        stop(10, 'h')
      ]
      for (const e of rest) await r.send(e)
      expect(r.heard.slice(-6)).toEqual(['working', 'working', 'working', 'working', 'working', 'helpers-running'])
      expect(r.starts()).toBe(1)
    })

    it.each<[string, TdEvent]>([
      ['the next prompt', prompt(5)],
      ['what a helper hands back', { kind: 'prompt', at: 5, ...s, text: '<agent-message', fromHelper: true }],
      ["the next call of Main's", call(5)],
      ["the next call of a helper's", call(5, 'h')],
      ['an answer to its question in the app', { kind: 'question-answered', at: 5, ...s, question: 't3@4', said: 'yes' }]
    ])('%s holds it again', async (_name, e) => {
      const r = await idling()
      r.pass(MINUTE)
      await r.send(e)
      expect(r.held()).toBe(true)
      r.pass(10 * MINUTE)
      expect(r.held()).toBe(true)
    })

    it('is said of that ticket only: another one that works holds it', async () => {
      const r = await idling()
      r.awake.onRunning(['a', 'b'])
      await r.send(prompt(5), 'b')
      r.pass(10 * MINUTE)
      expect(r.held()).toBe(true)
      await r.send(stop(6), 'b')
      r.pass(MINUTE)
      expect(r.held()).toBe(false)
    })

    it('no other notice says so', async () => {
      const r = rig()
      r.awake.onRunning(['a'])
      for (const e of [launched(1), prompt(2)]) await r.send(e)
      await r.send({ kind: 'notification', at: 3, ...s, notificationType: 'auth_success' })
      await r.send({ kind: 'notification', at: 4, ...s })
      r.pass(10 * MINUTE)
      expect(r.held()).toBe(true)
    })

    it('says nothing about the next process', () => {
      const t = setup()
      t.awake.onRunning(['a'])
      t.awake.onStatus('a', 'working', idle(1))
      t.awake.onRunning([])
      t.awake.onRunning(['a'])
      t.awake.onStatus('a', 'working')
      expect(t.held()).toBe(true)
    })
  })
})
