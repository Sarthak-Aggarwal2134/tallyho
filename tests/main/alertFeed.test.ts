import { describe, expect, it } from 'vitest'
import type { TdEvent } from '@shared/events'
import { deriveStatus, type TicketStatus } from '@shared/status'
import { createAlertFeed } from '../../src/main/alerts/alertService'
import { seeded } from '../shared/random'
import { randomEvents } from '../shared/randomEvents'

/** What the feed has to come to: the status of the whole log, in which an event counts once among the last 50. */
function wholeLog(read: () => TdEvent[]): (e: TdEvent) => TicketStatus {
  let list: TdEvent[] | undefined
  const has = (events: TdEvent[], e: TdEvent): boolean => events.some((x) => JSON.stringify(x) === JSON.stringify(e))
  return (e) => {
    const isKnown = list ? has(list.slice(-50), e) : has((list = read()), e)
    if (!isKnown) list.push(e)
    return deriveStatus(list)
  }
}

describe('the status that main keeps', () => {
  it('is that of the whole log after each event, also when events come twice or late, after a restart and with /clear', async () => {
    const seen = new Map<TicketStatus, number>()
    const did = { twice: 0, longAgo: 0, late: 0, restarts: 0, cleared: 0 }
    for (let seed = 1; seed <= 150; seed++) {
      const random = seeded(seed)
      const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
      // Two tickets side by side. Their logs are on the disk before anything is told.
      const logs: Record<string, TdEvent[]> = { a: [], b: [] }
      const next = { a: randomEvents(random), b: randomEvents(random) }
      let told: TicketStatus | undefined
      const start = () => ({
        feed: createAlertFeed({
          store: { readEvents: async (id) => [...logs[id]!], get: async () => undefined },
          service: { onStatus: () => undefined, reset: () => undefined },
          onStatus: (_id, status) => void (told = status),
          onError: (err) => expect.unreachable(String(err))
        }),
        whole: { a: wholeLog(() => [...logs['a']!]), b: wholeLog(() => [...logs['b']!]) }
      })
      let app = start()
      const waiting: Array<{ id: 'a' | 'b'; e: TdEvent }> = []
      const tell = async (id: 'a' | 'b', e: TdEvent): Promise<void> => {
        told = undefined
        const whole = app.whole[id](e)
        await app.feed.onEvent(id, e)
        expect(told, `seed ${seed}, ${id} at ${e.at}: ${e.kind}`).toBe(whole)
        seen.set(whole, (seen.get(whole) ?? 0) + 1)
        if (e.kind === 'session-launched' && e.mode === 'clear') did.cleared++
      }
      for (let at = 1; at <= 300; at++) {
        const id = pick(['a', 'b'] as const)
        const log = logs[id]!
        const roll = random()
        if (roll < 0.05 && log.length > 0) {
          did.twice++
          await tell(id, log.at(-1 - Math.floor(random() * Math.min(20, log.length)))!)
        } else if (roll < 0.07 && log.length > 80) {
          did.longAgo++
          await tell(id, log[Math.floor(random() * 20)]!)
        } else {
          const e = next[id](at)
          log.push(e)
          if (random() < 0.1) waiting.push({ id, e })
          else await tell(id, e)
        }
        if (waiting.length > 0 && random() < 0.2) {
          did.late++
          const { id: of, e } = waiting.splice(Math.floor(random() * waiting.length), 1)[0]!
          await tell(of, e)
        }
        // The next event may be on the disk already, and come after the restart.
        if (random() < 0.01) {
          did.restarts++
          app = start()
        }
      }
    }
    for (const status of ['working', 'helpers-running', 'needs-you', 'your-turn', 'ended', 'not-started'] as const) expect(seen.get(status) ?? 0, status).toBeGreaterThan(10)
    for (const [what, times] of Object.entries(did)) expect(times, what).toBeGreaterThan(50)
  })

  it('does not go through the log again with each event', async () => {
    let reads = 0
    const log: TdEvent[] = Array.from({ length: 5000 }, (_, i) => {
      const e = { at: i, sessionId: 's', toolUseId: `c${i}`, tool: 'Read', input: {} }
      return Object.defineProperty(e, 'kind', { enumerable: true, get: () => (reads++, 'tool-start') }) as unknown as TdEvent
    })
    const feed = createAlertFeed({ store: { readEvents: async () => log, get: async () => undefined }, service: { onStatus: () => undefined, reset: () => undefined } })
    const prompt = (at: number): TdEvent => ({ kind: 'prompt', at, sessionId: 's', text: 'go', fromHelper: false })
    await feed.onEvent('t', prompt(9000))
    reads = 0
    for (let i = 1; i <= 100; i++) await feed.onEvent('t', prompt(9000 + i))
    expect(reads).toBeLessThan(5000)
  })
})
