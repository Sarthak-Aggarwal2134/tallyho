// The way of one ticket, for the pictures of the tour, the README and the manual (scripts/tour-pictures.mjs): refunds that fail for printed gift cards,
// from the first message to done. `?way=open`: it is new, and a thread of Slack looks like the same work. `?way=asks`: Claude has a question.
// `?way=done`: Claude has finished, with its lines, its board and its tests, and the thread waits for an answer.
import type { Board } from '@shared/board'
import type { TdEvent } from '@shared/events'
import type { ReviewComment } from '@shared/review'
import type { Saw } from '@shared/saw'
import type { ChangedFile } from '@shared/changeImpact'
import type { PlanStep, TestPlan } from '@shared/testing/plan'
import type { Ticket } from '@shared/ticket'
import { DEMO_LEAD, demoJoinedTickets } from './demoJoined'
import { commentOn } from './demoLines'
import { checksOf, DEMO_CODE } from './demoTesting'

export type DemoWay = 'open' | 'asks' | 'done'
export const isDemoWay = (s: string | null): s is DemoWay => s === 'open' || s === 'asks' || s === 'done'

const MINUTE = 60_000
const SESSION = 'preview-session-shop-236'
export const FIND_CARD = 'src/refunds/findCard.ts'
const TEST = 'tests/refunds/findCard.test.ts'
export const WAY_FILES: ChangedFile[] = [
  { path: FIND_CARD, state: 'changed' },
  { path: TEST, state: 'new' }
]

export function demoWayTickets(way: DemoWay, now: number, repo: string): Ticket[] {
  const [lead, support] = demoJoinedTickets(now, repo, way !== 'open') as [Ticket, Ticket]
  // Claude had it with the first message.
  if (way !== 'open') return [lead, { ...support, toldIn: { sessionId: SESSION, at: now - 20 * MINUTE } }]
  // On its own as yet: it names the ticket, so the app sees that both are one piece of work.
  const thread: Ticket = { ...support, slack: { ...support.slack!, messages: support.slack!.messages!.map((m, i) => (i === 0 ? { ...m, text: `${m.text} Looks like ${DEMO_LEAD}.` } : m)) } }
  delete thread.joinedTo
  return [lead, thread]
}

const RUN = 'npx vitest run tests/refunds'
const TYPES = 'npm run typecheck'
export const WAY_ASKS = `npm run logs -- --service refunds --since 2h`

export function demoWayEvents(way: DemoWay, now: number): TdEvent[] {
  if (way === 'open') return []
  const its = { sessionId: SESSION }
  const begun: TdEvent[] = [
    { kind: 'session-launched', at: now - 21 * MINUTE, mode: 'new', ...its },
    { kind: 'prompt', at: now - 20 * MINUTE, text: 'Refunds fail for printed gift cards', fromHelper: false, ...its }
  ]
  if (way === 'asks') {
    const input = { command: WAY_ASKS }
    return [...begun, { kind: 'tool-start', at: now - 2 * MINUTE, toolUseId: 'way-logs', tool: 'Bash', input, ...its }, { kind: 'permission-request', at: now - 2 * MINUTE + 1, tool: 'Bash', input, ...its }]
  }
  return [
    ...begun,
    ...checksOf(
      [
        { command: RUN, ago: 720, took: 6, isBad: true, counts: { failed: 1, passed: 14 }, code: 'before' },
        { command: TYPES, ago: 420, took: 14 },
        { command: RUN, ago: 380, took: 6, counts: { passed: 17 } }
      ],
      now,
      SESSION,
      'Refunds of printed cards work now: the shop in front of the number is taken off before the card is looked up.'
    )
  ]
}

const BY_HAND: PlanStep = { name: 'Refund one by hand', how: 'In the test shop, refund an order that was paid with a printed card.' }
export const demoWayPlan = (now: number): TestPlan => ({ steps: [{ name: 'Types', command: TYPES }, { name: 'Refund tests', command: RUN }, BY_HAND], updatedAt: now - 7 * MINUTE })
export const demoWaySaw = (now: number): Saw => ({ at: now, hasChange: true, commits: 1, uncommitted: 0, unpushed: 1, claims: { tests: 'passed', committed: 'yes', pushed: 'yes' }, tree: DEMO_CODE })
export const demoWayComments = (now: number): ReviewComment[] => [commentOn(FIND_CARD, 'const PRINTED', 'Do the cards of the new shops have five digits here?', now - MINUTE)]

export const WAY_BOARD: Board = {
  headline: 'A refund finds the printed gift card again',
  services: [
    {
      name: 'Refund service',
      does: 'Gives the money of an order back to where it came from',
      situation: 'the order was paid with a printed card',
      kind: 'service',
      story: {
        start: { text: 'A customer sends a scarf back. It was paid with a gift card from the shop:', chips: [{ text: 'A printed card, 40 euros', real: 'P-1042-7731' }], note: 'Printed cards have the shop in front of their number, digital ones do not.' },
        before: { who: 'Refund service', text: 'Looks for all that is printed on the card, and finds nothing', key: 'finds nothing', real: 'card not found' },
        now: { who: 'Refund service', text: 'Takes the shop off, and finds the card', key: 'finds the card', note: 'The number alone is what the shop has saved.', file: FIND_CARD, line: 9 },
        columns: [
          { who: 'The customer', before: { text: 'No money, and no word', note: 'The page says “Refund failed” and nothing else.', is: 'bad' }, now: { text: '40 euros back on the card', note: 'Within a minute, as with a digital card.', is: 'good' } },
          { who: 'Support', before: { text: 'Pays it out by hand', note: 'Three since noon, and each takes a while.', is: 'bad' }, now: { text: 'Hears nothing of it', note: 'Nobody has to look into it any more.', is: 'good' } }
        ],
        size: { text: 'Three refunds hang since noon.', key: 'Three refunds', from: 'the thread in #support' },
        risk: { text: 'A new shop may get a number of five digits. Its cards would not be found:', example: 'P-10420-7731', test: 'none' },
        other: { when: 'the card is really not there', text: 'the refund stops as before, and says so.' },
        stays: 'Digital cards, and refunds to a bank account.',
        explains: [
          { file: FIND_CARD, line: 5, text: 'what a printed card has in front of its number.' },
          { file: FIND_CARD, line: 9, text: 'it is taken off before the card is looked up.' }
        ],
        tests: [
          { says: 'It finds a printed card', file: TEST, line: 8 },
          { says: 'It finds a digital card as before', file: TEST, line: 13 }
        ],
        path: {
          steps: [
            { name: 'refundOrder', file: 'src/refunds/refund.ts', line: 21, to: 34, before: 'ran', now: 'ran', says: 'Begins when somebody presses “Refund”.' },
            { name: 'findCard', file: FIND_CARD, line: 8, to: 13, isChanged: true, before: 'stopped', now: 'ran', was: 'Asked for the whole code, and stopped.', is: 'Asks for the number alone.' },
            { name: 'payBack', file: 'src/refunds/payBack.ts', line: 12, to: 20, before: 'skipped', now: 'ran', says: 'Puts the money back on the card.' }
          ]
        }
      },
      before: [{ text: 'Looks for the whole code, and finds no card', mark: 'fails' }],
      now: [{ text: 'Takes the shop off, and finds the card', mark: 'new', file: FIND_CARD, line: 9 }],
      facts: [],
      calledBy: [],
      calls: []
    }
  ],
  cases: [
    { when: 'The card is printed', before: 'Refund failed', now: '40 euros back on the card', was: 'bad', is: 'good' },
    { when: 'The card is digital', before: 'The money is back' }
  ]
}
