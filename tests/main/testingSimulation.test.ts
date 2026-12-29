// Random days of runs, edits, commits, plans and restarts. What really happened is written down beside the app, by a model that
// shares nothing with it: a step may be green only when that model knows a whole run of it on the code of now.
import { describe, expect, it } from 'vitest'
import { parseHookEvent, tdEventSchema, type TdEvent } from '@shared/events'
import { judgeTesting } from '@shared/testing/judge'
import type { CodeLook } from '@shared/testing/look'
import { nextPlan, type TestPlan, type Tick, stepKey } from '@shared/testing/plan'
import { createEventHandler } from '../../src/main/ipc'
import type { TicketStore } from '../../src/main/store/ticketStore'
import { createCodeWatch } from '../../src/main/testing/codeWatch'
import { seeded } from '../shared/random'

const SEEDS = Number(process.env['SEEDS'] ?? 400)
const FOLDER = '/work/shop'
const vitest = (failed: number, passed: number): string => ` Test Files  2 passed (2)\n      Tests  ${failed > 0 ? `${failed} failed | ` : ''}${passed} passed (${failed + passed})\n`

/** The commands of the plans, and what a person would say that each line really runs whole, in a way that tells how it ended. */
const STEPS = { types: 'npm run typecheck', unit: 'npx vitest run --project node', window: 'npx vitest run --project renderer', build: 'npm run build' } as const
type StepName = keyof typeof STEPS
const isTest = (s: StepName): boolean => s === 'unit' || s === 'window'
interface Line {
  text: string
  /** Steps that it proves when it ends well by itself. */
  proves: StepName[]
  /** Steps that it runs at all. */
  runs: StepName[]
  /** Its commands, when its end tells of them. */
  parts?: string[]
}
const all = Object.keys(STEPS) as StepName[]
const PACKAGE = JSON.stringify({ scripts: { typecheck: 'tsc --noEmit', build: 'vite build', lint: 'eslint . || true', 'lint:all': 'npm run lint' } })
const LINES: Line[] = [
  ...all.flatMap((s): Line[] => [
    { text: STEPS[s], proves: [s], runs: [s], parts: [STEPS[s]] },
    { text: STEPS[s], proves: [s], runs: [s], parts: [STEPS[s]] },
    { text: `cd ${FOLDER} && ${STEPS[s]} 2>&1`, proves: [s], runs: [s], parts: [STEPS[s]] },
    { text: `${STEPS[s]} | tail -20`, proves: [], runs: [s] },
    { text: `${STEPS[s]} || true`, proves: [], runs: [s] },
    { text: `${STEPS[s]}; echo ok`, proves: [], runs: [s] }
  ]),
  { text: `${STEPS.types} && ${STEPS.unit}`, proves: ['types', 'unit'], runs: ['types', 'unit'], parts: [STEPS.types, STEPS.unit] },
  { text: `git stash && ${STEPS.unit} && git stash pop`, proves: [], runs: ['unit'] },
  { text: `${STEPS.unit} tests/a.test.ts`, proves: [], runs: ['unit'], parts: [`${STEPS.unit} tests/a.test.ts`] },
  { text: 'npx jest', proves: [], runs: ['unit'], parts: ['npx jest'] },
  { text: `cd ../main && ${STEPS.unit}`, proves: [], runs: [] },
  // Scripts of package.json that say nothing by their end, and one in a folder that git ignores.
  { text: 'npm run lint', proves: [], runs: ['types'] },
  { text: 'npm run lint:all', proves: [], runs: ['types'] },
  { text: `cd tmp/clone && ${STEPS.unit}`, proves: [], runs: ['unit'] },
  { text: `${STEPS.unit} --root tmp/clone`, proves: [], runs: ['unit'] },
  { text: 'sed -i s/a/b/ src/a.ts', proves: [], runs: [] },
  { text: 'git commit -am wip', proves: [], runs: [] }
]

async function day(seed: number): Promise<{ greens: number; tested: number }> {
  const r = seeded(seed)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)] as T
  let clock = 1000
  const tick = (): number => (clock += 1 + Math.floor(r() * 5))

  // The world.
  let code = 0
  let codes = 0
  const edit = (): void => void (code = r() < 0.25 ? Math.floor(r() * (codes + 1)) : ++codes)
  /** For each step the codes that a whole, good run of it was on from its beginning to its end. */
  const proven = new Map<StepName, Set<number>>(all.map((s) => [s, new Set()]))
  const tickedOn = new Map<string, number>()
  /** The same for each whole line. */
  const provenLines = new Map<string, Set<number>>(LINES.map((l) => [l.text, new Set()]))
  /** Runs that failed and that the app was told of whole, and good ones: which commands, on which code, in which order. */
  const failures: Array<{ parts: string[]; code: number; n: number; isSeen: boolean }> = []
  const successes: Array<{ parts: string[]; code: number; n: number }> = []

  // The app.
  let events: TdEvent[] = []
  let isBlind = false
  const append = async (_id: string, e: TdEvent): Promise<void> => void events.push(tdEventSchema.parse(JSON.parse(JSON.stringify(e))))
  const start = () => {
    const watch = createCodeWatch({
      ticket: async () => ({ worktreePath: FOLDER }),
      append,
      now: () => clock,
      places: { readText: async (path) => (path === `${FOLDER}/package.json` ? PACKAGE : undefined), isIgnored: async (_folder, paths) => paths.some((p) => p.startsWith('tmp/')) },
      fingerprint: async () => (isBlind ? { problem: 'failed' } : { tree: `code-${code}` })
    })
    return { watch, handle: createEventHandler({ store: { appendEvent: append } as unknown as TicketStore, sessions: { followSession: async () => undefined }, codeWatch: watch }) }
  }
  let app = start()
  let look: CodeLook | undefined
  let plan: TestPlan | null = null
  let ticks: Tick[] = []
  let isAlive = true
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 40; i++) await Promise.resolve()
    await new Promise((done) => setImmediate(done))
  }
  /** Some events are lost on the way. */
  const send = async (name: string, body: Record<string, unknown>): Promise<boolean> => {
    if (r() < 0.02) return false
    const e = parseHookEvent(name, { session_id: 's', cwd: FOLDER, ...body }, tick())
    if (e) await app.handle(e, 'T')
    return true
  }
  /** When the log last told of an edit: a look from before it says nothing any more. */
  let editedAt = 0
  let greens = 0
  let tested = 0
  const check = (): void => {
    const t = judgeTesting({ events, plan, ticks, look, isAlive, folder: FOLDER })
    // What the look says is what the app can know: a change since then is seen by the next one.
    const seenCode = look?.tree === undefined ? undefined : Number(look.tree.slice(5))
    for (const s of t.steps) {
      if (s.state === 'ticked' && tickedOn.get(s.key) !== seenCode) throw new Error(`Seed ${seed}: a tick for another code`)
      if (s.state !== 'passed') continue
      greens++
      if ((look?.at ?? 0) < editedAt) throw new Error(`Seed ${seed}: green by a look from before an edit`)
      const names = all.filter((n) => (plan && plan.steps.length > 0 ? s.command === STEPS[n] : LINES.some((l) => l.text === s.command && l.proves.includes(n))))
      const isLine = names.length === 0 && seenCode !== undefined && provenLines.get(s.command ?? '')?.has(seenCode)
      if (!isLine && (names.length === 0 || seenCode === undefined || !names.every((n) => proven.get(n)?.has(seenCode)))) throw new Error(`Seed ${seed}: "${s.command}" is green, and never ran whole on this code`)
    }
    // The line "What the app saw" is asked about the same runs (saw.ts): it never says the opposite of the tab.
    const isPassed = t.tests.is === 'passed'
    const isTestStep = (s: { command?: string }): boolean => /vitest|jest/.test(s.command ?? '')
    if (isPassed && t.steps.some((s) => s.state === 'failed' && isTestStep(s) && plan && plan.steps.length > 0)) throw new Error(`Seed ${seed}: the tests passed, and one of the plan failed`)
    if (isPassed && t.overall === 'failing' && t.steps.every((s) => s.state !== 'failed' || isTestStep(s))) throw new Error(`Seed ${seed}: the tests passed, and the tab says that they fail`)
    if (t.overall === 'tested' && t.tests.is.startsWith('failed')) throw new Error(`Seed ${seed}: tested, and the last run of the tests failed`)
    // The head is never better than the line. A plan without a test can be done where the app saw none.
    if (t.overall === 'tested' && t.tests.is !== 'passed' && (plan?.steps.some(isTestStep) || t.tests.is !== 'none')) throw new Error(`Seed ${seed}: tested, and of the tests it is said: ${t.tests.is}`)
    if (isPassed) {
      const last = Math.max(...successes.filter((x) => x.code === seenCode && x.parts.some((p) => /vitest|jest/.test(p))).map((x) => x.n))
      if (failures.some((f) => f.code === seenCode && f.n > last && f.parts.some((p) => /vitest|jest/.test(p)))) throw new Error(`Seed ${seed}: the tests passed, and failed on this very code after that`)
    }
    if (['passed', 'part', 'failed'].includes(t.tests.is) && (look?.at ?? 0) < editedAt) throw new Error(`Seed ${seed}: said of this code by a look from before an edit`)
    if (isPassed && ![...proven].some(([s, codes]) => isTest(s) && seenCode !== undefined && codes.has(seenCode)) && !LINES.some((l) => l.parts && l.runs.some(isTest) && seenCode !== undefined && provenLines.get(l.text)?.has(seenCode))) throw new Error(`Seed ${seed}: the tests passed, and none ran whole on this code`)
    // Of a good run the app may never have heard, and of one that it could not look at it does not say that there was none.
    if (t.tests.is === 'none' && failures.some((x) => x.isSeen && x.parts.some((p) => /vitest|jest/.test(p)) && seenCode === x.code)) throw new Error(`Seed ${seed}: no test on this code, and one ran`)
    if (t.overall === 'tested') {
      tested++
      if (!plan || t.steps.some((s) => s.state !== 'passed' && s.state !== 'ticked')) throw new Error(`Seed ${seed}: tested with a step left`)
      const planned = plan.steps.map((s) => s.command)
      for (const f of failures.filter((f) => f.code === seenCode)) {
        const isOver = (part: string): boolean => planned.includes(part) || successes.some((x) => x.n > f.n && x.code === f.code && x.parts.some((p) => part === p || part.startsWith(`${p} `)))
        if (!f.parts.every(isOver)) throw new Error(`Seed ${seed}: tested, and "${f.parts.join(' && ')}" failed on this code`)
      }
    }
  }

  let n = 0
  for (let step = 0; step < 60; step++) {
    const dice = r()
    if (dice < 0.5) {
      const line = pick(LINES)
      const id = `u${++n}`
      const call = { tool_name: 'Bash', tool_use_id: id, tool_input: { command: line.text } }
      const isToldBefore = await send('PreToolUse', call)
      check()
      const from = code
      let isSame = true
      const change = (): void => {
        edit()
        // An edit can bring back what was there: then nothing has changed.
        isSame = code === from
      }
      if (line.text.startsWith('git stash')) isSame = false
      if (line.text.startsWith('sed')) change()
      if (r() < 0.12) change()
      const failing = line.runs.filter(() => r() < 0.2)
      const isNoTest = r() < 0.1
      const outcome = pick(['end', 'end', 'end', 'end', 'end', 'end', 'cut', 'background', 'esc', 'lost'] as const)
      // The end that the shell gives: behind a pipe, `;` or `||` it is not that of the check.
      const isHidden = / \| |; |\|\| /.test(line.text)
      const output = line.runs.some(isTest) ? (isNoTest ? 'No test files found' : vitest(failing.some(isTest) ? 1 : 0, 9)) : 'done'
      if (outcome === 'end') {
        const isBad = failing.length > 0 && !isHidden
        if (!isBad && failing.length === 0 && isSame && code === from) for (const s of line.proves) if (!isTest(s) || !isNoTest) proven.get(s)?.add(code)
        const isWhole = isSame && code === from
        if (!isBad && failing.length === 0 && isWhole && !isNoTest && line.parts) {
          provenLines.get(line.text)?.add(code)
          successes.push({ parts: line.parts, code, n })
        }
        if (isBad) {
          const isTold = await send('PostToolUseFailure', { ...call, error: `Exit code 1\n${output}` })
          // One that found no test to run is no failure, when it stands alone.
          const isNone = isNoTest && line.runs.some(isTest) && line.parts?.length === 1
          if (isToldBefore && isTold && isWhole && line.parts && !isNone) failures.push({ parts: line.parts, code, n, isSeen: !isBlind })
        } else await send('PostToolUse', { ...call, tool_response: { stdout: output, stderr: '', interrupted: false } })
      } else if (outcome === 'cut') await send('PostToolUse', { ...call, tool_response: { stdout: output, stderr: '', interrupted: true } })
      else if (outcome === 'background') await send('PostToolUse', { ...call, tool_response: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b' } })
      else if (outcome === 'esc') await send('Interrupt', {})
      // Sometimes the next thing happens before the look at the end is over.
      if (r() < 0.8) await settle()
    } else if (dice < 0.62) {
      // The user, in an editor: no event tells of it.
      edit()
      look = undefined
    } else if (dice < 0.72) {
      const id = `u${++n}`
      const call = { tool_name: 'Edit', tool_use_id: id, tool_input: { file_path: `${FOLDER}/src/a.ts` } }
      await send('PreToolUse', call)
      edit()
      if (await send('PostToolUse', { ...call, tool_response: {} })) editedAt = clock
      else look = undefined
    } else if (dice < 0.82) {
      const steps = all.filter(() => r() < 0.6).map((s) => ({ name: s, command: STEPS[s], ...(r() < 0.3 && { saysPassed: true as const }) }))
      plan = nextPlan(plan, [...steps, ...(r() < 0.3 ? [{ name: 'Look at it', how: 'x' }] : [])], tick(), FOLDER)
    } else if (dice < 0.88 && plan) {
      const byHand = plan.steps.find((s) => s.command === undefined)
      if (byHand) {
        const key = stepKey(byHand)
        ticks = [{ key, at: tick(), tree: `code-${code}` }]
        tickedOn.set(key, code)
      }
    } else if (dice < 0.93) {
      // The app is closed and opened again: what it knows is what it has written down.
      app = start()
      look = undefined
      isAlive = r() < 0.9
      if (r() < 0.5) await send('SessionEnd', { reason: 'other' })
    } else isBlind = r() < 0.3
    if (r() < 0.7) {
      tick()
      look = await app.watch.look('T')
    }
    check()
    events = [...events]
  }
  return { greens, tested }
}

describe('random days', () => {
  it('are never green without a whole run on this very code, and green often enough to mean it', async () => {
    let greens = 0
    let tested = 0
    for (let seed = 1; seed <= SEEDS; seed++) {
      const d = await day(seed)
      greens += d.greens
      tested += d.tested
    }
    expect(greens).toBeGreaterThan(SEEDS * 3)
    expect(tested).toBeGreaterThan(SEEDS / 15)
    // Much longer than it takes alone: beside all other tests on a busy Mac it needs that.
  }, 120_000 + SEEDS * 50)
})
