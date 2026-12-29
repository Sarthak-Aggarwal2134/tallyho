import { describe, expect, it } from 'vitest'
import { OLD_TOOL_PREFIX } from '../../../src/shared/oldNames'
import { judgeTesting, type StepState, type Testing, type TestingFacts } from '../../../src/shared/testing/judge'
import { nextPlan, stepKey, type PlanStep } from '../../../src/shared/testing/plan'
import type { TdEvent } from '../../../src/shared/events'
import { withShortInput } from '../../../src/main/store/shortInput'
import { APP_TOOL_PREFIX } from '../../../src/shared/watcherTools'
import { cpuMs } from '../cpuTime'
import { createLog, FAILS, FOLDER, PASSES, type RunOptions } from './log'

const TESTS = 'npx vitest run'
const planOf = (...steps: PlanStep[]) => ({ steps, updatedAt: 1 })
const UNIT = planOf({ name: 'Unit', command: TESTS })
type Log = ReturnType<typeof createLog>
const judge = (log: Log, o: Partial<TestingFacts> = {}): Testing =>
  judgeTesting({ events: log.events, plan: UNIT, ticks: [], look: { at: log.now() + 1, tree: 'A' }, isAlive: true, folder: FOLDER, ...o })
const stepOf = (t: Testing, i = 0) => {
  const s = t.steps[i]
  if (!s) throw new Error('No step')
  return s
}

describe('one run of a step', () => {
  // What the plan says, what ran, how, and what the step is then.
  const table: Array<[string, string, string, RunOptions, StepState]> = [
    ['a clean run', TESTS, TESTS, {}, 'passed'],
    ['the same with its errors in the output', TESTS, `${TESTS} 2>&1`, {}, 'passed'],
    ['after going to the folder', TESTS, `cd ${FOLDER} && ${TESTS}`, {}, 'passed'],
    ['with another check in the same line', TESTS, `npm run lint && ${TESTS}`, {}, 'passed'],
    ['two test commands that both say it', TESTS, `${TESTS} && npx jest`, { output: `${PASSES}Tests:       3 passed, 3 total\n` }, 'unclear'],
    ['two test commands, the first of which says it twice', 'npm test', 'npm test && npm run e2e', { output: `${PASSES}${PASSES}nothing to do` }, 'unclear'],
    ['a plan with two in one line', 'npm test && npm run e2e', 'npm test && npm run e2e', { output: PASSES + PASSES }, 'unclear'],
    ['types without a number', 'npm run typecheck', 'npm run typecheck', { output: '' }, 'passed'],
    ['a build', 'npm run build', 'npm run build', { output: 'built' }, 'passed'],
    ['in a folder of the plan', 'cd packages/a && npm test', 'cd packages/a && npm test', { dir: 'packages/a' }, 'passed'],
    ['the end counts a failed test, though it went well', TESTS, TESTS, { output: FAILS }, 'failed'],
    ['ended with an error', TESTS, TESTS, { error: `Exit code 1\n${FAILS}` }, 'failed'],
    ['types with an error', 'npm run typecheck', 'npm run typecheck', { error: 'Exit code 2\nsrc/a.ts(1,1): error' }, 'failed'],
    ['ended with an error in an older log', TESTS, TESTS, { error: 'Exit code 1', isOld: true }, 'failed'],
    ['a pipe', TESTS, `${TESTS} | tail -5`, {}, 'unclear'],
    ['a pipe that prints a failure', TESTS, `${TESTS} | tail -5`, { output: FAILS }, 'unclear'],
    ['a semicolon', TESTS, `${TESTS}; echo done`, {}, 'unclear'],
    ['|| true', TESTS, `${TESTS} || true`, {}, 'unclear'],
    ['an ampersand', TESTS, `${TESTS} &`, {}, 'unclear'],
    ['another code while it ran', TESTS, `git stash && ${TESTS} && git stash pop`, {}, 'unclear'],
    ['one command of several failed', TESTS, `npm run lint && ${TESTS}`, { error: 'Exit code 1\n3 problems' }, 'unclear'],
    ['two test commands and one number', TESTS, `${TESTS} && npx jest`, {}, 'unclear'],
    ['sent to the background', TESTS, TESTS, { input: { run_in_background: true }, response: { backgroundTaskId: 'b1' }, output: '' }, 'unclear'],
    ['moved to the background after a time', TESTS, TESTS, { response: { backgroundTaskId: 'b1' } }, 'unclear'],
    ['moved there by Claude Code itself', TESTS, TESTS, { response: { assistantAutoBackgrounded: true } }, 'unclear'],
    ['cut off', TESTS, TESTS, { response: { interrupted: true } }, 'unclear'],
    ['over its time', TESTS, TESTS, { response: { timedOutAfterMs: 120000 } }, 'unclear'],
    ['over its time, as an error', TESTS, TESTS, { error: 'Command timed out after 2m 0s' }, 'unclear'],
    ['stopped by a signal', TESTS, TESTS, { error: 'Exit code 143' }, 'unclear'],
    ['an end that Claude Code explains', TESTS, TESTS, { response: { returnCodeInterpretation: 'No matches found' } }, 'unclear'],
    ['an answer of a shape nobody knows', TESTS, TESTS, { response: { interrupted: undefined } }, 'unclear'],
    ['an answer that is only a text, as of a call that failed', TESTS, TESTS, { response: 'text' as never }, 'unclear'],
    ['an answer that is missing', TESTS, TESTS, { response: null }, 'unclear'],
    ['not allowed to run', TESTS, TESTS, { error: 'Permission to use Bash has been denied.' }, 'unclear'],
    ['no test found', TESTS, TESTS, { output: 'No test files found, exiting with code 0' }, 'unclear'],
    ['only tests that are left out', TESTS, TESTS, { output: ' Test Files  1 skipped (1)\n      Tests  2 skipped (2)' }, 'unclear'],
    ['an end that is cut away', TESTS, TESTS, { output: 'x'.repeat(30_000) }, 'unclear'],
    ['a runner without known numbers', 'npm test', 'npm test', { output: '12 passing (30ms)' }, 'unclear'],
    ['a program that nobody knows', './check.sh', './check.sh', { output: PASSES }, 'unclear'],
    ['another folder', TESTS, TESTS, { dir: undefined }, 'unclear'],
    ['another folder, by the line', TESTS, `cd ../main && ${TESTS}`, { dir: undefined }, 'unclear'],
    ['another part of the folder', TESTS, TESTS, { dir: 'packages/a' }, 'unclear'],
    ['a plan that leads out of the folder', `cd ../main && ${TESTS}`, `cd ../main && ${TESTS}`, { dir: undefined }, 'unclear'],
    ['a plan with a pipe', `${TESTS} | tail`, `${TESTS} | tail`, {}, 'unclear'],
    ['a plan with a pipe, and a run without one', `${TESTS} | tail`, TESTS, {}, 'waiting'],
    ['no look before', TESTS, TESTS, { before: undefined }, 'unclear'],
    ['no look after', TESTS, TESTS, { after: undefined }, 'unclear'],
    ['a log of an older version', TESTS, TESTS, { isOld: true }, 'unclear'],
    ['the code changed meanwhile', TESTS, TESTS, { after: 'B' }, 'old'],
    ['another code since', TESTS, TESTS, { before: 'B', after: 'B' }, 'old'],
    ['one file of the tests', TESTS, `${TESTS} tests/a.test.ts`, {}, 'waiting'],
    ['other options', `${TESTS} --project node`, `${TESTS} --project renderer`, {}, 'waiting'],
    ['a variable that changes nothing before it', TESTS, `CI=1 NODE_ENV=test FORCE_COLOR=0 NO_COLOR=1 ${TESTS}`, {}, 'passed'],
    ['the same in the plan', `CI=true ${TESTS}`, TESTS, {}, 'passed'],
    ['a variable before it', TESTS, `SKIP=1 ${TESTS}`, {}, 'waiting'],
    ['a script that hides how it ended', 'npm run lint', 'npm run lint', { output: '', facts: { script: 'doubted', doubt: 'joined' } }, 'unclear'],
    ['the same when it ended with an error', 'npm run lint', 'npm run lint', { error: 'Exit code 1', facts: { script: 'doubted', doubt: 'joined' } }, 'failed'],
    ['a script that nobody has read', 'npm run lint', 'npm run lint', { output: '', facts: { script: undefined } }, 'unclear'],
    ['a build whose script runs tests, and no number', 'npm run build', 'npm run build', { output: 'built', facts: { isTest: true } }, 'unclear'],
    ['a build whose script runs tests, with a number', 'npm run build', 'npm run build', { facts: { isTest: true } }, 'passed'],
    ['errors in the output of a script that ends well', 'npm run lint', 'npm run lint', { output: '✖ 3 problems (3 errors, 0 warnings)' }, 'unclear'],
    ['warnings alone', 'npm run lint', 'npm run lint', { output: '✖ 3 problems (0 errors, 3 warnings)' }, 'passed'],
    ['a program that runs the scripts of others, which nobody reads', 'npx turbo run build', 'npx turbo run build', { output: 'Tasks: 3 successful, 3 total' }, 'unclear'],
    ['the same with tests and a number', 'nx test', 'nx test', {}, 'unclear'],
    ['the same when it failed', 'turbo lint', 'turbo lint', { error: 'Exit code 1' }, 'failed'],
    ['nothing to be done', 'make build', 'make build', { output: "make: `build' is up to date." }, 'unclear'],
    ['only the beginning of a long output', 'npm run build', 'npm run build', { output: 'x', response: { persistedOutputPath: '/x' } }, 'unclear'],
    ['a test that prints the word error', TESTS, TESTS, { output: `error: this one is wanted\n${PASSES}` }, 'passed'],
    ['a place that git ignores, named by a flag', `${TESTS} --root tmp/clone`, `${TESTS} --root tmp/clone`, { before: undefined, facts: { doubt: 'ignored' } }, 'unclear'],
    ['the same when it failed', `${TESTS} --root tmp/clone`, `${TESTS} --root tmp/clone`, { error: 'Exit code 1', before: undefined, facts: { doubt: 'ignored' } }, 'unclear'],
    ['too much to look at', TESTS, TESTS, { before: undefined, facts: { doubt: 'big' } }, 'unclear'],
    ['too much to look at, and it failed', TESTS, TESTS, { error: 'Exit code 1', before: undefined, facts: { doubt: 'big' } }, 'failed'],
    ['still running', TESTS, TESTS, { isOpen: true }, 'running']
  ]
  it.each(table)('%s', (_name, command, ran, how, state) => {
    const log = createLog()
    log.run(ran, how)
    expect(stepOf(judge(log, { plan: planOf({ name: 'Step', command }) })).state).toBe(state)
  })

  it('stands under the step when it was only a part of it, and turns it red when that part fails on the same code', () => {
    const log = createLog()
    log.run(TESTS)
    log.run(`${TESTS} tests/a.test.ts`, { output: PASSES })
    expect(stepOf(judge(log))).toMatchObject({ state: 'passed', parts: [{ state: 'passed' }] })
    log.run(`${TESTS} tests/b.test.ts`, { error: `Exit code 1\n${FAILS}`, before: 'B', after: 'B' })
    expect(stepOf(judge(log)).state).toBe('passed')
    log.run(`${TESTS} tests/b.test.ts`, { error: `Exit code 1\n${FAILS}` })
    expect(stepOf(judge(log)).state).toBe('failed')
  })

  it('says how many were skipped, and that most were', () => {
    const log = createLog()
    log.run(TESTS, { output: '      Tests  12 passed | 3 skipped (15)' })
    expect(stepOf(judge(log))).toMatchObject({ state: 'passed', why: '12 passed, 3 skipped' })
    log.run(TESTS, { output: '      Tests  1 passed | 211 skipped (212)' })
    expect(stepOf(judge(log))).toMatchObject({ state: 'passed', why: '1 passed, 211 skipped, so most of them did not run' })
  })

  it('that passed on this code is still passed when it ran on other code since, and this one is back', () => {
    for (const since of [{ error: `Exit code 1\n${FAILS}`, before: 'B', after: 'B' }, { before: 'B', after: 'B' }, { before: 'B', after: 'A' }]) {
      const log = createLog()
      log.run(TESTS)
      log.run(TESTS, since)
      expect(judge(log)).toMatchObject({ overall: 'tested', steps: [{ state: 'passed' }], tests: { is: 'passed' } })
      expect(judge(log, { plan: null }).steps).toMatchObject([{ state: 'passed' }])
      // One of which nobody knows the code can be of this one.
      log.run(TESTS, { error: `Exit code 1\n${FAILS}`, before: undefined, after: undefined })
      expect(judge(log)).toMatchObject({ overall: 'failing', tests: { is: 'failed-last' } })
    }
  })
  it('goes by the last run, also when that one says nothing', () => {
    const log = createLog()
    log.run(TESTS)
    log.run(`${TESTS} | tail`)
    expect(stepOf(judge(log)).state).toBe('unclear')
    log.run(TESTS)
    expect(stepOf(judge(log)).state).toBe('passed')
    log.run(TESTS, { error: 'Exit code 1' })
    expect(stepOf(judge(log)).state).toBe('failed')
  })
})

describe('what is known of a run that proves nothing', () => {
  const HEREDOC = "python3 - <<'E'\nopen('shop/a.py', 'w').write('x')\nE\n"
  const Q = '18 passed in 0.31s\n'
  /** The last run of a step, in the two pieces that the tab puts together. */
  const said = (command: string, o: RunOptions = {}, more: Partial<TestingFacts> = {}) => {
    const log = createLog()
    log.run(command, o)
    const { state, known, why } = judge(log, { plan: null, ...more }).steps[0]!.run!
    return [state, known, why]
  }
  const TAIL = 'How it ended was hidden by "| tail".'
  const CUT = 'A failure can have been cut away.'
  it('are its numbers, and what hid its end', () => {
    expect(said(`${TESTS} | tee all.txt`)).toEqual(['unclear', '12 passed, by what it printed.', 'How it ended was hidden by "| tee".'])
    // What a pipe has left is said as that, and no word of a failure is no hint that there was none.
    expect(said(`${TESTS} | tail -5`)).toEqual(['unclear', `What was left of its output says 12 passed. ${CUT}`, TAIL])
    expect(said(`${TESTS} | grep Tests | cat`)).toEqual(['unclear', `What was left of its output says 12 passed. ${CUT}`, 'How it ended was hidden by "| grep".'])
    expect(said(`${TESTS} | tail -5`, { output: FAILS })).toEqual(['unclear', 'What was left of its output says 1 failed, 11 passed.', TAIL])
    expect(said(`${TESTS} | tail -5`, { output: 'ok' })).toEqual(['unclear', undefined, 'How it ended was hidden by "| tail".'])
  })
  it.each([
    // As it often is: something is written first, and then tested. The program that wrote it could have printed the numbers too.
    [`${HEREDOC}.venv/bin/pytest tests/a_test.py -q 2>&1 | tail -1`, `What was left of the output of the line says 18 passed. ${CUT}`],
    ['cat before.txt; pytest tests/a.py | tee now.txt', 'The line printed: 18 passed.'],
    ['cat before.txt; pytest tests/a.py -q > now.txt 2>&1', 'The line printed: 18 passed.'],
    ['pytest tests/a.py -q > now.txt; cat before.txt', 'The line printed: 18 passed.'],
    ['for i in 1 2 3; do pytest tests/a.py; done', 'The line printed: 18 passed.'],
    ['npm run build; pytest tests/a.py', 'The line printed: 18 passed.'],
    ['echo "3 passed in 1.0s"; pytest tests/a.py', 'The line printed: 18 passed.'],
    // Nothing else in these prints numbers.
    ['source .env; cp a b; pytest tests/a.py; echo done', '18 passed, by what it printed.'],
    ['npx tsc --noEmit; pytest tests/a.py', '18 passed, by what it printed.'],
    ['(cd web; pytest tests/a.py) 2>&1 | tail -3', `What was left of its output says 18 passed. ${CUT}`],
    ['{ pytest tests/a.py; echo done; } | tail -3', `What was left of its output says 18 passed. ${CUT}`]
  ])('are said to be its own only where nothing else in the line can have printed them: %s', (command, known) => {
    const log = createLog()
    log.run(command, { output: Q })
    expect(judge(log, { plan: null }).steps.find((s) => s.name.startsWith('pytest'))?.run?.known).toBe(known)
  })
  it('and that the line ended with an error, at each of its checks', () => {
    const log = createLog()
    log.run('npx tsc --noEmit; npx eslint .', { error: 'Exit code 1\nx' })
    expect(judge(log, { plan: null }).steps.map((s) => [s.name, s.run?.known, s.tellsFailure])).toEqual([['npx tsc --noEmit', 'The line ended with an error.', true], ['npx eslint .', 'The line ended with an error.', true]])
    const both = createLog()
    both.run('pytest tests/a.py; npx eslint .', { error: `Exit code 1\n${Q}` })
    expect(judge(both, { plan: null }).steps[0]!.run!.known).toBe('18 passed, by what it printed. The line ended with an error.')
    // And what a check that is no test has printed of an error, though its end was hidden.
    const hidden = createLog()
    hidden.run('npx tsc --noEmit | head -3', { output: 'src/a.ts(1,1): error TS2322: no' })
    expect(judge(hidden, { plan: null }).steps).toMatchObject([{ state: 'unclear', tellsFailure: true, run: { known: 'Its output tells of an error.' } }])
  })
  it('also when it was cut off, ran elsewhere, or on code that has changed since', () => {
    expect(said(TESTS, { response: { interrupted: true } })).toEqual(['unclear', '12 passed, by what it printed.', 'It was stopped before its end.'])
    expect(said(TESTS, { dir: undefined })).toEqual(['unclear', '12 passed, by what it printed.', 'It ran in another folder.'])
    expect(said(TESTS, {}, { look: { at: 1e9, tree: 'B' } })).toEqual(['old', '12 passed, by what it printed.', 'The code changed since.'])
  })
  it('and not what the reason says already, nor the numbers of another command', () => {
    expect(said(TESTS)).toEqual(['passed', undefined, '12 passed'])
    expect(said(TESTS, { error: `Exit code 1\n${FAILS}` })).toEqual(['failed', undefined, '1 failed, 11 passed'])
    const log = createLog()
    log.run(TESTS)
    Object.assign(log.events.find((e) => e.kind === 'tool-end') ?? {}, { isOther: true })
    expect(judge(log, { plan: null }).steps[0]!.run!.known).toBeUndefined()
  })
  it('of two test commands in one line it says that nobody knows whose they are', () => {
    expect(said(`${TESTS} tests/a.test.ts; ${TESTS} tests/b.test.ts | tail`)).toEqual(['unclear', `What was left of the output of the line says 12 passed. ${CUT}`, 'More than one test command stands in the line, and nobody can say which of them the numbers belong to.'])
  })
})

describe('what was tested, without a plan', () => {
  const [A, B] = ['pytest tests/unit/test_a.py', 'pytest tests/unit/test_b.py']
  const Q = (n: number, failed = 0): string => `${failed ? `${failed} failed, ` : ''}${n} passed in 0.31s\n`
  const oneOff = (n: number, test: string): string => `python3 - <<'E'\nopen('shop/a.py', 'w').write('${n}')\nE\n.venv/bin/${test} -q 2>&1 | tail -1`
  const RED = { error: `Exit code 1\n${Q(17, 1)}` }
  const free = (log: Log, o: Partial<TestingFacts> = {}) => judge(log, { plan: null, ...o })
  const shown = (t: Testing) => t.steps.map((s) => [s.name, s.state])

  it('is one entry for each thing, with its runs, the last one first, whatever stood around it', () => {
    const log = createLog()
    log.run(oneOff(1, A), { output: Q(16) })
    log.run(oneOff(2, B), { output: Q(5) })
    log.run(oneOff(3, A), { output: Q(17, 1) })
    log.run(oneOff(4, A), { output: Q(18), agentId: 'h1' })
    const t = free(log)
    // The one that was tested last stands first.
    expect(shown(t)).toEqual([[A, 'unclear'], [B, 'unclear']])
    const left = (what: string): string => `What was left of the output of the line says ${what}.`
    const cut = ' A failure can have been cut away.'
    expect(t.steps[0]!.run).toMatchObject({ known: left('18 passed') + cut, why: 'How it ended was hidden by "| tail".', agentId: 'h1' })
    expect(t.steps[0]!.runs.map((r) => r.known)).toEqual([left('18 passed') + cut, left('1 failed, 17 passed'), left('16 passed') + cut])
    // No pass has come after the one in the middle, so it is told beside the last one.
    expect(t.steps[0]!.also?.known).toBe(left('1 failed, 17 passed'))
    expect(t.overall).toBe('unclear')
  })
  it('has types, lint and a build in the same way, and each check of a line by itself', () => {
    const log = createLog()
    log.run('npx tsc --noEmit && npm run lint && npx vitest run --reporter=dot', { output: PASSES })
    log.run('npm run build 2>&1 | tail -3', { output: 'built' })
    const t = free(log)
    expect(shown(t)).toEqual([['npm run build', 'unclear'], ['npx tsc --noEmit', 'passed'], ['npm run lint', 'passed'], ['npx vitest run', 'passed']])
    // The numbers are those of the tests alone.
    expect(t.steps.map((s) => s.why)).toEqual(['How it ended was hidden by "| tail".', 'Ended without an error', 'Ended without an error', '12 passed'])
  })
  it('gives two test commands of one line the doubt that they have today', () => {
    const log = createLog()
    log.run(`${A}; ${B} | tail -1`, { output: Q(18) })
    const t = free(log)
    expect(shown(t)).toEqual([[A, 'unclear'], [B, 'unclear']])
    for (const s of t.steps) expect(s.run).toMatchObject({ known: 'What was left of the output of the line says 18 passed. A failure can have been cut away.', why: expect.stringContaining('nobody can say which') as string })
    log.run('npx tsc --noEmit | tail -3; npm test', { output: PASSES })
    expect(free(log).steps.slice(0, 2).map((s) => [s.name, s.run?.known, s.why])).toEqual([['npx tsc --noEmit', undefined, 'How it ended was hidden by "| tail".'], ['npm test', '12 passed, by what it printed.', 'Something else ran in the same line, and could have changed the code.']])
  })
  it('keeps a failure in sight when a later run of the same says nothing', () => {
    const log = createLog()
    log.run(A, RED)
    log.run(`${A} | tail -1`, { output: Q(18) })
    const t = free(log)
    expect(t).toMatchObject({ overall: 'failing', count: { failed: 1 }, steps: [{ name: A, state: 'failed', why: '1 failed, 17 passed', last: { state: 'unclear', known: 'What was left of its output says 18 passed. A failure can have been cut away.' } }] })
    // Nor does one that was stopped take it back. Where nobody knows which code failed, the last run has the word, and the failure is told beside it.
    for (const [seen, state, more, overall] of [[{}, 'failed', { last: { state: 'unclear' } }, 'failing'], [{ before: undefined }, 'unclear', { also: { state: 'failed' } }, 'unclear']] as const) {
      const cut = createLog()
      cut.run(A, { ...RED, ...seen })
      cut.run(A, { response: { interrupted: true } })
      expect(free(cut)).toMatchObject({ overall, steps: [{ state, ...more }] })
      cut.run(A, { isOpen: true })
      expect(free(cut)).toMatchObject({ overall: 'testing', steps: [{ state: 'running', also: { state: 'failed' } }] })
    }
    // A pass of it on this code takes it back.
    log.run(A, { output: Q(18) })
    expect(free(log)).toMatchObject({ overall: 'partly', steps: [{ state: 'passed', why: '18 passed' }] })
    expect(free(log).steps[0]!.also).toBeUndefined()
  })
  it('tells of the newest of several failures', () => {
    const log = createLog()
    for (const [command, failed] of [[`${A} --no-header`, 1], [A, 2], [`${A} --no-header`, 3]] as const) log.run(command, { error: `Exit code 1\n${Q(15, failed)}` })
    const [entry, ...more] = free(log).steps
    expect(more).toEqual([])
    expect([entry?.why, entry?.also]).toEqual(['3 failed, 15 passed', undefined])
  })
  it('keeps one in sight that ran here, when the same runs in the worktree of a helper', () => {
    const log = createLog()
    log.run(A, RED)
    log.run(A, { output: Q(18), dir: undefined, before: undefined, facts: { doubt: 'helperTree' }, agentId: 'h1' })
    const t = free(log)
    expect(t.overall).toBe('failing')
    expect(t.steps.map((s) => [s.name, s.note, s.state])).toEqual([[A, undefined, 'failed'], [A, 'in another worktree', 'unclear']])
  })
  it('is never green over a doubt that stands, and says which one', () => {
    const log = createLog()
    // For the judge another flag is another command, so this one is not taken back.
    log.run(`${A} --no-header | tail -1`, { output: Q(18) })
    log.run(A, { output: Q(18) })
    const t = free(log)
    expect(t).toMatchObject({ overall: 'unclear', tests: { is: 'part' }, steps: [{ name: A, state: 'passed', also: { state: 'unclear' } }] })
  })
  it('goes by the last run where an older one is only out of date', () => {
    const log = createLog()
    log.run(A, { output: Q(18), before: 'B', after: 'B' })
    log.run(`${A} | tail -1`, { output: Q(18) })
    expect(free(log)).toMatchObject({ overall: 'unclear', steps: [{ state: 'unclear' }] })
  })
  it('tells two apart that have the same short command', () => {
    const log = createLog()
    log.run(`TZ=UTC ${A}`, { output: Q(18) })
    log.run(A, RED)
    log.run('cd web && npm test', { dir: 'web' })
    log.run('cd api && npm test', { dir: 'api' })
    log.run('pnpm --filter web test')
    // A variable that tells nothing apart is not named.
    log.run(`PYTHONPATH=. ${B}`, { output: Q(5) })
    expect(free(log).steps.map((s) => [s.name, s.note])).toEqual([[A, undefined], [B, undefined], ['pnpm test', 'of the package web'], ['npm test', 'in api'], ['npm test', 'in web'], [A, 'with TZ=UTC']])
  })
  it('never has two with the same words', () => {
    const files = (last: string): string => `npx vitest run ${Array.from({ length: 5 }, (_, i) => `src/features/orders/__tests__/part${i}.test.ts`).join(' ')} ${last}`
    const log = createLog()
    log.run(files('src/good.test.ts'))
    log.run(files('src/bad.test.ts'), { error: `Exit code 1\n${FAILS}` })
    for (const dir of ['shop', 'admin']) log.run(`cd ${dir} && pnpm --filter web test`, { dir })
    log.run('pnpm --filter web test')
    log.run('TZ=UTC pnpm --filter web test')
    // Alike as far as a name goes, and nothing in reach tells them apart.
    for (const end of ['a', 'b', 'c']) log.run(`npx vitest run -t "${'long '.repeat(40)}${end}"`)
    const words = free(log).steps.map((s) => [s.name, s.note])
    expect(new Set(words.map(String)).size).toBe(words.length)
    expect(words).toEqual([
      ['npx vitest run … src/bad.test.ts', undefined],
      ...[' (3)', ' (2)', ''].map((n) => [expect.stringMatching(/^npx vitest run -t "long .*…$/), n === '' ? undefined : `another one${n}`]),
      ['pnpm test', 'of the package web, with TZ=UTC'],
      ['pnpm test', 'of the package web'],
      ['pnpm test', 'of the package web, in admin'],
      ['pnpm test', 'of the package web, in shop'],
      ['npx vitest run … src/good.test.ts', undefined]
    ])
  })
  it('has them all, and a failure among many first', () => {
    const log = createLog()
    log.run('npm run lint', { error: 'Exit code 1' })
    for (let i = 0; i < 59; i++) log.run(`pytest tests/unit/test_${i}.py`, { output: Q(3) })
    const t = free(log)
    expect(t.steps).toHaveLength(60)
    expect(shown(t).slice(0, 2)).toEqual([['npm run lint', 'failed'], ['pytest tests/unit/test_58.py', 'passed']])
    expect(t).toMatchObject({ overall: 'failing', count: { failed: 1, passed: 59 } })
  })
  it('shows one that still runs, and one in the background as what it is', () => {
    const log = createLog()
    log.run(A, { output: Q(18) })
    log.run(B, { input: { run_in_background: true }, response: { backgroundTaskId: 'b1' }, output: '' })
    log.run(`${A} | tail -1`, { isOpen: true })
    expect(free(log)).toMatchObject({ overall: 'testing', steps: [{ name: A, state: 'running' }, { name: B, state: 'unclear', why: 'It ran in the background, so its end was not seen.' }] })
  })
  it('beside a plan is the same list, of what no step names', () => {
    const log = createLog()
    for (let i = 0; i < 3; i++) log.run(oneOff(i, A), { output: Q(18) })
    log.run(TESTS)
    expect(judge(log)).toMatchObject({ overall: 'tested', others: [{ name: A, state: 'unclear', runs: [{}, {}, {}] }] })
  })
})

it('what a program that nobody knows told of a failure is no news once it ended well by itself, as nothing else can ever be seen of it', () => {
  const log = createLog()
  const told = (): unknown => judge(log, { plan: null }).steps.map((s) => [s.name, s.state, s.tellsFailure, s.also?.known])
  log.run('./scripts/test.sh', { error: 'Exit code 1\nboom' })
  expect(told()).toEqual([['./scripts/test.sh', 'unclear', true, undefined]])
  // Behind a pipe it proves not even that.
  log.run('./scripts/test.sh | tail', { output: 'ok' })
  expect(told()).toEqual([['./scripts/test.sh', 'unclear', true, 'It ended with an error.']])
  log.run('./scripts/test.sh', { output: FAILS })
  expect(told()).toEqual([['./scripts/test.sh', 'unclear', true, undefined]])
  log.run('./scripts/test.sh', { output: 'ok' })
  expect(told()).toEqual([['./scripts/test.sh', 'unclear', undefined, undefined]])
})

describe('two folders are two', () => {
  const VITEST = { isTest: true as const, runs: 'vitest run' }
  const RED = { error: `Exit code 1\n${FAILS}` }
  const PRINTED = { output: FAILS }
  const free = (log: Log, o: Partial<TestingFacts> = {}) => judge(log, { plan: null, ...o })
  const shown = (t: Testing) => t.steps.map((s) => [s.name, s.note, s.state])
  // What ran elsewhere, how it ended, what passed at the root after it, and where the first one stands then. `dir` is what main writes (place.test.ts).
  it.each<[string, RunOptions, string, string | undefined]>([
    ['npm --prefix web test 2>&1 | tail -5', { ...PRINTED, facts: VITEST }, 'npm test', 'in web'],
    ['make -C web test | tail -5', PRINTED, 'make test', 'in web'],
    ['source .env && cd web && npx vitest run', RED, TESTS, 'in web'],
    [`${TESTS} && cd web && ${TESTS}`, RED, TESTS, 'in web'],
    [`(cd web && ${TESTS})`, RED, TESTS, 'in web'],
    [`cd web && ${TESTS}`, { ...RED, dir: 'web' }, TESTS, 'in web'],
    [`cd web && ${TESTS}`, { ...RED, isOld: true }, TESTS, 'in web'],
    [`cd "$WHERE" && ${TESTS}`, RED, TESTS, 'in a folder that the app cannot tell'],
    [`for d in web api; do cd $d; ${TESTS}; cd ..; done`, PRINTED, TESTS, 'in a folder that the app cannot tell']
  ])('a failure of "%s" is not taken back by a pass at the root', (bad, how, good, note) => {
    const log = createLog()
    log.run(bad, how)
    log.run(good, good === 'npm test' ? { facts: VITEST } : {})
    for (const plan of [null, planOf({ name: 'All', command: good })]) {
      const t = judge(log, { plan })
      // Not in the line, not in the head, and it stands on the page without a press.
      expect([t.tests.is, t.overall]).not.toContain('passed')
      expect(t.overall).not.toBe('tested')
      const its = (plan ? t.others : t.steps).find((s) => s.note === note)
      expect(its?.state).not.toBe('passed')
      expect([its?.run?.known, its?.why].join(' ')).toContain('1 failed')
    }
    expect(shown(free(log))).toContainEqual([good, undefined, 'passed'])
  })
  it('and a pass there takes it back, however the line went there', () => {
    for (const bad of [`npm --prefix web test | tail`, '(cd web && npm test)', 'cd web && npm test']) {
      const log = createLog()
      log.run(bad, { ...RED, facts: VITEST, ...(bad.startsWith('cd') && { dir: 'web' }) })
      log.run('npm --prefix web test', { dir: 'web', facts: VITEST })
      expect(free(log)).toMatchObject({ overall: 'partly', tests: { is: 'passed' }, steps: [{ name: 'npm test', note: 'in web', state: 'passed' }] })
    }
  })
  it('two worktrees of helpers are two entries when main says which, and where it does not, no pass covers the other', () => {
    const of = (agentId: string, place?: string): RunOptions => ({ dir: undefined, before: undefined, after: undefined, facts: { doubt: 'helperTree', ...(place !== undefined && { place }) }, agentId })
    const log = createLog()
    log.run(TESTS, { ...of('h1', '.claude/worktrees/agent-1'), ...RED })
    log.run(TESTS, of('h2', '.claude/worktrees/agent-2'))
    expect(free(log).steps.map((s) => [s.note, s.run?.known])).toEqual([['in the worktree agent-1', '1 failed, 11 passed, by what it printed.'], ['in the worktree agent-2', '12 passed, by what it printed.']])
    const older = createLog()
    older.run(TESTS, { ...of('h1'), ...RED })
    older.run(TESTS)
    expect(free(older).steps.map((s) => [s.note, s.state])).toEqual([['in another worktree', 'unclear'], [undefined, 'passed']])
  })
  it('a command that is not found in one folder does not take back what failed there, when another folder passes', () => {
    const log = createLog()
    log.run(`cd web && ${TESTS}`, { ...RED, dir: 'web' })
    log.run(`cd web && ${TESTS}`, { dir: 'web', error: 'Exit code 127\nsh: vitest: command not found' })
    log.run(TESTS)
    expect(free(log)).toMatchObject({ overall: 'failing', tests: { is: 'failed' } })
    // Its script is not there any more: nothing is left that could pass.
    const gone = createLog()
    gone.run('cd web && npm run e2e', { ...RED, dir: 'web' })
    gone.run('cd web && npm run e2e', { dir: 'web', error: 'Exit code 1\nnpm error Missing script: "e2e"' })
    gone.run(TESTS)
    expect(free(gone)).toMatchObject({ tests: { is: 'passed' } })
  })
})

it('a test behind a long file that its line writes is judged as any other, though the log has cut the line', () => {
  const run = (how: RunOptions): Testing => {
    const log = createLog()
    log.run(`python3 - <<'E'\n${'x = 1\n'.repeat(1000)}E\npytest tests/a.py -q`, how)
    return judge(log, { plan: null, events: log.events.map(withShortInput) })
  }
  const red = run({ error: 'Exit code 1\n3 failed, 15 passed in 0.31s\n' })
  expect(red).toMatchObject({ overall: 'unclear', tests: { is: 'unsure' }, steps: [{ name: 'pytest tests/a.py', tellsFailure: true, run: { known: 'The line printed: 3 failed, 15 passed.', why: 'Something else ran in the same line, and could have changed the code.' } }] })
  expect(run({ output: '18 passed in 0.31s\n' }).overall).toBe('unclear')
})

describe('the head is never better than the line below it', () => {
  const RED = { error: `Exit code 1\n${FAILS}` }
  const NOW = {}
  const BEFORE = { before: 'B', after: 'B' }
  const GONE = { error: 'Exit code 127\nsh: vitest: command not found' }
  const [TYPES, LINT, A, B] = ['npx tsc --noEmit', 'npx eslint .', `${TESTS} tests/a.test.ts`, `${TESTS} tests/b.test.ts`]
  type Ran = [string, RunOptions]
  it.each<[string, Ran[], string[] | null, Testing['tests']['is'], Testing['overall']]>([
    // "Partly tested" is a word on tests that passed on this code. Types that passed are none.
    ['only types passed', [[TYPES, { output: '' }]], null, 'none', 'none'],
    ['types passed, and the tests wait', [[TYPES, { output: '' }]], [TYPES, TESTS], 'none', 'none'],
    ['types passed, and tests on earlier code', [[TESTS, BEFORE], [TYPES, { output: '' }]], null, 'old', 'old'],
    ['the same with a plan of types alone', [[TESTS, BEFORE], [TYPES, { output: '' }]], [TYPES], 'old', 'old'],
    ['a plan of types alone, and no test at all', [[TYPES, { output: '' }]], [TYPES], 'none', 'tested'],
    ['passed on earlier code, and then its program was not found on a later one', [['.venv/bin/pytest tests/a.py', { ...BEFORE, output: '18 passed in 0.31s\n' }], ['pytest tests/a.py', { before: 'C', after: 'C', error: 'Exit code 127\nzsh: command not found: pytest' }]], null, 'old', 'old'],
    ['passed on earlier code, and never began on a later one', [[TESTS, BEFORE], [`${TESTS} --no-color`, { before: 'C', after: 'C', ...GONE }]], null, 'old', 'old'],
    ['only one that never began, on earlier code', [[TESTS, { ...BEFORE, ...GONE }]], null, 'none', 'none'],
    ['types passed, and only a pipe was seen of the tests', [[`${TESTS} | tail`, BEFORE], [TYPES, { output: '' }]], null, 'old', 'unclear'],
    ['one of two passed', [[A, NOW]], [A, B], 'part', 'partly'],
    ['passed, without a plan', [[TESTS, NOW]], null, 'passed', 'partly'],
    ['passed, with a plan', [[TESTS, NOW]], [TESTS], 'passed', 'tested'],
    // A failure that no step answers for is a failure, also where its steps passed.
    ['one passed, and more failed', [[TESTS, RED], [A, NOW]], [A], 'failed', 'failing'],
    ['passed, and then one failed on code that nobody saw', [[TESTS, NOW], [B, { ...RED, before: undefined, after: undefined }]], [TESTS], 'failed-last', 'failing'],
    ['a linter failed outside the plan, and no test passed', [[TYPES, { output: '' }], [LINT, { error: 'Exit code 1' }]], [TYPES], 'none', 'failing'],
    ['a linter failed outside the plan, and the tests passed', [[TESTS, NOW], [LINT, { error: 'Exit code 1' }]], [TESTS], 'passed', 'partly'],
    ['passed, and then one that nobody can tell', [[TESTS, NOW], [`${B} | tail`, NOW]], [TESTS], 'unsure', 'unclear'],
    ['passed, and one elsewhere runs now', [[TESTS, NOW], [B, { isOpen: true }]], [TESTS], 'running', 'testing'],
    ['a printed failure in another folder, and then all passed here', [[`make -C web test | tail`, { output: FAILS }], [TESTS, NOW]], [TESTS], 'part', 'partly']
  ])('%s', (_name, ran, planned, is, overall) => {
    const log = createLog()
    ran.forEach(([command, how], i) => {
      if (i > 0) log.call('Bash', { command: 'ls' })
      log.run(command, how)
    })
    const t = judge(log, { plan: planned && planOf(...planned.map((command) => ({ name: command, command }))) })
    expect([t.tests.is, t.overall]).toEqual([is, overall])
  })
  it('counts tests apart from other checks', () => {
    const log = createLog()
    log.run(TYPES, { output: '' })
    log.run(LINT, { error: 'Exit code 1' })
    log.run(TESTS)
    log.run('make -C web test | tail', { output: FAILS })
    expect(judge(log, { plan: null }).testCount).toEqual({ passed: 1, failed: 0, all: 2, told: 1 })
    expect(judge(log, { plan: planOf({ name: 'Types', command: TYPES }, { name: 'A', command: A }, { name: 'All', command: TESTS }) }).testCount).toEqual({ passed: 1, failed: 0, all: 2, told: 1 })
  })
})

describe('a run from before the app kept results', () => {
  const ONE = `${TESTS} tests/a.test.ts`
  const bare = { isBare: true }
  const free = (log: Log, o: Partial<TestingFacts> = {}) => judge(log, { plan: null, ...o })
  it('is a question to nobody: it is told apart, and says that no result was recorded', () => {
    const log = createLog()
    for (const command of [TESTS, `${TESTS} | tail -1`, 'npx tsc --noEmit']) log.run(command, bare)
    const t = free(log)
    expect(t).toMatchObject({ steps: [], overall: 'unrecorded', tests: { is: 'unrecorded' }, count: { left: 0 } })
    expect(t.before.map((r) => [r.command, r.why])).toEqual(['npx tsc --noEmit', `${TESTS} | tail -1`, TESTS].map((c) => [c, 'It ran before the app kept results.']))
    // Nor does any later look change that.
    expect(t.needsLook).toBe(false)
  })
  it('of no test says nothing of the tests', () => {
    const log = createLog()
    log.run('npx tsc --noEmit', bare)
    expect(free(log)).toMatchObject({ overall: 'unrecorded', tests: { is: 'none' } })
  })
  it.each<[string, RunOptions]>([
    ['an end that Claude Code explains', { response: { returnCodeInterpretation: 'No matches found' } }],
    ['an answer of a shape nobody knows', { response: { interrupted: undefined } }],
    ['an answer that is only a text', { response: 'text' as never }],
    ['an answer that is missing', { response: null }],
    ['not allowed to run', { error: 'Permission to use Bash has been denied.' }]
  ])('is none of today whose end nobody knows: %s', (_name, how) => {
    const log = createLog()
    log.run(TESTS, how)
    expect(free(log)).toMatchObject({ before: [], overall: 'unclear', steps: [{ state: 'unclear' }], tests: { is: 'unsure' } })
    // Also without a look at it, as in a folder that is not the ticket's own, and as the very first call of the log.
    const blind = createLog()
    blind.run(TESTS, { ...how, isOld: true })
    expect(free(blind)).toMatchObject({ before: [], overall: 'unclear', tests: { is: 'unsure' } })
  })
  it('is none of today whose end was lost while another call ended in a way that nobody knows', () => {
    const log = createLog()
    log.run(TESTS, { isOld: true, isOpen: true })
    log.call('Bash', { command: 'ls' })
    log.hook('Stop')
    expect(free(log)).toMatchObject({ before: [], overall: 'unclear', steps: [{ why: 'Its end was not seen.' }] })
  })
  it('that ended with an error is said as that, and stays a doubt', () => {
    const log = createLog()
    log.run(TESTS, bare)
    log.run(ONE, { ...bare, error: 'Exit code 1\n1 failed' })
    expect(free(log)).toMatchObject({ before: [{ command: TESTS }], overall: 'unclear', steps: [{ command: ONE, state: 'unclear', why: 'It ended with an error, and the app kept no more of it.' }], tests: { is: 'unsure' } })
    const alone = createLog()
    alone.run(`${ONE} | tail`, { ...bare, error: 'Exit code 1\n1 failed' })
    expect(free(alone).steps[0]!.run).toMatchObject({ known: 'The line ended with an error.', why: 'How it ended was hidden by "| tail".' })
  })
  it('whose end was lost is one of them only where the log shows that it is so old', () => {
    const log = createLog()
    log.run(TESTS, { isOld: true, isOpen: true })
    log.hook('Stop')
    expect(free(log)).toMatchObject({ before: [], overall: 'unclear' })
    log.run(ONE, bare)
    expect(free(log)).toMatchObject({ before: [{ command: ONE }, { command: TESTS }], overall: 'unrecorded' })
  })
  it('is one only by a call that no app of today would have written so', () => {
    // From 25 to 29 December 2026 an end that Claude Code explains was left out, as with a grep that found nothing. Such a call shows no age.
    const unsaid = (log: Log, command: string): void => {
      log.run(command, { ...bare, output: '' })
    }
    const young = createLog()
    for (const command of ['grep -rn foo src', `${TESTS} | grep -c failed`, `cd web && ${ONE} | rg failed`]) unsaid(young, command)
    expect(free(young)).toMatchObject({ before: [], overall: 'unclear', tests: { is: 'unsure' } })
    // One beside it in the same session does, whichever came first: the app was not another one in between.
    unsaid(young, 'ls')
    expect(free(young)).toMatchObject({ steps: [], overall: 'unrecorded', tests: { is: 'unrecorded' } })
    unsaid(young, `${TESTS} | grep -c failed`)
    expect(free(young)).toMatchObject({ steps: [], overall: 'unrecorded' })
    // After a new start of the session it can have been.
    young.hook('SessionStart', { source: 'resume' })
    unsaid(young, `${TESTS} | grep failed`)
    expect(free(young)).toMatchObject({ steps: [{ state: 'unclear', why: 'How it ended was hidden by "| grep".' }], overall: 'unclear' })
  })
  it('counts for the line as it always did, beside a run of today: more is known to be there than what passed', () => {
    const log = createLog()
    log.run(TESTS, bare)
    log.run(ONE)
    expect(free(log)).toMatchObject({ steps: [{ command: ONE, state: 'passed' }], before: [{ command: TESTS }], overall: 'partly', tests: { is: 'part' } })
    log.run(TESTS)
    expect(free(log)).toMatchObject({ overall: 'partly', tests: { is: 'passed' } })
  })
  it('is of earlier code once that is known to have changed, as ever', () => {
    const log = createLog()
    log.run(TESTS, bare)
    log.call('Edit', { file_path: `${FOLDER}/a.ts` })
    expect(free(log).tests.is).toBe('none')
    expect(free(log, { look: undefined }).tests.is).toBe('unrecorded')
  })
  it('is no answer for a step of a plan, which waits for its first run that can be judged', () => {
    const log = createLog()
    log.run(TESTS, bare)
    log.run('npx tsc --noEmit', bare)
    const t = judge(log)
    expect(t).toMatchObject({ overall: 'none', others: [], before: [{ command: 'npx tsc --noEmit' }], steps: [{ state: 'waiting', why: 'Not run since the app keeps results', runs: [{ command: TESTS }] }] })
    log.run(TESTS)
    expect(judge(log)).toMatchObject({ overall: 'tested', steps: [{ state: 'passed' }] })
  })
  it('never hides one that runs now', () => {
    const log = createLog()
    log.run(TESTS, bare)
    log.run(ONE, { isOpen: true })
    expect(free(log)).toMatchObject({ overall: 'testing', steps: [{ command: ONE }], before: [{ command: TESTS }] })
  })
})

describe('what must never happen: green without a run on this very code', () => {
  const passed = (): Log => {
    const log = createLog()
    log.run(TESTS)
    return log
  }
  it('is grey until the app has looked, as after a restart', () => {
    expect(judge(passed(), { look: undefined })).toMatchObject({ overall: 'looking', steps: [{ state: 'looking' }], needsLook: true })
  })
  it('is grey when the look is older than the last call that could change the code', () => {
    const log = passed()
    const look = { at: log.now() + 1, tree: 'A' }
    expect(stepOf(judge(log, { look })).state).toBe('passed')
    log.later()
    log.call('Read', { file_path: `${FOLDER}/a.ts` })
    // The app's own tool, also in a log from before the app had its name.
    for (const prefix of [APP_TOOL_PREFIX, OLD_TOOL_PREFIX]) log.call(`${prefix}update_summary`, {})
    expect(stepOf(judge(log, { look })).state).toBe('passed')
    for (const [tool, input] of [['Edit', { file_path: `${FOLDER}/a.ts` }], ['Bash', { command: 'git pull' }], ['mcp__files__write', {}]] as const) {
      const next = passed()
      const before = { at: next.now(), tree: 'A' }
      next.call(tool, input)
      expect(stepOf(judge(next, { look: before })).state).toBe('looking')
    }
  })
  it('is not green when the look failed', () => {
    for (const problem of ['slow', 'failed', 'no-folder', 'big'] as const) expect(stepOf(judge(passed(), { look: { at: 1e9, problem } })).state).toBe('unclear')
  })
  it('is not green when Claude changed a file while it ran, whatever the looks say', () => {
    const log = createLog()
    const id = log.run(TESTS, { isOpen: true })
    log.call('Edit', { file_path: `${FOLDER}/src/a.ts` })
    log.hook('PostToolUse', { tool_name: 'Bash', tool_use_id: id, tool_input: { command: TESTS }, tool_response: { stdout: PASSES, stderr: '', interrupted: false } })
    log.add({ kind: 'code-seen', at: log.later(), sessionId: 's', toolUseId: id, when: 'end', tree: 'A' })
    expect(stepOf(judge(log)).state).toBe('old')
  })
  it('is not green when a hook of the user made another command of it', () => {
    const log = passed()
    const end = log.events.find((e) => e.kind === 'tool-end')
    Object.assign(end ?? {}, { isOther: true })
    expect(stepOf(judge(log)).state).toBe('unclear')
  })
  it('waits for the look at its end, and does not wait for ever', () => {
    const log = passed()
    log.events.pop()
    expect(stepOf(judge(log)).state).toBe('looking')
    expect(stepOf(judge(log, { look: { at: log.now() + 60_000, tree: 'A' } })).state).toBe('unclear')
  })
  it.each([
    ['Stop', {}],
    ['Interrupt', {}],
    ['StopFailure', {}],
    ['SessionEnd', { reason: 'other' }]
  ])('does not run for ever when its end is lost: %s', (hook, more) => {
    const log = createLog()
    log.run(TESTS, { isOpen: true })
    log.hook(hook, more)
    expect(stepOf(judge(log)).state).toBe('unclear')
  })
  it('does not run any more when the session is gone, or its helper', () => {
    const log = createLog()
    log.run(TESTS, { isOpen: true, agentId: 'h1' })
    log.hook('Stop')
    expect(stepOf(judge(log)).state).toBe('running')
    expect(stepOf(judge(log, { isAlive: false })).state).toBe('unclear')
    log.hook('SubagentStop', { agent_id: 'h1', agent_type: 'Explore' })
    expect(stepOf(judge(log)).state).toBe('unclear')
  })
  it('Claude saying so changes nothing: the step waits, and the claim is told apart', () => {
    const plan = planOf({ name: 'Unit', command: TESTS, saysPassed: true })
    expect(judge(createLog(), { plan })).toMatchObject({ overall: 'none', steps: [{ state: 'waiting', isClaimed: true }] })
    expect(stepOf(judge(passed(), { plan })).isClaimed).toBeUndefined()
  })
  it('of another folder, also in the list of what the app saw', () => {
    const log = createLog()
    log.run(TESTS, { dir: undefined })
    expect(judge(log, { plan: null }).steps).toMatchObject([{ state: 'unclear', why: 'It ran in another folder.' }])
    log.run('npm run lint', { dir: undefined, error: 'Exit code 1' })
    expect(judge(log).others).toMatchObject([{ state: 'unclear' }])
  })
  it('in a folder that the app does not see, and it says why, with a plan and without one', () => {
    const log = createLog()
    log.run(TESTS, { dir: undefined, before: undefined, facts: { doubt: 'helperTree' }, agentId: 'h1' })
    for (const plan of [null, UNIT]) expect(stepOf(judge(log, { plan }))).toMatchObject({ state: 'unclear', why: expect.stringContaining('worktree of a helper') })
    // Whatever the log says that was seen there.
    const old = createLog()
    old.run(TESTS, { dir: '.claude/worktrees/agent-1' })
    expect(stepOf(judge(old, { plan: null }))).toMatchObject({ state: 'unclear', why: expect.stringContaining('worktree of a helper') })
    const inTmp = `cd tmp/clone && ${TESTS}`
    log.run(inTmp, { dir: undefined, before: undefined, facts: { doubt: 'ignored' } })
    expect(stepOf(judge(log, { plan: planOf({ name: 'Unit', command: inTmp }) }))).toMatchObject({ state: 'unclear', why: expect.stringContaining('git ignores') })
  })
  it('for a word about the start that a newer version has written', () => {
    const log = createLog()
    log.run('npm run lint', { output: '', facts: { doubt: 'new-word' as never, script: 'new' as never } })
    expect(stepOf(judge(log, { plan: null })).state).toBe('unclear')
  })
  it('without a plan nothing is ever tested', () => {
    expect(judge(passed(), { plan: null })).toMatchObject({ hasPlan: false, overall: 'partly', steps: [{ name: TESTS, state: 'passed' }] })
    expect(judge(passed(), { plan: planOf() }).overall).toBe('partly')
  })
})

describe('a step by hand', () => {
  const step: PlanStep = { name: 'Look at 420 px', how: 'No row may be cut.' }
  const plan = planOf(step)
  const tick = { key: stepKey(step), at: 5, tree: 'A' }
  it('waits, is ticked and never green, and is out of date once the code is another one', () => {
    const log = createLog()
    expect(judge(log, { plan })).toMatchObject({ overall: 'none', steps: [{ state: 'hand' }] })
    expect(judge(log, { plan, ticks: [tick] })).toMatchObject({ overall: 'tested', count: { passed: 0, ticked: 1 }, steps: [{ state: 'ticked', tickedAt: 5 }] })
    expect(judge(log, { plan, ticks: [tick], look: undefined }).overall).toBe('looking')
    expect(judge(log, { plan, ticks: [{ ...tick, tree: 'B' }] }).overall).toBe('old')
  })
  it('has no tick any more when Claude rewords it, and a command cannot be ticked', () => {
    expect(stepOf(judge(createLog(), { plan: planOf({ ...step, how: 'All is well.' }), ticks: [tick] })).state).toBe('hand')
    expect(stepOf(judge(createLog(), { ticks: [{ ...tick, key: stepKey(UNIT.steps[0]!) }] })).state).toBe('waiting')
  })
})

describe('the whole', () => {
  const plan = planOf({ name: 'Types', command: 'npm run typecheck' }, { name: 'Unit', command: TESTS }, { name: 'Look', how: 'x' })
  const ticks = [{ key: stepKey(plan.steps[2]!), at: 5, tree: 'A' }]
  it('is named by the first that fits', () => {
    const log = createLog()
    const now = (o: Partial<TestingFacts> = {}) => judge(log, { plan, ...o }).overall
    expect(now()).toBe('none')
    log.run('npm run typecheck', { output: '' })
    // Types are no test, and of those none has passed yet.
    expect(now({ ticks })).toBe('none')
    expect(now()).toBe('waits')
    log.run(TESTS, { error: 'Exit code 1' })
    expect(now()).toBe('failing')
    log.run(TESTS, { isOpen: true, id: 'open' })
    expect(now()).toBe('testing')
    log.hook('PermissionRequest', { tool_name: 'Bash', tool_input: { command: TESTS } })
    expect(stepOf(judge(log, { plan }), 1).state).toBe('asks')
    log.hook('Interrupt')
    // The last one says nothing, and the one before it failed on this very code.
    expect(now()).toBe('failing')
    log.run(TESTS)
    expect(now({ ticks })).toBe('tested')
    log.run(TESTS, { isOpen: true })
    log.hook('Interrupt')
    expect(now({ ticks })).toBe('unclear')
    log.run(TESTS)
    expect(judge(log, { plan, ticks }).count).toEqual({ passed: 2, failed: 0, running: 0, ticked: 1, left: 0 })
    expect(now({ ticks, look: { at: 1e9, tree: 'B' } })).toBe('old')
  })
  it('a run that was answered in the app waits for nobody any more', () => {
    const asked = (said: 'yes' | 'no') => {
      const log = createLog()
      log.run(TESTS, { isOpen: true, id: 'open' })
      log.hook('PermissionRequest', { tool_name: 'Bash', tool_input: { command: TESTS } })
      log.add({ kind: 'question-answered', at: log.later(), sessionId: 's', question: `open@${log.now() - 1000}`, said })
      return log
    }
    const yes = asked('yes')
    expect(stepOf(judge(yes))).toMatchObject({ state: 'running', why: 'It runs now.' })
    const no = asked('no')
    expect(stepOf(judge(no))).toMatchObject({ state: 'unclear', why: 'You said No to it.' })
    no.hook('Stop')
    expect(stepOf(judge(no))).toMatchObject({ state: 'unclear', why: 'You said No to it.' })
    // It ran all the same: then its end is what counts.
    const ran = asked('no')
    ran.hook('PostToolUse', { tool_name: 'Bash', tool_use_id: 'open', tool_input: { command: TESTS }, tool_response: { stdout: PASSES, stderr: '', interrupted: false } })
    expect(stepOf(judge(ran)).why).not.toContain('You said No')
    // Asked once more it waits again.
    yes.hook('PermissionRequest', { tool_name: 'Bash', tool_input: { command: TESTS } })
    expect(stepOf(judge(yes)).state).toBe('asks')
  })
  it('is not green when another run saw other code while it went on, though its own two looks are alike', () => {
    const log = createLog()
    const long = log.begin(TESTS, { agentId: 'h' })
    log.run('npx tsc', { output: '', before: 'B', after: 'B' })
    long.end()
    expect(stepOf(judge(log))).toMatchObject({ state: 'old', why: 'The code changed while it ran.' })
    expect(judge(log).tests.is).not.toBe('passed')
  })
  it('a run whose own end comes after the turn was cut off has ended like any other', () => {
    for (const [error, state] of [[`Exit code 1\n${FAILS}`, 'failed'], [undefined, 'passed']] as const) {
      const log = createLog()
      const run = log.begin(TESTS, { ...(error !== undefined && { error }) })
      log.hook('Interrupt')
      expect(stepOf(judge(log))).toMatchObject({ state: 'unclear', why: 'Its end was not seen.' })
      run.end()
      expect(stepOf(judge(log)).state).toBe(state)
    }
  })
  it('a run that he said No to, and that never ran, says nothing at all', () => {
    const log = createLog()
    log.run(TESTS)
    const { id } = log.begin(`${TESTS} tests/a.test.ts`)
    log.add({ kind: 'question-answered', at: log.later(), sessionId: 's', question: `${id}@1`, said: 'no' })
    log.hook('Stop')
    expect(judge(log)).toMatchObject({ overall: 'tested', others: [], tests: { is: 'passed' } })
    expect(judge(log, { plan: null })).toMatchObject({ overall: 'partly', steps: [{ command: TESTS }], tests: { is: 'passed' } })
    const again = log.begin(TESTS).id
    log.add({ kind: 'question-answered', at: log.later(), sessionId: 's', question: `${again}@1`, said: 'no' })
    expect(judge(log)).toMatchObject({ overall: 'tested', steps: [{ state: 'passed' }] })
  })
  it('a step that failed and was taken out is no more once a run of all has passed, or a program that nobody can follow has ended well', () => {
    const file = `${TESTS} tests/a.test.ts`
    const plan = nextPlan(planOf({ name: 'A', command: file }, { name: 'Own', command: './check.sh' }), [{ name: 'Unit', command: TESTS }], 1_000_000)
    const log = createLog()
    log.run(file, { error: `Exit code 1\n${FAILS}` })
    log.run('./check.sh', { error: 'Exit code 1' })
    expect(judge(log, { plan }).takenOut.map((t) => t.name).sort()).toEqual(['A', 'Own'])
    log.run('./check.sh', { output: '' })
    expect(judge(log, { plan }).takenOut.map((t) => t.name)).toEqual(['A'])
    // Another config is no run of all.
    log.run(`${TESTS} --config other.config.ts`)
    expect(judge(log, { plan }).takenOut).toHaveLength(1)
    log.run(TESTS)
    expect(judge(log, { plan })).toMatchObject({ takenOut: [], overall: 'tested' })
  })
  it('a script with any name that runs tests is one that nobody can tell; any other one is no check', () => {
    const log = createLog()
    log.run(TESTS)
    log.run('npm run dev', { isOld: true, error: 'Exit code 1' })
    expect(judge(log, { plan: null })).toMatchObject({ overall: 'partly', tests: { is: 'passed' } })
    log.run('npm run everything', { before: undefined, after: undefined, facts: { isTest: true, doubt: 'unknown', script: undefined } })
    expect(judge(log, { plan: null })).toMatchObject({ overall: 'unclear', tests: { is: 'unsure' } })
  })
  it('shows a failed check that the plan does not name', () => {
    const log = createLog()
    log.run('npm run lint', { error: 'Exit code 1' })
    expect(judge(log).others).toMatchObject([{ name: 'npm run lint', state: 'failed' }])
  })
  it('keeps a step that failed and was taken out or reworded, until it passes', () => {
    const log = createLog()
    log.run(TESTS, { error: 'Exit code 1' })
    const reworded = nextPlan(UNIT, [{ name: 'Unit', command: `${TESTS} --exclude tests/b.test.ts` }], log.later())
    expect(judge(log, { plan: reworded }).takenOut).toMatchObject([{ name: 'Unit' }])
    const again = nextPlan(reworded, [{ name: 'Lint', command: 'npm run lint' }], log.later())
    expect(judge(log, { plan: again }).takenOut).toHaveLength(1)
    // Nor is the ticket tested by taking it out.
    log.run('npm run lint')
    expect(judge(log, { plan: again })).toMatchObject({ overall: 'failing', steps: [{ state: 'passed' }] })
    // The same step with another name is no other step.
    expect(nextPlan(UNIT, [{ name: 'All tests', command: TESTS }], 9).removed).toBeUndefined()
    log.run(TESTS)
    expect(judge(log, { plan: again })).toMatchObject({ takenOut: [], overall: 'tested' })
  })
})

describe('a run that failed outside the plan, on the code of now', () => {
  const FILE = `${TESTS} tests/a.test.ts`
  const RED = { error: `Exit code 1\n${FAILS}` }
  const planned = (...commands: string[]) => nextPlan(null, commands.map((command) => ({ name: command, command })), 1, FOLDER)
  const outside = (t: Testing): string[] => t.outside.map((o) => o.command)

  it('holds the whole at "Failing", as when the first plan names one easy file after a whole run failed', () => {
    const log = createLog()
    log.run(TESTS, RED)
    const failedAt = log.now()
    log.run(FILE)
    const t = judge(log, { plan: planned(FILE) })
    expect(t).toMatchObject({ overall: 'failing', steps: [{ state: 'passed' }], outside: [{ command: TESTS }] })
    expect(t.outside[0]?.failedAt).toBeLessThanOrEqual(failedAt)
  })
  it('also of a step that a part turned red, and that was then taken out', () => {
    const log = createLog()
    log.run('npx tsc', { output: '' })
    log.run(TESTS)
    log.run(FILE, RED)
    const before = planned('npx tsc', TESTS)
    expect(judge(log, { plan: before })).toMatchObject({ overall: 'failing', outside: [] })
    const t = judge(log, { plan: nextPlan(before, [{ name: 'Types', command: 'npx tsc' }], log.later(), FOLDER) })
    expect(t.overall).toBe('failing')
    expect(outside(t)).toEqual([FILE])
  })
  it('also of a step that was taken out while its run was going, or before it', () => {
    const log = createLog()
    const before = planned('npx tsc', TESTS)
    log.run('npx tsc', { output: '' })
    const plan = nextPlan(before, [{ name: 'Types', command: 'npx tsc' }], log.later(), FOLDER)
    expect(judge(log, { plan }).overall).toBe('tested')
    log.run(TESTS, RED)
    expect(judge(log, { plan })).toMatchObject({ overall: 'failing', outside: [{ command: TESTS }] })
  })
  it('until it passes on this code, or a run of all that it was a part of does', () => {
    for (const later of [FILE, TESTS]) {
      const log = createLog()
      log.run('npx tsc', { output: '' })
      log.run(FILE, RED)
      const plan = planned('npx tsc')
      expect(judge(log, { plan }).overall).toBe('failing')
      // One that says nothing takes nothing back.
      log.run(`${FILE} | tail`)
      expect(judge(log, { plan }).overall).toBe('failing')
      log.run(later)
      expect(judge(log, { plan })).toMatchObject({ overall: 'tested', outside: [] })
    }
  })
  it('and not once the code is another one', () => {
    const log = createLog()
    log.run(TESTS, { ...RED, before: 'B', after: 'B' })
    log.run(FILE)
    expect(judge(log, { plan: planned(FILE) })).toMatchObject({ overall: 'tested', outside: [] })
  })
  it('counts one whose code the app did not see until Claude has changed a file', () => {
    const log = createLog()
    log.run('npx tsc', { output: '' })
    log.run('npx eslint .', { error: 'Exit code 1', before: undefined, after: undefined })
    const plan = planned('npx tsc')
    expect(judge(log, { plan }).overall).toBe('failing')
    // One elsewhere, and one that did not go through, change nothing here.
    log.call('Edit', { file_path: '/elsewhere/notes.md' })
    log.hook('PreToolUse', { tool_name: 'Edit', tool_use_id: 'no', tool_input: { file_path: `${FOLDER}/a.ts` } })
    log.hook('PostToolUseFailure', { tool_name: 'Edit', tool_use_id: 'no', tool_input: { file_path: `${FOLDER}/a.ts` }, error: 'No such text' })
    expect(outside(judge(log, { plan }))).toEqual(['npx eslint .'])
    log.call('Edit', { file_path: `${FOLDER}/a.ts` })
    const look = { at: log.now() + 1, tree: 'B' }
    expect(judge(log, { plan, look }).outside).toEqual([])
    // The code that was there before is back, so it can be that one which failed.
    expect(outside(judge(log, { plan }))).toEqual(['npx eslint .'])
  })
  it('counts the last run of the tests on whatever code, until one passes: a ticket whose tests are red is not tested', () => {
    for (const seen of [{ before: undefined, after: undefined }, { before: 'old', after: 'old' }]) {
      const log = createLog()
      log.run(TESTS, { ...RED, ...seen })
      log.call('Edit', { file_path: `${FOLDER}/a.ts` })
      log.run('npx tsc', { output: '' })
      const plan = planned('npx tsc')
      expect(judge(log, { plan })).toMatchObject({ overall: 'failing', outside: [{ command: TESTS }] })
      log.run(FILE)
      // Some passed now, and more failed: that is no failure of this code any more, and no whole either.
      expect(judge(log, { plan })).toMatchObject({ overall: 'partly', outside: [], tests: { is: 'part' } })
      log.run(TESTS)
      expect(judge(log, { plan })).toMatchObject({ overall: 'tested', outside: [] })
    }
  })
  it('counts a line in which one command of several failed, when the plan does not have them all', () => {
    const log = createLog()
    log.run(`npx tsc && ${TESTS}`, RED)
    log.run('npx tsc', { output: '' })
    expect(judge(log, { plan: planned('npx tsc') })).toMatchObject({ overall: 'failing', outside: [{ command: `npx tsc && ${TESTS}` }] })
    log.run(TESTS)
    expect(judge(log, { plan: planned('npx tsc', TESTS) })).toMatchObject({ overall: 'tested', outside: [] })
  })
  it('counts a part of a step that ended with an error and no number', () => {
    const log = createLog()
    log.run('npx eslint .', { output: '' })
    log.run('npx eslint . --max-warnings 0', { error: 'Exit code 1' })
    expect(judge(log, { plan: planned('npx eslint .') })).toMatchObject({ overall: 'failing', steps: [{ state: 'passed' }], outside: [{ command: 'npx eslint . --max-warnings 0' }] })
  })
  it('does not count a run of another folder, and misses none behind many others', () => {
    const log = createLog()
    log.run('npx tsc', { output: '' })
    log.run(TESTS, { ...RED, dir: undefined })
    const plan = planned('npx tsc')
    // It is no failure here, and no word either on whether the tests of this folder pass.
    expect(judge(log, { plan })).toMatchObject({ overall: 'unclear', outside: [], tests: { is: 'unsure' } })
    log.run(FILE, RED)
    for (let i = 0; i < 20; i++) log.run(`${TESTS} tests/b${i}.test.ts`)
    expect(outside(judge(log, { plan }))).toEqual([FILE])
  })
})

describe('a long log', () => {
  /** Red runs on earlier code, and as many passes on this one, with names enough that none is found by going through all. */
  const events = (runs: number) => {
    const all: TdEvent[] = []
    for (let i = 0; i < runs; i++) {
      const [isNow, at, toolUseId] = [i >= runs / 2, 1000 + i * 10, `u${i}`]
      const call = { at, sessionId: 's', toolUseId, tool: 'Bash' }
      const tree = isNow ? 'A' : 'B'
      all.push(
        { ...call, kind: 'tool-start', input: { command: `${TESTS} tests/${isNow ? 'now' : 'old'}${i % 2000}.test.ts` } },
        { kind: 'code-seen', at, sessionId: 's', toolUseId, when: 'start', dir: '', tree },
        { ...call, at: at + 1, kind: 'tool-end', ok: isNow, end: 'whole', counts: { passed: 4, failed: isNow ? 0 : 1, runs: 1 } },
        { kind: 'code-seen', at: at + 1, sessionId: 's', toolUseId, when: 'end', tree }
      )
    }
    return all
  }
  it('is judged in a time that grows with it, and not with runs times passes', () => {
    const took = (runs: number): number => {
      const log = events(runs)
      return Math.min(...[1, 2, 3].map(() => cpuMs(() => judgeTesting({ events: log, plan: null, ticks: [], look: { at: 1e9, tree: 'A' }, isAlive: true, folder: FOLDER }))))
    }
    took(1000)
    const [few, many] = [took(1000), took(8000)]
    expect(many).toBeLessThan(Math.max(few * 40, 150))
  })
})
