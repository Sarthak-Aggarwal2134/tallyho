// What the app saw of a ticket whose turn is over, and where Claude's own word is another one: only against a fact, and never as a judgement. The logs
// go through the real judge, so that this line and the tab Testing are asked about the very same runs.
import { describe, expect, it } from 'vitest'
import { sawParts, testFact, type Saw } from '@shared/saw'
import { judgeTesting, type Overall, type Testing } from '@shared/testing/judge'
import { createLog, FOLDER, type RunOptions } from './testing/log'

const ALL = 'npx vitest run'
const A = `${ALL} tests/a.test.ts`
const B = `${ALL} tests/b.test.ts`
const TYPES = 'npx tsc --noEmit'
/** The code at the end of each log is "now". */
type Step = ['edit'] | [command: string, code: string, passed: number, failed: number, more?: RunOptions]
const edit: Step = ['edit']
const good = (command: string, passed = 90, code = 'now', more?: RunOptions): Step => [command, code, passed, 0, more]
const bad = (command: string, passed = 3, code = 'now', more?: RunOptions): Step => [command, code, passed, 1, more]
/** The app did not see the code of that run, as when its look came late. */
const unseen: RunOptions = { before: undefined, after: undefined }
/** It ended with an error, and with these words. */
const never = (command: string, words: string, code = 1, on = 'now'): Step => [command, on, 0, 0, { error: `Exit code ${code}\n${words}` }]
const output = (passed: number, failed: number): string => (passed + failed === 0 ? 'done' : ` Test Files  2 passed (2)\n      Tests  ${failed > 0 ? `${failed} failed | ` : ''}${passed} passed (${passed + failed})\n`)

function judge(steps: Step[], planned?: string[], o: { look?: 'none' | 'blind' } = {}): Testing {
  const log = createLog()
  for (const step of steps) {
    if (step[0] === 'edit') log.call('Edit', { file_path: `${FOLDER}/src/a.ts` })
    else {
      const [command, code, passed, failed, more] = step
      const text = command === TYPES ? 'done' : output(passed!, failed!)
      log.run(command, { before: code, after: code, ...(failed ? { error: `Exit code 1\n${text}` } : { output: text }), ...more })
    }
  }
  const look = o.look === 'none' ? undefined : { at: log.now() + 1, ...(o.look === 'blind' ? { problem: 'failed' as const } : { tree: 'now' }) }
  return judgeTesting({ events: log.events, plan: planned ? { steps: planned.map((command) => ({ name: command, command })), updatedAt: 1 } : null, ticks: [], look, isAlive: true, folder: FOLDER })
}
const says = (t: Testing, tests: 'passed' | 'failed' | 'not run'): string | undefined => sawParts(t, { at: 1, hasChange: true, claims: { tests } })[0]!.differs

const PASSED = 'Tests passed on this code'
const SOME = 'Some tests passed on this code'
const FAILED = 'Tests failed on this code'
const BEFORE = 'The last run of the tests failed, on earlier code'
const LAST = 'The last run of the tests failed'
const EARLIER = 'Tests ran on earlier code, and not on this'
const NONE = 'The app saw no test on this code'
const UNSURE = 'The app cannot tell whether the tests passed'
const UNRECORDED = 'No result of the tests was recorded'

describe('the tests, by the same runs that the tab Testing judges', () => {
  it.each<[string, Step[], string[] | undefined, string, Overall]>([
    // One command was red, was put right, and then another one is green: each of these said "the last run failed".
    ['one file red, put right, all green', [bad(A, 3, 'old'), edit, good(ALL)], undefined, PASSED, 'partly'],
    ['the same by the script of package.json, which main has followed', [bad(A, 3, 'old'), edit, good('npm test', 90, 'now', { facts: { runs: 'vitest run', isTest: true } })], undefined, PASSED, 'partly'],
    // Nobody knows what it runs then, and that file never passed.
    ['the same by a script that nobody can follow to one command', [bad(A, 3, 'old'), edit, good('npm test')], undefined, SOME, 'failing'],
    ['the same with a plan', [bad(A, 3, 'old'), edit, good(ALL)], [ALL], PASSED, 'tested'],
    ['the same with a plan of the script', [bad(A, 3, 'old'), edit, good('npm test')], ['npm test'], PASSED, 'tested'],
    ['one test by its name red, its file green', [bad(`${A} -t "x"`, 0, 'old'), edit, good(A, 4)], undefined, PASSED, 'partly'],
    ['pytest', [bad('pytest tests/test_a.py::test_x', 0, 'old'), edit, good('pytest')], undefined, PASSED, 'partly'],
    ['the very same command red and then green', [bad(ALL, 3, 'old'), edit, good(ALL)], undefined, PASSED, 'partly'],
    ['another file red before, and then the one of the plan green', [bad(B, 3, 'old'), edit, good(A, 4)], [A], PASSED, 'tested'],
    // An old pass of one file is no part that is missing.
    ['one file green, an edit, all green', [good(A, 3, 'old'), edit, good(ALL)], undefined, PASSED, 'partly'],
    ['all behind a pipe, an edit, all green', [good(`${ALL} | tail -5`, 90, 'old'), edit, good(ALL)], undefined, PASSED, 'partly'],
    // But more than what is green now is known.
    ['all red, an edit, one file green', [bad(ALL, 89, 'old'), edit, good(A, 4)], undefined, SOME, 'failing'],
    ['the same where the words do not show which was more', [bad('npm test', 89, 'old'), edit, good(A, 4)], undefined, SOME, 'failing'],
    ['one of two in the plan', [good(A, 3)], [A, B], SOME, 'partly'],
    ['all green, and the plan names each file', [good(ALL)], [A, B], SOME, 'partly'],
    // A failure on this very code stands, whatever is green beside it.
    ['red on this code', [bad(ALL)], undefined, FAILED, 'failing'],
    ['red on this code, in the plan', [bad(ALL)], [ALL], FAILED, 'failing'],
    ['all red, one file green, on the same code', [bad(ALL), good(A, 4)], undefined, FAILED, 'failing'],
    ['one file red, all green, on the same code', [bad(A), good(ALL)], undefined, PASSED, 'partly'],
    ['one file red outside the plan, on this code', [good(B), bad(A)], [B], FAILED, 'failing'],
    // A pass is of now only as long as nothing since then failed or was unclear, unless that was certainly of other code.
    ['green, then red on code that nobody saw', [good(ALL), bad(ALL, 80, 'now', unseen)], undefined, LAST, 'failing'],
    ['the same with a plan', [good(ALL), bad(ALL, 80, 'now', unseen)], [ALL], LAST, 'failing'],
    ['one file green, then all red on code that nobody saw', [good(A, 3), bad(ALL, 80, 'now', unseen)], undefined, LAST, 'failing'],
    ['all green, then one file red on code that nobody saw', [good(ALL), bad(A, 3, 'now', unseen)], undefined, LAST, 'failing'],
    ['the same with a plan of all', [good(ALL), bad(A, 3, 'now', unseen)], [ALL], LAST, 'failing'],
    ['green, then red with a look before it alone', [good(ALL), bad(ALL, 80, 'now', { after: undefined })], undefined, LAST, 'failing'],
    ['green, then red behind a pipe', [good(ALL), bad(`${ALL} | tail -5`, 80)], undefined, UNSURE, 'unclear'],
    ['green, then green behind a pipe, without a look', [good(ALL), good(`${ALL} | tail -5`, 90, 'now', unseen)], undefined, UNSURE, 'unclear'],
    ['green, then red on code that nobody saw, then green', [good(ALL), bad(A, 3, 'now', unseen), good(ALL)], undefined, PASSED, 'partly'],
    ['one file red on code that nobody saw, then another one green', [bad(A, 3, 'now', unseen), good(B, 4)], undefined, SOME, 'failing'],
    ['green, red on code that nobody saw, and an edit that brings the first code back', [good(ALL), bad(ALL, 80, 'now', unseen), edit], undefined, LAST, 'failing'],
    // The code of the green run is back.
    ['green, red on other code, and back', [good(ALL), edit, bad(ALL, 80, 'other'), edit], undefined, PASSED, 'partly'],
    ['the same with a plan', [good(ALL), edit, bad(ALL, 80, 'other'), edit], [ALL], PASSED, 'tested'],
    ['green, and then all in the main folder red', [good(ALL), bad(`cd ../main && ${ALL}`, 80, 'now', { ...unseen, dir: undefined })], [ALL], PASSED, 'tested'],
    ['red on earlier code, and a plan of types alone', [bad(ALL, 80, 'old'), edit, good(TYPES, 0)], [TYPES], BEFORE, 'failing'],
    // Fewer words are not more tests.
    ['the tests of another config red, then the others green', [bad('npx jest --config jest.e2e.config.js', 200), good('npx jest', 12)], undefined, FAILED, 'failing'],
    ['the same with a plan of the others', [bad('npx jest --config jest.e2e.config.js', 200), good('npx jest', 12)], ['npx jest'], FAILED, 'failing'],
    ['all packages red, then the one of the folder green', [bad('go test ./...', 20), good('go test', 1)], undefined, FAILED, 'failing'],
    ['more tests red than the pass had', [bad(A, 200), good(ALL, 90)], undefined, FAILED, 'failing'],
    // Another package is another command, and one that nobody knows can be a run of tests.
    ['green, then another package red', [good('npm test'), bad('pnpm --filter web test')], undefined, FAILED, 'failing'],
    ['green, then tests in a loop', [good('npm test'), good('for i in 1 2 3; do npm test; done')], undefined, UNSURE, 'unclear'],
    ['green, then a script of its own that ran tests', [good('npm test'), bad('./scripts/test.sh')], undefined, UNSURE, 'unclear'],
    ['green, then packages that a flag names', [good('npm test'), good('pnpm -r test')], undefined, UNSURE, 'unclear'],
    ['green, then what only names tests', [good('npm test'), good('git add tests/a.test.ts', 0), good('cat tests/a.test.ts', 0)], undefined, PASSED, 'partly'],
    // Without a plan a red run that nothing has passed since is a part that is missing.
    ['one project red, an edit, another one green', [bad(`${ALL} --project node`, 300, 'old'), edit, good(`${ALL} --project web`, 500)], undefined, SOME, 'failing'],
    ['the same with a plan of the other one', [bad(`${ALL} --project node`, 300, 'old'), edit, good(`${ALL} --project web`, 500)], [`${ALL} --project web`], PASSED, 'tested'],
    ['one file red, an edit, another one green', [bad(B, 3, 'old'), edit, good(A, 4)], undefined, SOME, 'failing'],
    // It never began: that is no failure.
    ['no such script, on this code', [never('npm run test:unit', 'npm error Missing script: "test:unit"')], undefined, UNSURE, 'unclear'],
    ['no such command, then green', [never('pytest', '(eval):1: command not found: pytest', 127), good('python3 -m pytest', 20)], undefined, PASSED, 'partly'],
    ['no such script, then green, with a plan', [never('npm run test:unit', 'npm error Missing script: "test:unit"'), good('npm test')], ['npm test'], PASSED, 'tested'],
    ['green, then no such script', [good('npm test'), never('npm run test:unit', 'npm error Missing script: "test:unit"')], undefined, UNSURE, 'unclear'],
    ['a repo without tests, and a plan of the types', [never('npm test', 'Error: no test specified', 1, 'old'), edit, good(TYPES, 0)], [TYPES], NONE, 'tested'],
    ['a repo without tests, on later code', [never('npm test', 'npm error Missing script: "test"', 1, 'old'), edit, good(TYPES, 0)], undefined, NONE, 'none'],
    ['red, then the script is gone and the rest is green', [bad('npm run test:e2e', 9), never('npm run test:e2e', 'npm error Missing script: "test:e2e"'), good('npm test')], ['npm test'], PASSED, 'tested'],
    ['of two commands in one line nobody knows which one never began', [good(TYPES, 0), never(`${TYPES} && npm test`, 'No test files found, exiting with code 1')], [TYPES], UNSURE, 'unclear'],
    ['a suite that does not load is red', [never('npm test', 'SyntaxError: Unexpected token')], undefined, FAILED, 'failing'],
    // Places.
    ['red in a package without a word of main, then green there', [bad('cd web && npm test', 3, 'now', { isOld: true }), good('cd web && npm test', 9, 'now', { dir: 'web' })], undefined, PASSED, 'partly'],
    ['red somewhere, and green in the one package where it runs otherwise', [bad('npm test', 3, 'now', { isOld: true }), good('npm test', 9, 'now', { dir: 'web' })], undefined, SOME, 'partly'],
    ['the same on earlier code', [bad('npm test', 3, 'old', { isOld: true }), edit, good('npm test', 9, 'now', { dir: 'web' })], undefined, SOME, 'partly'],
    ['red in one package, green in another', [bad('npm test', 3, 'now', { dir: 'api' }), good('npm test', 9, 'now', { dir: 'web' })], undefined, FAILED, 'failing'],
    // The first look was too slow, and the fix was none of an editing tool.
    ['red seen only at its end, then all green', [bad(B, 3, 'old', { before: undefined }), good('npm test')], ['npm test'], PASSED, 'tested'],
    // Nothing on this code.
    ['red, and an edit since', [bad(ALL, 3, 'old'), edit], undefined, BEFORE, 'failing'],
    ['red, then green, and an edit since', [bad(A, 3, 'old'), good(ALL, 90, 'old'), edit], undefined, EARLIER, 'failing'],
    ['green, and an edit since', [good(ALL, 90, 'old'), edit], [ALL], EARLIER, 'old'],
    ['nothing at all', [], undefined, NONE, 'none'],
    ['only from before the app kept results', [good(ALL, 90, 'now', { isBare: true }), good(`${A} | tail`, 3, 'now', { isBare: true })], undefined, UNRECORDED, 'unrecorded'],
    ['the same, and an edit since', [good(ALL, 90, 'now', { isBare: true }), edit], undefined, NONE, 'unrecorded'],
    ['the same, and one file green now', [good(ALL, 90, 'now', { isBare: true }), good(A, 3)], undefined, SOME, 'partly'],
    ['one of them ended with an error', [bad(ALL, 90, 'now', { isBare: true })], undefined, UNSURE, 'unclear'],
    ['only types, which are no test', [good(TYPES, 0)], undefined, NONE, 'none'],
    ['only types red', [good(ALL), bad(TYPES, 0)], undefined, PASSED, 'failing'],
    // What nobody can tell.
    ['behind a pipe', [good(`${ALL} | tail -5`)], undefined, UNSURE, 'unclear'],
    ['behind a pipe, and an edit since', [good(`${ALL} | tail -5`, 90, 'old'), edit], undefined, EARLIER, 'unclear'],
    ['in another folder', [good(`cd ../main && ${ALL}`, 90, 'now', { dir: undefined, before: undefined, after: undefined })], undefined, UNSURE, 'unclear'],
    ['without a look before it', [good(ALL, 90, 'now', { before: undefined })], undefined, UNSURE, 'unclear'],
    ['the code changed while it ran', [good(ALL, 90, 'old', { after: 'now' })], undefined, UNSURE, 'old'],
    ['it runs', [[ALL, 'now', 0, 0, { isOpen: true }]], undefined, 'Tests are running', 'testing']
  ])('%s', (_name, steps, plan, words, overall) => {
    const t = judge(steps, plan)
    expect([testFact(t).words, t.overall]).toEqual([words, overall])
  })

  it('in the background say nothing for as long as they run, and end with the turn that has no command left', () => {
    const go = (isOver: boolean, now: string): string => {
      const log = createLog()
      log.run(ALL, { before: 'c1', after: 'c1', output: output(90, 0) })
      log.run('npm run e2e', { before: 'c2', after: 'c2', output: '', input: { run_in_background: true }, response: { backgroundTaskId: 'b' } })
      log.hook('Stop', { background_tasks: isOver ? [] : [{ id: 'b', type: 'shell', status: 'running' }] })
      log.run(TYPES, { before: 'c3', after: 'c3', output: 'done' })
      return testFact(judgeTesting({ events: log.events, plan: null, ticks: [], look: { at: log.now() + 1, tree: now }, isAlive: true, folder: FOLDER })).words
    }
    // It began on other code, and this one was back while it ran.
    expect(go(false, 'c1')).toBe(UNSURE)
    expect(go(true, 'c1')).toBe(UNSURE)
    // On code that came after its end it says nothing any more.
    expect(go(true, 'c4')).toBe(NONE)
    expect(go(false, 'c4')).toBe(UNSURE)
  })

  it('that are looked at are not judged before the look is there, and one that fails says nothing', () => {
    for (const steps of [[good(ALL)], [bad(ALL)]]) {
      expect(judge(steps, undefined, { look: 'none' })).toMatchObject({ needsLook: true })
      expect(testFact(judge(steps, undefined, { look: 'none' })).words).toBe('Looking at the code')
    }
    expect(testFact(judge([good(ALL)], undefined, { look: 'blind' })).words).toBe(UNSURE)
    expect(testFact(judge([bad(ALL)], undefined, { look: 'blind' })).words).toBe('The last run of the tests failed')
  })
})

const saw = (over: Partial<Saw> = {}): Saw => ({ at: 1, hasChange: true, commits: 2, uncommitted: 0, unpushed: 0, ...over })
const [passed, none, failed, old, part, unsure, busy] = [judge([good(ALL)]), judge([]), judge([bad(ALL)]), judge([good(ALL, 90, 'old'), edit]), judge([good(A, 3)], [A, B]), judge([good(`${ALL} | tail`)]), judge([good(ALL)], undefined, { look: 'none' })]
const before = judge([bad(ALL, 3, 'old'), edit])
const unrecorded = judge([good(ALL, 90, 'now', { isBare: true })])
const words = (t: Testing, s: Saw): string[] => sawParts(t, s).map((p) => p.differs ?? p.words)

describe('the line', () => {
  it('says each fact, and nothing of what nobody knows', () => {
    expect(words(passed, saw({ uncommitted: 3, unpushed: 2 }))).toEqual(['Tests passed on this code', '3 files not committed', '2 commits not pushed, by the last fetch'])
    expect(words(none, saw({ uncommitted: 1, unpushed: 1 }))).toEqual(['The app saw no test on this code', '1 file not committed', '1 commit not pushed, by the last fetch'])
    expect(words(passed, saw())).toEqual(['Tests passed on this code', 'All committed', 'Pushed, by the last fetch'])
    // No commit yet, so there is nothing to push; and without a server nobody can say.
    expect(words(passed, saw({ commits: 0, uncommitted: 2 }))).toEqual(['Tests passed on this code', '2 files not committed'])
    expect(sawParts(passed, { at: 1, hasChange: true, commits: 1, uncommitted: 0 }).map((p) => p.is)).toEqual(['tests', 'committed'])
    expect(sawParts(passed, { at: 1, hasChange: true, commits: 1 }).map((p) => p.is)).toEqual(['tests'])
    expect(words(passed, saw({ pull: { name: 'acme/shop #12', state: 'draft', head: 'x', readAt: 1 } })).at(-1)).toBe('acme/shop #12 was a draft')
  })

  it('has the time at which the user read the pull request beside how it stood then', () => {
    const [at] = sawParts(passed, saw({ pull: { name: 'acme/shop #12', state: 'open', head: 'x', readAt: 5 } })).slice(-1)
    expect(at).toMatchObject({ is: 'pull', words: 'acme/shop #12 was open', readAt: 5 })
    for (const p of sawParts(passed, saw())) expect(p).not.toHaveProperty('readAt')
  })

  it('says of how many files nobody can tell, and then never that all is committed', () => {
    const committed = (over: Partial<Saw>): string | undefined => sawParts(passed, saw(over)).find((p) => p.is === 'committed')?.words
    expect(committed({ untold: 1 })).toBe('1 file that the app cannot tell')
    expect(committed({ untold: 2 })).toBe('2 files that the app cannot tell')
    expect(committed({ uncommitted: 2, untold: 1 })).toBe('2 files not committed, and 1 that the app cannot tell')
    expect(sawParts(passed, saw({ untold: 1 }))[1]).toMatchObject({ sign: 'open', why: expect.stringContaining('Git LFS') as string })
  })

  it('names what git is in the middle of, and then never that all is committed', () => {
    expect(words(passed, saw({ halfDone: 'rebase' }))).toEqual(['Tests passed on this code', 'A rebase is half done', 'Pushed, by the last fetch'])
    expect(words(passed, saw({ halfDone: 'cherry-pick', uncommitted: 1 }))).toEqual(['Tests passed on this code', 'A cherry-pick is half done', '1 file not committed', 'Pushed, by the last fetch'])
  })

  it('has green only for what the app saw itself: tests that passed', () => {
    const signs = (t: Testing, s: Saw): string[] => sawParts(t, s).map((p) => p.sign)
    expect(signs(passed, saw())).toEqual(['passed', 'done', 'done'])
    expect(signs(failed, saw({ uncommitted: 1, unpushed: 1 }))).toEqual(['failed', 'open', 'open'])
    for (const t of [none, old, part, unsure, unrecorded, busy]) expect(signs(t, saw())[0]).toBe('open')
  })
})

describe("Claude's word", () => {
  it.each<[string, Testing, Partial<Saw>, NonNullable<Saw['claims']>, string | undefined]>([
    ['passed, and none was seen', none, {}, { tests: 'passed' }, 'Claude says the tests passed. The app saw none on this code.'],
    ['passed, and they ran on earlier code', old, {}, { tests: 'passed' }, 'Claude says the tests passed. The app saw none on this code.'],
    ['passed, and they failed', failed, {}, { tests: 'passed' }, 'Claude says the tests passed. The app saw them fail on this code.'],
    ['passed, and the last run failed on earlier code', before, {}, { tests: 'passed' }, 'Claude says the tests passed. The app saw none on this code.'],
    ['failed, and they passed', passed, {}, { tests: 'failed' }, 'Claude says the tests failed. The app saw them pass on this code.'],
    ['failed, and none was seen', none, {}, { tests: 'failed' }, 'Claude says the tests failed. The app saw none on this code.'],
    ['not run, and they passed', passed, {}, { tests: 'not run' }, 'Claude says no test ran. The app saw some pass on this code.'],
    ['not run, and some passed', part, {}, { tests: 'not run' }, 'Claude says no test ran. The app saw some pass on this code.'],
    ['committed, and files are not', passed, { uncommitted: 3 }, { committed: 'yes' }, 'Claude says all is committed. The app saw 3 files that are not.'],
    ['committed, and one file is not', passed, { uncommitted: 1 }, { committed: 'yes' }, 'Claude says all is committed. The app saw 1 file that is not.'],
    ['not committed, and all is', passed, {}, { committed: 'no' }, 'Claude says not all is committed. The app saw nothing left to commit.'],
    ['pushed, and commits are not', passed, { unpushed: 2 }, { pushed: 'yes' }, 'Claude says it is pushed. By the last fetch, 2 commits are not on the server.'],
    ['pushed, and one commit is not', passed, { unpushed: 1 }, { pushed: 'yes' }, 'Claude says it is pushed. By the last fetch, 1 commit is not on the server.'],
    ['not pushed, and all is', passed, {}, { pushed: 'no' }, 'Claude says it is not pushed. By the last fetch, all its commits are on the server.'],
    // Where they agree, nothing more is said.
    ['passed, and they did', passed, {}, { tests: 'passed', committed: 'yes', pushed: 'yes' }, undefined],
    ['failed, and they did', failed, {}, { tests: 'failed' }, undefined],
    ['not run, and none was seen', none, { uncommitted: 2, unpushed: 1 }, { tests: 'not run', committed: 'no', pushed: 'no' }, undefined],
    ['not run, and they failed', failed, {}, { tests: 'not run' }, 'Claude says no test ran. The app saw some fail on this code.'],
    ['not run, and the last run failed on earlier code', before, {}, { tests: 'not run' }, undefined],
    ['failed, and the last run failed on earlier code', before, {}, { tests: 'failed' }, undefined],
    ['not run, and they ran on earlier code', old, {}, { tests: 'not run' }, undefined],
    // Without a fact there is no comparison.
    ['passed, and only a part was seen', part, {}, { tests: 'passed' }, undefined],
    ['passed, and nobody can tell', unsure, {}, { tests: 'passed' }, undefined],
    ['passed, and no result was recorded', unrecorded, {}, { tests: 'passed' }, undefined],
    ['failed, and no result was recorded', unrecorded, {}, { tests: 'failed' }, undefined],
    ['passed, and the code is being looked at', busy, {}, { tests: 'passed' }, undefined],
    ['committed, and of one file nobody can tell', passed, { untold: 1 }, { committed: 'yes' }, undefined],
    ['not committed, and of one file nobody can tell', passed, { untold: 1 }, { committed: 'no' }, undefined],
    ['committed, and of one file nobody can tell while others are not', passed, { uncommitted: 2, untold: 1 }, { committed: 'yes' }, undefined],
    ['not committed, in the middle of a merge', passed, { halfDone: 'merge' }, { committed: 'no' }, undefined],
    ['pushed, and there is no commit yet', passed, { commits: 0, unpushed: 2 }, { pushed: 'yes' }, undefined],
    ['nothing at all', none, { uncommitted: 3, unpushed: 2 }, {}, undefined]
  ])('%s', (_name, t, over, claims, differs) => {
    expect(sawParts(t, saw({ ...over, claims })).flatMap((p) => p.differs ?? [])).toEqual(differs === undefined ? [] : [differs])
  })

  it('on the tests is old once a run began after it, also on the same code', () => {
    const said = (claimsAt: number): string[] => sawParts(failed, saw({ claims: { tests: 'passed', committed: 'no' }, claimsAt })).flatMap((p) => p.differs ?? [])
    expect(said(1e9)).toHaveLength(2)
    expect(said(0)).toEqual(['Claude says not all is committed. The app saw nothing left to commit.'])
  })

  it('is held against no failure when the same code passed after it: one of the two tells, and nobody knows which', () => {
    const mixed = judge([bad(A), good('npm test')])
    expect([testFact(mixed).words, says(mixed, 'passed'), says(mixed, 'failed')]).toEqual([FAILED, undefined, undefined])
  })

  it('is held against no pass after which a run failed or was unclear, and against none that failed on this code before one that nobody can tell', () => {
    for (const after of [bad(ALL, 80, 'now', unseen), bad(A, 3, 'now', unseen), bad(`${ALL} | tail -5`, 80), good(`${ALL} | tail -5`, 90, 'now', unseen)]) for (const plan of [undefined, [ALL]]) expect(says(judge([good(ALL), after], plan), 'failed')).toBeUndefined()
    expect(says(judge([good(ALL), bad(ALL, 80, 'now', unseen)]), 'passed')).toBe('Claude says the tests passed. The last run that the app saw failed.')
    for (const said of ['passed', 'failed'] as const) {
      expect(says(judge([good(ALL), good(`${ALL} | tail -5`)]), said)).toBeUndefined()
      expect(says(judge([bad(ALL), good(ALL, 90, 'now', unseen)]), said)).toBeUndefined()
      expect(says(judge([bad(ALL), good(`${ALL} | tail -5`)]), said)).toBeUndefined()
    }
  })

  it('without git there is nothing to hold it against', () => {
    expect(sawParts(unsure, { at: 1, hasChange: true, claims: { tests: 'passed', committed: 'yes', pushed: 'yes' } }).flatMap((p) => p.differs ?? [])).toEqual([])
  })

  it('is never called wrong', () => {
    for (const t of [passed, none, failed, old]) for (const tests of ['passed', 'failed', 'not run'] as const) for (const yes of ['yes', 'no'] as const) expect(words(t, saw({ uncommitted: 1, claims: { tests, committed: yes, pushed: yes } })).join(' ')).not.toMatch(/\b(wrong|false|lies?|lied|incorrect|mistaken|not true)\b/i)
  })
})
