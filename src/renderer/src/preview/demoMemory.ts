// How full Claude's memory is in the demo: one session at 34%, one at 82%, and one that was made shorter. `?memory=full`, `unknown`, `own`,
// `off` and `whole` give the story's session another one.
import type { Checkpoint, MemoryReading, TicketMemory } from '@shared/memory'
import { DEMO_AT_WORK, DEMO_STORY } from './demoData'

const MIN = 60_000
const SHORTENED = 'SHOP-198'

export const DEMO_MEMORIES = ['full', 'unknown', 'own', 'off', 'whole'] as const
export type DemoMemory = (typeof DEMO_MEMORIES)[number]
export const isDemoMemory = (name: string | null): name is DemoMemory => (DEMO_MEMORIES as readonly string[]).includes(name ?? '')

function storyReading(scene: DemoMemory | undefined, at: number): MemoryReading {
  switch (scene) {
    case 'unknown':
      return { is: 'unknown' }
    case 'full':
      return { is: 'known', tokens: 352_000, of: 400_000, limit: 'usual', at }
    case 'own':
      return { is: 'known', tokens: 340_000, of: 500_000, limit: 'own', at }
    case 'off':
      return { is: 'known', tokens: 340_000, of: 1_000_000, limit: 'off', at }
    case 'whole':
      return { is: 'known', tokens: 430_000, of: 1_000_000, limit: 'unknown', at }
    default:
      return { is: 'known', tokens: 136_000, of: 400_000, limit: 'usual', at }
  }
}

function demoCheckpoints(now: number): Checkpoint[] {
  const at = (ago: number): number => now - ago * MIN
  return [
    {
      id: 'demo-checkpoint-2',
      at: at(66),
      endedAt: at(65.8),
      by: 'auto',
      commands: [
        { at: at(67), command: 'npm test -- order', end: 'failed', error: 'Exit code 1' },
        { at: at(68), command: 'rg "deliveryDate" src', end: 'well' },
        { at: at(69), command: 'curl -s https://example.com/carrier/tracking/1 | head -40', end: 'cut-off', error: 'Command timed out after 2m 0s', helper: 'Explore' },
        { at: at(70), command: 'npm run dev', end: 'background' },
        { at: at(71), command: 'git log --oneline -5 -- src/pages/order', end: 'unseen' }
      ],
      left: 12,
      ways: [
        { name: 'Work the date out ourselves', gist: 'It would be wrong whenever the carrier is late', con: 'It would be wrong whenever the carrier is late.' },
        { name: 'Show no date until the parcel has left', gist: 'Less to go wrong, and less to know', isLate: true }
      ],
      ideas: [{ name: 'One source for a fact', what: 'The date comes from the carrier alone. A second place that works it out would sooner or later say something else.' }],
      summary: '1. What the user asked for: show the delivery date on the order page.\n2. What is done: DeliveryDate.tsx reads the date from the tracking answer.\n3. What is left: the range while the carrier has no date yet, and the tests for it.'
    },
    { id: 'demo-checkpoint-1', at: at(26 * 60), isRead: true, by: 'manual', commands: [{ at: at(26 * 60 + 3), command: 'npm run lint', end: 'well' }], left: 0, ways: [], ideas: [] }
  ]
}

/** Kept in memory: a line that was read stays away until the page is loaded again. */
export function createDemoMemory(scene: DemoMemory | undefined, now: () => number) {
  const begun = now()
  let checkpoints = demoCheckpoints(begun)
  const memoryOf = (ticketId: string): TicketMemory => ({
    ticketId,
    reading:
      ticketId === DEMO_STORY
        ? storyReading(scene, begun - MIN)
        : ticketId === DEMO_AT_WORK
          ? { is: 'known', tokens: 328_000, of: 400_000, limit: 'usual', at: begun - 5 * MIN }
          : ticketId === SHORTENED
            ? { is: 'shortened' }
            : { is: 'unknown' },
    checkpoints: ticketId === SHORTENED ? checkpoints.map(({ id, at, endedAt, isRead }) => ({ id, at, ...(endedAt !== undefined && { endedAt }), ...(isRead && { isRead }) })) : []
  })
  return {
    read: async (ticketId: string) => memoryOf(ticketId),
    look: () => undefined,
    onChanged: () => () => undefined,
    checkpoint: async (ticketId: string, id: string) => (ticketId === SHORTENED ? (checkpoints.find((c) => c.id === id) ?? null) : null),
    seen: (_ticketId: string, id: string) => void (checkpoints = checkpoints.map((c) => (c.id === id ? { ...c, isRead: true } : c)))
  }
}
