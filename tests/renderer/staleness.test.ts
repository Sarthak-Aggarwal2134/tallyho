import { describe, expect, it } from 'vitest'
import type { TdEvent } from '@shared/events'
import type { TicketSummary } from '@shared/summary'
import { staleness } from '../../src/renderer/src/dashboard/staleness'

const f = { short: 's' }
const summary = (updatedAt: number): TicketSummary => ({ why: f, what: f, sideEffects: f, architecture: f, impact: f, updatedAt })
const end = (at: number, tool: string, agentId?: string): TdEvent => ({
  kind: 'tool-end',
  at,
  sessionId: 's',
  toolUseId: `u${at}`,
  tool,
  ...(agentId && { agentId })
})

describe('staleness', () => {
  it('is none without a summary', () => {
    expect(staleness(null, [end(5, 'Edit')])).toEqual({ state: 'none', changesSince: 0 })
  })

  it('is fresh with no code changes after it', () => {
    const events = [end(5, 'Edit'), end(20, 'Read'), end(30, 'Grep')]
    expect(staleness(summary(10), events)).toEqual({ state: 'fresh', changesSince: 0 })
  })

  it('is stale after two Edit tool-ends', () => {
    expect(staleness(summary(10), [end(5, 'Edit'), end(11, 'Edit'), end(12, 'Edit')])).toEqual({ state: 'stale', changesSince: 2 })
  })

  it('counts Write, MultiEdit, NotebookEdit and helper tool-ends; not Bash, events at updatedAt or other kinds (M15)', () => {
    const events: TdEvent[] = [
      end(11, 'Write'),
      end(12, 'MultiEdit'),
      end(13, 'NotebookEdit'),
      end(14, 'Bash'),
      end(15, 'Edit', 'a1'),
      end(10, 'Edit'),
      end(16, 'Read'),
      { kind: 'tool-start', at: 17, sessionId: 's', toolUseId: 'x', tool: 'Edit', input: {} }
    ]
    expect(staleness(summary(10), events)).toEqual({ state: 'stale', changesSince: 4 })
  })

  it('a failed edit changed nothing, so it does not count; a succeeded one does', () => {
    const failed: TdEvent = { ...(end(11, 'Edit') as Extract<TdEvent, { kind: 'tool-end' }>), ok: false }
    const done: TdEvent = { ...(end(12, 'Write') as Extract<TdEvent, { kind: 'tool-end' }>), ok: true }
    expect(staleness(summary(10), [failed])).toEqual({ state: 'fresh', changesSince: 0 })
    expect(staleness(summary(10), [failed, done])).toEqual({ state: 'stale', changesSince: 1 })
  })

  it('an ls through Bash does not make a summary stale (M15)', () => {
    expect(staleness(summary(10), [end(11, 'Bash'), end(12, 'Bash')])).toEqual({ state: 'fresh', changesSince: 0 })
  })
})
