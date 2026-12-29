// Made-up checks for the preview: one scene for each thing the Testing tab can say.
import type { TdEvent } from '@shared/events'
import type { Findings } from '@shared/exploration'
import type { TestCounts } from '@shared/testing/counts'
import type { CodeLook } from '@shared/testing/look'
import { stepKey, type PlanStep, type TestPlan, type Tick } from '@shared/testing/plan'

/** The finished session of the demo, whose checks these are. */
export const DEMO_TESTED = 'SHOP-198'
const SECOND = 1000
export const DEMO_CODE = 'demo-code'

export interface Ran {
  command: string
  /** How long ago it began, and how long it took, in seconds. */
  ago: number
  took?: number
  counts?: Partial<TestCounts>
  /** The code it ran on; without it, that of now. */
  code?: string
  isBad?: boolean
  end?: 'cut-off' | 'background'
  asks?: boolean
  /** From before the app kept how a run ended, and its numbers. */
  isEarly?: boolean
}

const TYPES = 'npm run typecheck'
const LINT = 'npm run lint'
const UNIT = 'npx vitest run --project node'
const WINDOW = 'npx vitest run --project renderer'
const BUILD = 'npm run build'
const DAY = 86_400
/** As Claude often runs a test: at the end of a line that has done something else first. No such line comes twice. */
const oneOff = (n: number, test: string): string =>
  [
    "python3 - <<'E'",
    "p = 'shop/parcels.py'",
    's = open(p).read()',
    'def swap(old, new):',
    '    global s',
    '    assert s.count(old) == 1, (s.count(old), old)',
    '    s = s.replace(old, new)',
    `swap('from shop.carrier import Range', 'from shop.carrier import Range, Day${n}')`,
    "swap('def label(parcel):', '''def _days(parcel: Parcel, today: date) -> Range:",
    `    """The days in which the parcel can come, counted from today. Without a word of the carrier it is ${n + 2}."""`,
    '    return Range(today, today + parcel.delay)',
    '',
    "def label(parcel):''')",
    "open(p, 'w').write(s)",
    'E',
    `.venv/bin/pytest ${test} -q 2>&1 | tail -1`
  ].join('\n')
const PARCELS = 'tests/unit/test_parcels.py'
const LABELS = 'tests/unit/test_labels.py'
const ORDERS = 'tests/unit/test_orders.py'

/** All that ran in each scene. The first one is what the demo shows by itself. */
const SCENES: Record<string, Ran[]> = {
  waits: [
    { command: UNIT, ago: 3700, took: 38, isBad: true, counts: { failed: 1, passed: 211 }, code: 'before' },
    { command: `${UNIT} tests/delivery.test.ts`, ago: 3620, took: 4, counts: { passed: 9 } },
    { command: TYPES, ago: 3560, took: 14, counts: undefined },
    { command: LINT, ago: 3530, took: 9 },
    { command: UNIT, ago: 3500, took: 41, counts: { passed: 212 } }
  ],
  failing: [
    { command: TYPES, ago: 180, took: 14 },
    { command: LINT, ago: 160, took: 9 },
    { command: UNIT, ago: 140, took: 41, isBad: true, counts: { failed: 1, passed: 211 } },
    { command: WINDOW, ago: 23 }
  ],
  tested: [
    { command: TYPES, ago: 280, took: 14 },
    { command: LINT, ago: 260, took: 9 },
    { command: UNIT, ago: 240, took: 41, counts: { passed: 212 } },
    { command: WINDOW, ago: 190, took: 73, counts: { passed: 96 } },
    { command: BUILD, ago: 100, took: 22 }
  ],
  old: [
    { command: TYPES, ago: 280, took: 14, code: 'before' },
    { command: LINT, ago: 260, took: 9, code: 'before' },
    { command: UNIT, ago: 240, took: 41, counts: { passed: 212 } }
  ],
  unclear: [
    { command: TYPES, ago: 280, took: 14 },
    { command: `${UNIT} | tail -5`, ago: 260, took: 40, counts: { passed: 212 } },
    { command: WINDOW, ago: 190, took: 120, end: 'background' },
    { command: LINT, ago: 60, took: 5, end: 'cut-off' }
  ],
  asks: [
    { command: TYPES, ago: 280, took: 14 },
    { command: UNIT, ago: 20, asks: true }
  ],
  outside: [
    { command: UNIT, ago: 320, took: 41, isBad: true, counts: { failed: 1, passed: 211 } },
    { command: TYPES, ago: 180, took: 14 },
    { command: LINT, ago: 160, took: 9 }
  ],
  // Without a plan: eleven runs that nobody will ever know more of, and what a log of today says of such lines.
  early: [77, 1, 84, 40, 5, 46, 49, 34, 73, 10, 1].map((took, i) => ({ command: oneOff(i, [PARCELS, LABELS, ORDERS][i % 3]!), ago: 4 * DAY - i * 300, took, isEarly: true })),
  said: [
    { command: oneOff(0, PARCELS), ago: 4 * DAY, took: 40, isEarly: true },
    { command: oneOff(1, ORDERS), ago: 4 * DAY - 300, took: 5, isEarly: true },
    { command: oneOff(2, PARCELS), ago: 3000, took: 6, counts: { passed: 17, failed: 1 } },
    { command: oneOff(3, PARCELS), ago: 2700, took: 5, counts: { passed: 18 } },
    { command: '.venv/bin/mypy shop --pretty | tail -3', ago: 2400, took: 21 },
    { command: `.venv/bin/pytest ${ORDERS} -q`, ago: 1800, took: 9, counts: { passed: 12 } },
    { command: `.venv/bin/pytest ${LABELS} -q`, ago: 1500, took: 4, isBad: true, counts: { failed: 1, passed: 7 } },
    { command: `.venv/bin/pytest ${LABELS} -q 2>&1 | tail -1`, ago: 1200, took: 4, counts: { passed: 8 } }
  ],
  sixty: Array.from({ length: 60 }, (_, i) => ({ command: `.venv/bin/pytest tests/unit/test_part_${i + 1}.py -q`, ago: 7000 - i * 100, took: 3 + (i % 9), isBad: i === 7, counts: { passed: 4 + i, failed: i === 7 ? 1 : 0 } })),
  none: []
}
const WITHOUT_PLAN = new Set(['noplan', 'early', 'said', 'sixty'])
SCENES['green'] = SCENES['tested']!
SCENES['taken'] = SCENES['many'] = SCENES['noplan'] = SCENES['failing']!
export const DEMO_SCENES = Object.keys(SCENES)

export const demoChecks = (scene: string, now: number, sessionId: string): TdEvent[] =>
  checksOf(SCENES[scene] ?? [], now, sessionId, 'The order page shows the delivery date, and a range while the carrier has none yet.')

/** What the app sees of these runs, in one turn. `lastMessage`: what Claude says when it is over. */
export function checksOf(ran: readonly Ran[], now: number, sessionId: string, lastMessage: string): TdEvent[] {
  const events = ran.flatMap((r, i): TdEvent[] => {
    const id = `demo-check-${i}`
    const at = now - r.ago * SECOND
    const b = { sessionId, toolUseId: id }
    const tree = r.code ?? DEMO_CODE
    const input = { command: r.command }
    const begin: TdEvent[] = [
      { kind: 'tool-start', at, ...b, tool: 'Bash', input },
      { kind: 'code-seen', at: at + 1, ...b, when: 'start', tree, dir: '', ...(r.command.startsWith('npm run ') && { script: 'followed' as const }) },
      ...(r.asks ? [{ kind: 'permission-request', at: at + 2, sessionId, tool: 'Bash', input } as const] : [])
    ]
    if (r.took === undefined) return begin
    const over = at + r.took * SECOND
    if (r.isEarly) return [begin[0]!, { kind: 'tool-end', at: over, ...b, tool: 'Bash', ok: true }]
    return [
      ...begin,
      {
        kind: 'tool-end',
        at: over,
        ...b,
        tool: 'Bash',
        ok: !r.isBad,
        ...(r.isBad && { error: 'Exit code 1' }),
        end: r.end ?? 'whole',
        ...(r.counts && { counts: { passed: 0, failed: 0, runs: 1, ...r.counts } })
      },
      { kind: 'code-seen', at: over + 1, ...b, when: 'end', tree }
    ]
  })
  // The one that runs, or asks, does so in a turn.
  const isOpen = ran.some((r) => r.took === undefined)
  const last = events[events.length - 1]?.at ?? now - 60 * SECOND
  const turnOver: TdEvent = { kind: 'turn-stop', at: last + 1, sessionId, lastMessage, backgroundTasks: [] }
  return [
    { kind: 'prompt', at: (events[0]?.at ?? last) - 1, sessionId, text: 'Check it', fromHelper: false },
    ...events,
    ...(isOpen ? [] : [turnOver])
  ]
}

const BY_HAND: PlanStep = { name: 'Look at 420 px', how: 'Open an order at 420 px. No date may be cut.' }
const STEPS: PlanStep[] = [
  { name: 'Types', command: TYPES },
  { name: 'Lint', command: LINT },
  { name: 'Unit tests', command: UNIT },
  { name: 'Window tests', command: WINDOW },
  { name: 'Build', command: BUILD },
  BY_HAND
]
const PLANS: Record<string, PlanStep[]> = {
  waits: [STEPS[0]!, STEPS[1]!, STEPS[2]!, BY_HAND],
  none: [{ ...STEPS[0]!, saysPassed: true }, STEPS[2]!],
  old: [STEPS[0]!, STEPS[1]!, STEPS[2]!, BY_HAND],
  green: STEPS.slice(0, 5),
  outside: STEPS.slice(0, 2),
  many: [...STEPS.slice(0, 5), ...['Order page', 'Account page', 'Mail with the date', 'Slow line', 'Dark theme', 'Print view'].map((name) => ({ name, command: `npx playwright test ${name.toLowerCase().replaceAll(' ', '-')}` })), BY_HAND]
}

/** Null for the scene without one. */
export function demoPlan(scene: string, now: number): TestPlan | null {
  if (WITHOUT_PLAN.has(scene)) return null
  const at = now - 90 * SECOND
  // In one scene Claude has taken out a step that failed.
  return { steps: PLANS[scene] ?? STEPS, updatedAt: at, ...(scene === 'taken' && { steps: STEPS.slice(0, 2), removed: [{ step: STEPS[2]!, at }] }) }
}
export const demoTicksOf = (scene: string, now: number): Tick[] => (scene === 'tested' || scene === 'old' ? [{ key: stepKey(BY_HAND), at: now - 40 * SECOND, tree: scene === 'old' ? 'before' : DEMO_CODE }] : [])

export const demoLook = (scene: string, now: number): CodeLook => ({ at: now, tree: scene === 'old' ? 'after' : DEMO_CODE })

export const demoFindings = (now: number): Findings => ({
  question: 'Where does the delivery date come from, and when is it known?',
  list: [
    { state: 'confirmed', text: 'The carrier gives the date in its tracking answer, once the parcel has left.', file: 'src/clients/carrier.ts', line: 41 },
    { state: 'confirmed', text: 'Before that it gives a range of days.', file: 'src/clients/carrier.ts', line: 58 },
    { state: 'likely', text: 'An order in two parcels has two dates, and the page would show only the first.', file: 'src/orders/parcels.ts' },
    { state: 'unsure', text: 'Does the range count Sundays?' },
    { state: 'ruled-out', text: 'The date is not in the order itself: the field there is the day of the payment.', file: 'src/orders/order.ts', line: 12 }
  ],
  updatedAt: now - 70 * 60 * SECOND
})
