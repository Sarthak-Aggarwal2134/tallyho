import { describe, expect, it, vi } from 'vitest'
import type { TeamsStatus } from '@shared/teamsStatus'
import type { TeamsRun } from '../../src/main/watcher/teamsRun'
import { createTeamsView } from '../../src/main/watcher/teamsView'

const runOf = (outcome: TeamsRun['outcome']): TeamsRun => ({ id: 'r', startedAt: 1, outcome, reports: 0 })
const REQUEST = { since: null, timeoutMs: 1 }

function setup() {
  let status: TeamsStatus = { state: 'idle' }
  const listeners = new Set<(s: TeamsStatus) => void>()
  const inner = vi.fn(async () => runOf('read'))
  const view = createTeamsView({ run: inner })
  const checkNow = vi.fn()
  const shown = view.over({ status: () => status, checkNow, onStatus: (cb) => (listeners.add(cb), () => void listeners.delete(cb)) })
  return {
    inner, view, shown, checkNow,
    set(next: TeamsStatus) {
      status = next
      listeners.forEach((cb) => cb(next))
    },
    end: (outcome: TeamsRun['outcome']) => (inner.mockResolvedValueOnce(runOf(outcome)), view.runner.run(REQUEST, new AbortController().signal))
  }
}

describe('what the window hears of the Teams checks', () => {
  it('has how the last check ended, with each status after it', async () => {
    const t = setup()
    expect(t.shown.status()).toEqual({ state: 'idle' })
    const heard: TeamsStatus[] = []
    const off = t.shown.onStatus((s) => heard.push(s))
    expect(await t.end('part')).toEqual(runOf('part'))
    t.set({ state: 'idle', message: 'why' })
    expect(heard).toEqual([{ state: 'idle', message: 'why', last: 'part' }])
    off()
    t.set({ state: 'checking' })
    expect(heard).toHaveLength(1)
  })

  it('keeps it when the app stopped a check itself, and forgets it when Teams is turned off', async () => {
    const t = setup()
    await t.end('failed')
    await t.end('cancelled')
    expect(t.shown.status().last).toBe('failed')
    t.set({ state: 'off' })
    expect(t.shown.status()).toEqual({ state: 'off' })
    t.set({ state: 'idle' })
    expect(t.shown.status()).toEqual({ state: 'idle' })
  })

  it('hands the click on', () => {
    const t = setup()
    t.shown.checkNow()
    expect(t.checkNow).toHaveBeenCalledTimes(1)
  })
})
