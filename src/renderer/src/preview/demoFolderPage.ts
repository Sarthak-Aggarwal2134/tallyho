// An epic for the page of a folder in the preview: `?folderpage=12` has twelve open tickets of it in every state, with what Claude did last and how
// their tests stand, and opens that page. `&tasks=60`: Jira was asked for everybody's tasks already, and had 60. `&tasks=fails`: a question fails.
import type { TdEvent } from '@shared/events'
import type { TestingNotes } from '@shared/ipc'
import type { OutsideHit } from '@shared/outsideSearch'
import type { TicketSummary } from '@shared/summary'
import type { Ticket } from '@shared/ticket'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
export const DEMO_EPIC = 'STEP-1'
const EPIC_TITLE = 'Checkout in three steps instead of seven, on every device'
const UNIT = 'npx vitest run --project node'

type State = 'asks' | 'waits' | 'turn' | 'works' | 'ended' | 'new'
interface Demo {
  title: string
  state: State
  /** What Claude did last, as its summary says it. */
  last?: string
  tests?: 'failed' | 'passed'
}
const TICKETS: Demo[] = [
  { title: 'Keep the basket when somebody signs in on the way', state: 'turn', last: 'A basket from before the sign-in is joined with the one of the account. Nothing is lost when both have the same article.', tests: 'passed' },
  { title: 'Let customers pay in two parts, with a gift card first and any other way for the rest', state: 'asks', last: 'The gift card is taken off the sum before the second payment begins.', tests: 'failed' },
  { title: 'Show the delivery date before the payment', state: 'works', last: 'The date comes with the address and no longer with the order.' },
  { title: 'Fill in the address from the postcode', state: 'waits' },
  { title: 'Say what is wrong beside the field and not on top of the page', state: 'new' },
  { title: 'Count how many leave at each step', state: 'ended', last: 'Each step writes one line, without a name or an address.', tests: 'passed' },
  { title: 'One page for guests and customers', state: 'new' },
  { title: 'Make the buttons as large as a thumb', state: 'new' },
  { title: 'Take the voucher field out of the first step', state: 'new' },
  { title: 'Test the new steps with a screen reader', state: 'new' },
  { title: 'Remove the old seven steps', state: 'new' },
  { title: 'Write down how the steps are switched on for one shop at a time', state: 'new' }
]
/** With more than these the rest has nothing going on, as in a long epic. */
const demoAt = (n: number): Demo => (n < TICKETS.length ? TICKETS[n]! : { title: TICKETS[(n * 5) % TICKETS.length]!.title, state: 'new' })
const keyAt = (n: number): string => `STEP-${n + 2}`

/** `open`: how many are not done; a third more are. */
export function demoPageTickets(open: number, now: number, repo: string): Ticket[] {
  return Array.from({ length: open + Math.ceil(open / 3) }, (_, n): Ticket => {
    const { title, state } = demoAt(n)
    const key = keyAt(n)
    const at = now - (n * 7 + 2) * HOUR
    const ts = `${Math.floor((now - 50 * MINUTE) / 1000)}.000100`
    return {
      id: key,
      source: 'jira',
      key,
      title,
      url: `https://example.com/browse/${key}`,
      parent: { key: DEMO_EPIC, title: EPIC_TITLE },
      sourceStatus: 'In Progress',
      sourceTime: { at, kind: 'assigned' },
      createdAt: at,
      updatedAt: at,
      done: n >= open,
      ...(n < open && !['new', 'waits'].includes(state) && { sessionId: `preview-session-${key.toLowerCase()}`, repoPath: repo, worktreePath: `${repo}/.claude/worktrees/${key}`, branch: key.toLowerCase(), startMode: 'new-branch' as const }),
      ...(n < open && state === 'waits' && { linked: [{ channel: '#web-shop', channelId: 'C0DEMO3', author: 'Tess Okoro', permalink: `https://example.slack.com/archives/C0DEMO3/p${ts.replace('.', '')}`, threadTs: ts, messages: [{ ts, author: 'Tess Okoro', text: 'which of the two lists do we take?', mentionsMe: true }], readAt: now - 45 * MINUTE }] })
    }
  })
}

type Step<E = TdEvent> = E extends TdEvent ? Omit<E, 'at' | 'sessionId'> : never
export function demoPageSessions(open: number, now: number): Array<{ ticketId: string; events: TdEvent[]; isRunning: boolean }> {
  return TICKETS.slice(0, open).flatMap(({ title, state, tests }, n) => {
    if (['new', 'waits'].includes(state)) return []
    const key = keyAt(n)
    const its = { toolUseId: `${key}-unit` }
    const steps: Array<[number, Step]> = [
      [60, { kind: 'session-launched', mode: 'new' }],
      [59, { kind: 'prompt', text: title, fromHelper: false }],
      ...(tests
        ? ([
            [40, { kind: 'tool-start', ...its, tool: 'Bash', input: { command: UNIT } }],
            [40, { kind: 'code-seen', ...its, when: 'start', tree: key, dir: '' }],
            [39, { kind: 'tool-end', ...its, tool: 'Bash', ok: tests === 'passed', end: 'whole', counts: { passed: 40, failed: tests === 'passed' ? 0 : 2, runs: 1 } }],
            [39, { kind: 'code-seen', ...its, when: 'end', tree: key, dir: '' }]
          ] as Array<[number, Step]>)
        : []),
      ...(state === 'asks' ? ([[12, { kind: 'tool-start', toolUseId: `${key}-ask`, tool: 'Bash', input: { command: 'npm run migrate' } }], [12, { kind: 'permission-request', tool: 'Bash', input: { command: 'npm run migrate' } }]] as Array<[number, Step]>) : []),
      ...(state === 'turn' || state === 'ended' ? ([[20, { kind: 'turn-stop', lastMessage: 'Done.', backgroundTasks: [] }]] as Array<[number, Step]>) : [])
    ]
    return [{ ticketId: key, isRunning: state !== 'ended', events: steps.map(([ago, e]) => ({ ...e, at: now - ago * MINUTE, sessionId: `preview-session-${key.toLowerCase()}` }) as TdEvent) }]
  })
}

const demoOf = (ticketId: string): Demo | undefined => TICKETS.find((_, n) => keyAt(n) === ticketId)
export function demoPageSummary(ticketId: string, now: number): TicketSummary | null {
  const { title, last } = demoOf(ticketId) ?? {}
  if (title === undefined || last === undefined) return null
  return { why: { short: title }, what: { short: last }, sideEffects: { short: 'None that is known.' }, architecture: { short: 'In the steps of the checkout.' }, impact: { short: 'The checkout alone.' }, updatedAt: now - 20 * MINUTE }
}
export const demoPageNotes = (ticketId: string, now: number): TestingNotes => ({ plan: demoOf(ticketId)?.tests ? { steps: [{ name: 'Unit', command: UNIT }], updatedAt: now - 50 * MINUTE } : null, ticks: [], findings: null })

const OTHERS = ['Tess Okoro', 'Ivo Brandt', null, 'Priya Raman', 'Aurelia Konstantinopoulou-Whittingham', 'Tess Okoro', null]
const OTHER_TITLES = [
  'Say how much the delivery costs before the last step',
  'Translate the new steps',
  'Keep the way back to the basket on every step',
  'Move the summary of the order beside the steps on wide screens',
  'Ask for the phone number only where the parcel service wants one, and say why it is asked for',
  'Take the old styles out once nobody has the seven steps any more',
  'Measure how long each step takes to load on a slow phone'
]
/** What Jira would say of the epic, the user's own first: `count` tasks in all, a fourth of them done. */
export function demoEpicTasks(count: number, own: number, now: number, run = 1): OutsideHit[] {
  return Array.from({ length: count }, (_, n): OutsideHit => {
    const isOwn = n < own
    const key = keyAt(isOwn ? n : n + 40)
    const isDone = !isOwn && n % 4 === 1
    return {
      id: `epic-${run}-${n}`,
      source: 'jira',
      url: `https://example.com/browse/${key}`,
      text: isOwn ? demoAt(n).title : OTHER_TITLES[n % OTHER_TITLES.length]!,
      where: key,
      status: isDone ? 'Done' : ['In Progress', 'To Do', 'In Review'][n % 3]!,
      owner: isOwn ? 'Sam Roe' : OTHERS[n % OTHERS.length]!,
      at: now - (n * 5 + 1) * HOUR,
      ...(isDone && { noTicket: 'done' as const })
    }
  })
}
