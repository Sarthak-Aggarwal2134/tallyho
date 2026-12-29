// Random logs, and beside each a model of its own that knows which tests a command really runs and what became of them. The judge knows only the words
// of a command and what the app was told. The app has three answers: green by proof, red by proof, and "cannot tell" for everything else.
import { describe, expect, it } from 'vitest'
import { sawParts, testFact } from '@shared/saw'
import { judgeTesting, type Testing } from '@shared/testing/judge'
import type { TestPlan } from '@shared/testing/plan'
import { seeded } from '../random'
import { createLog, FOLDER, type RunOptions } from './log'

const SEEDS = Number(process.env['SEEDS'] ?? 6000)
/** For more than about 200,000, one block after the other. */
const FIRST = Number(process.env['FIRST'] ?? 1)
const ALL = 'npx vitest run'
const TYPES = 'npx tsc --noEmit'

interface Command {
  text: string
  /** The tests that it really runs. */
  tests: string[]
  /**
   * `hidden`: its end says nothing of them. `unknown`: the app does not know the program. `gone`: there is no such command. `elsewhere`: it runs in the
   * worktree of a helper, where the app does not see the code.
   */
  is?: 'hidden' | 'unknown' | 'gone' | 'elsewhere'
  /** Which thing it tests, for whoever reads the list, and where, both written by hand: nothing of this model asks the app how it reads a line. */
  thing?: string
  folder?: string
  /** Where its line begins, as main writes it. */
  dir?: string
  facts?: RunOptions['facts']
}
const UNIT = ['a', 'b']
const TREE = (n: number): Command => ({ text: ALL, tests: [`h${n}`], is: 'elsewhere', folder: `helper ${n}`, facts: { doubt: 'helperTree', place: `.claude/worktrees/agent-${n}` } })
const E2E = ['e1', 'e2', 'e3']
const COMMANDS: Command[] = [
  { text: ALL, tests: UNIT, thing: ALL },
  { text: ALL, tests: UNIT, thing: ALL },
  { text: ALL, tests: UNIT, thing: ALL },
  { text: `${ALL} tests/a.test.ts`, tests: ['a'] },
  { text: `${ALL} tests/b.test.ts`, tests: ['b'] },
  { text: `${ALL} --reporter=verbose tests/b.test.ts`, tests: ['b'], thing: `${ALL} tests/b.test.ts` },
  { text: `${ALL} tests/a.test.ts tests/b.test.ts`, tests: UNIT },
  { text: `${ALL} | tail -5`, tests: UNIT, is: 'hidden', thing: ALL },
  { text: 'for i in 1 2; do npx vitest run; done', tests: UNIT, is: 'hidden', thing: ALL },
  { text: 'npm test', tests: UNIT, facts: { isTest: true, runs: 'vitest run' } },
  { text: 'npm test', tests: UNIT, facts: { isTest: true, runs: 'vitest run' } },
  { text: 'TZ=UTC npm test', tests: UNIT, facts: { isTest: true, runs: 'vitest run' } },
  // Of these a flag makes another set of tests, not a smaller one.
  { text: `${ALL} --config vitest.e2e.config.ts`, tests: E2E },
  { text: `${ALL} --config vitest.e2e.config.ts tests/e1.test.ts`, tests: ['e1'] },
  { text: 'go test ./...', tests: ['g1', 'g2'] },
  { text: 'go test', tests: ['g1'] },
  // Other packages, and one of them by its folder.
  { text: 'pnpm --filter web test', tests: ['w'], facts: { isTest: true } },
  { text: 'cd packages/web && npm test', tests: ['w'], dir: 'packages/web', folder: 'web', thing: 'npm test', facts: { isTest: true } },
  // The same folder, and what the line itself has to say of it: `dir` is where it begins.
  { text: 'npm --prefix packages/web test 2>&1 | tail -5', tests: ['w'], is: 'hidden', folder: 'web', thing: 'npm test', facts: { isTest: true } },
  { text: '(cd packages/web && npm test)', tests: ['w'], is: 'hidden', folder: 'web', thing: 'npm test', facts: { isTest: true } },
  { text: `source .env && cd packages/api && ${ALL}`, tests: ['p'], is: 'hidden', folder: 'api', thing: ALL },
  { text: `cd packages/api && ${ALL}`, tests: ['p'], dir: 'packages/api', folder: 'api', thing: ALL },
  // Nobody can tell where, and no two of them are known to be of one place.
  { text: `cd "$WHERE" && ${ALL}`, tests: ['x'], is: 'hidden', folder: '?', thing: ALL },
  TREE(1),
  TREE(2),
  { text: 'node scripts/run-tests.js', tests: [...UNIT, 'w'], is: 'unknown' },
  { text: 'npm run test:gone', tests: [], is: 'gone' }
]
/** An older version wrote nothing down of a folder, so its days have none that only main could name. */
const THERE = COMMANDS.filter((c) => c.is !== 'elsewhere')
/** What somebody can run to have an end of it: whole suites, by their own names. No file that is gone, and nothing that never began. */
const SUITES = COMMANDS.filter((c, i) => c.is === undefined && !/tests\//.test(c.text) && c.text !== 'go test' && COMMANDS.findIndex((x) => x.text === c.text) === i)
/** They have words of tests in them, and run none. */
const NOISE = ['git add tests/a.test.ts && git commit -m "add tests"', 'cat tests/a.test.ts | head -50', 'ls tests', 'rm -rf test-results', 'npm install --save-dev jest', "grep -rn 'test(' src", 'npx vitest --version']
const GONE = 'Exit code 1\nnpm error Missing script: "test:gone"'
const output = (passed: number, failed: number): string => ` Test Files  1 passed (1)\n      Tests  ${failed ? `${failed} failed | ` : ''}${passed ? `${passed} passed ` : ''}(${passed + failed})\n`

/** What happened, and what the app was told of it. */
interface Run {
  command: Command
  before: string | undefined
  after: string | undefined
  /** Every code that was there while it ran. */
  codes: Set<string>
  /** From a version that kept no results: it was over, and at most it was an error. */
  isBare?: true
  isBadBare?: true
  /** As far as its own end tells: red or green is only what was seen to end so, by a program that the app knows. */
  says: 'passed' | 'failed' | 'nothing'
  /** What the app was told of it speaks of a failure, whether that proves one or not. */
  tellsFailure?: true
  /** Of a program that the app does not know: that is all that can be seen of it. */
  endedWell?: true
  isOld?: boolean
  id?: string
}
interface World {
  runs: Run[]
  /** Undefined: the app has not looked, or could not. */
  now: string | undefined
  /** The code of now was there before, and then another one. */
  isBack: boolean
  hasTypes: boolean
  plan: string[] | undefined
  testing: Testing
  /** The same log without what only looks like tests, and without what he said No to. */
  quiet: Testing
  /** He said No to a step of the plan: the tab says that of it, for as long as it has no other run. */
  hasRefusedStep: boolean
  /** After each whole suite has passed on the code of now, and what is gone was tried once more. */
  ended: Testing
  story: string
}

type Log = ReturnType<typeof createLog>
/** Something that a log is told of. `calls`: those that have begun, by the number of their run. */
type Told = (log: Log, calls: Map<number, { id: string; end(): void }>) => void

function play(seed: number): World {
  const r = seeded(seed)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)] as T
  /** All that happens, first here and then in each log that is made of it. */
  const told: Array<{ is: Told; isNoise?: true }> = []
  const tell = (is: Told): void => void told.push({ is })
  const runs: Run[] = []
  const refused: Command[] = []
  const story: string[] = []

  const history = ['c0']
  const code = (): string => history.at(-1)!
  const going = new Set<Run>()
  /** Three codes in all, so that one of them often comes back. */
  const change = (): void => {
    history.push(pick(['c0', 'c1', 'c2'].filter((c) => c !== code())))
    for (const run of going) run.codes.add(code())
  }
  /** What each test does on each code, but for one time in twelve. */
  const isRed = new Map<string, boolean>()
  const fails = (test: string): boolean => {
    const key = `${code()} ${test}`
    if (!isRed.has(key)) isRed.set(key, r() < 0.3)
    return r() < 0.08 ? !isRed.get(key) : isRed.get(key)!
  }

  /** What is still to end. */
  const open: Array<() => void> = []
  function run(): void {
    const command = pick(COMMANDS)
    const n = runs.length
    const [seesBefore, seesAfter] = pick([[true, true], [true, true], [true, true], [true, true], [true, true], [true, true], [false, false], [true, false], [false, true]] as const)
    const helper = r() < 0.3 ? pick(['h1', 'h2']) : undefined
    const isElsewhere = command.is === 'elsewhere'
    const how = command.is === 'gone' || r() < 0.84 ? 'whole' : pick(['cut', 'lost', 'background', 'refused'] as const)
    const it: Run = { command, before: seesBefore && !isElsewhere ? code() : undefined, after: undefined, codes: new Set([isElsewhere ? 'that of a helper' : code()]), says: 'nothing' }
    // Without any word of main at its beginning, as in the log of an older version.
    const isOld = !seesBefore && r() < 0.3 && !isElsewhere
    const o: RunOptions = { before: it.before, ...(command.dir !== undefined && { dir: command.dir }), ...(isElsewhere && { dir: undefined }), ...(command.facts && { facts: command.facts }), ...(helper && { agentId: helper }), ...(isOld && { isOld }) }
    const word = `${command.text}${helper ? ` by ${helper}` : ''}`
    if (how === 'refused') {
      // It never ran, so it is as if it had never been asked for.
      const is: Told = (l) => {
        const { id } = l.begin(command.text, { ...o, isOld: true })
        const at = l.now()
        l.hook('PermissionRequest', { tool_name: 'Bash', tool_input: { command: command.text }, ...(helper && { agent_id: helper }) })
        l.add({ kind: 'question-answered', at: l.later(), sessionId: 's', question: `${id}@${at}`, said: 'no' })
      }
      told.push({ is, isNoise: true })
      refused.push(command)
      return void story.push(`No to ${word}`)
    }
    runs.push(Object.assign(it, { isOld }))
    if (!isElsewhere) going.add(it)
    if (how === 'background') {
      tell((l) => void (it.id = l.run(command.text, { ...o, after: it.before, input: { run_in_background: true }, output: '', response: { backgroundTaskId: 'b' } })))
      open.push(() => {
        going.delete(it)
        tell((l) => l.hook('Stop', {}))
        story.push(`${word} is over in the background`)
      })
      return void story.push(`${word} begins in the background on ${code()}`)
    }
    const failed = command.tests.filter(fails).length
    const size = command.tests.length * 5
    tell((l, calls) => {
      const call = l.begin(command.text, o)
      it.id = call.id
      calls.set(n, call)
    })
    story.push(`${word} begins, seen ${it.before ?? '?'}`)
    const finish = (): void => {
      going.delete(it)
      it.after = seesAfter && how !== 'lost' && !isOld && !isElsewhere ? code() : undefined
      // Its beginning has been told by then, and its end reads what became of it.
      const text = output(size - failed, failed)
      Object.assign(o, { after: it.after }, command.is === 'gone' ? { error: GONE } : how === 'cut' ? { output: text, response: { interrupted: true } } : failed > 0 && command.is !== 'hidden' ? { error: `Exit code 1\n${text}` } : { output: text })
      if (command.is === undefined && how === 'whole') it.says = failed > 0 ? 'failed' : 'passed'
      if (failed > 0 && how !== 'lost') it.tellsFailure = true
      if (failed === 0 && how === 'whole' && command.is === 'unknown') it.endedWell = true
      if (how === 'lost') tell((l) => (helper ? l.hook('SubagentStop', { agent_id: helper, agent_type: 'Explore' }) : l.hook('Interrupt')))
      else tell((_l, calls) => calls.get(n)!.end())
      story.push(`${word} ${how === 'whole' ? (command.is ?? it.says) : how}, seen ${it.after ?? '?'} at its end`)
    }
    if (r() < 0.75) finish()
    else open.push(finish)
  }

  // One log in four begins with days of an older version. Its own dice, so that all that follows is as it is without them.
  const old = seeded(seed + 1e9)
  const isOldLog = old() < 0.25
  /** Nothing ran since: the ticket was finished before the app kept results. */
  const isQuiet = isOldLog && old() < 0.2
  for (let i = isOldLog ? 1 + Math.floor(old() * 3) : 0; i > 0; i--) {
    const command = THERE[Math.floor(old() * THERE.length)]!
    const isBad = old() < 0.15
    runs.push({ command, before: undefined, after: undefined, codes: new Set([code()]), says: 'nothing', isBare: true, ...(isBad && { isBadBare: true, tellsFailure: true }) })
    const it = runs.at(-1)!
    tell((l) => void (it.id = l.run(command.text, { isBare: true, ...(isBad && { error: 'Exit code 1\nfailed' }) })))
    story.push(`${command.text} ${isBad ? 'red ' : ''}in an older version`)
    if (old() < 0.3) {
      change()
      tell((l) => l.call('Edit', { file_path: `${FOLDER}/src/a.ts` }))
      story.push(`edit to ${code()}`)
    }
  }

  // Another app is another start of Claude Code.
  if (isOldLog) tell((l) => l.hook('SessionStart', { source: 'resume' }))

  const removed: string[] = []
  let hasTypes = false
  for (let i = isQuiet ? 0 : 1 + Math.floor(r() * 10); i > 0; i--) {
    const dice = r()
    if (open.length > 0 && r() < 0.4) open.shift()!()
    if (dice < 0.2) {
      change()
      tell((l) => l.call('Edit', { file_path: `${FOLDER}/src/a.ts` }))
      story.push(`edit to ${code()}`)
    } else if (dice < 0.27) {
      // Nothing says that this has changed a file.
      change()
      tell((l) => l.call('Bash', { command: 'sed -i s/a/b/ src/a.ts' }))
      story.push(`${code()} by sed`)
    } else if (dice < 0.33) {
      const command = pick(NOISE)
      told.push({ is: (l) => l.call('Bash', { command }), isNoise: true })
      story.push(command)
    } else if (dice < 0.38) {
      const [on, bad] = [code(), r() < 0.4]
      hasTypes ||= bad
      tell((l) => l.run(TYPES, { before: on, after: on, ...(bad ? { error: 'Exit code 1\nerror' } : { output: '' }) }))
      story.push(`types ${bad ? 'red' : 'green'} on ${on}`)
    } else if (dice < 0.42) {
      const { text } = pick(COMMANDS)
      removed.push(text)
      tell((l) => void outAt.set(l, [...(outAt.get(l) ?? []), { step: { name: text, command: text }, at: l.later() }]))
      story.push(`"${text}" is taken out of the plan`)
    } else run()
  }
  for (const end of open.splice(0)) end()
  const outAt = new Map<Log, NonNullable<TestPlan['removed']>>()

  const plan = pick([undefined, undefined, [ALL], [`${ALL} tests/a.test.ts`], [`${ALL} tests/a.test.ts`, `${ALL} tests/b.test.ts`], ['npm test'], [TYPES], [ALL, TYPES], ['npm test', 'cd packages/web && npm test']])
  const steps = (plan ?? []).map((command) => ({ name: command, command }))
  const kind = r() < 0.75 ? 'there' : pick(['none', 'blind', 'stale'] as const)
  const now = kind === 'there' ? code() : undefined
  const make = (all: typeof told): Log => {
    const [l, calls] = [createLog(), new Map<number, { id: string; end(): void }>()]
    for (const { is } of all) is(l, calls)
    return l
  }
  const judge = (l: Log, look: typeof kind = kind): Testing => {
    const out = (outAt.get(l) ?? []).filter((x) => !plan?.includes(x.step.command!))
    return judgeTesting({
      events: l.events,
      plan: plan ? { steps, updatedAt: 1, ...(out.length > 0 && { removed: out }) } : null,
      ticks: [],
      look: look === 'none' ? undefined : look === 'stale' ? { at: 1, tree: code() } : { at: l.now() + 1e6, ...(look === 'blind' ? { problem: 'failed' as const } : { tree: code() }) },
      isAlive: true,
      folder: FOLDER
    })
  }
  const testing = judge(make(told))
  // The log without the noise gives them other ids.
  const ids = runs.map((run) => run.id)
  const calm = make(told.filter((t) => !t.isNoise))
  const quiet = judge(calm)
  // What "Ask Claude to run what is left" asks for, and every suite that there is. Of what is gone he can only find out that it is.
  const on = { before: code(), after: code() }
  for (const c of COMMANDS) if (c.is === 'gone') calm.run(c.text, { ...on, error: GONE })
  for (const c of [...SUITES, ...COMMANDS.filter((x) => plan?.includes(x.text))]) calm.run(c.text, { ...on, output: output(c.tests.length * 5, 0), ...(c.dir !== undefined && { dir: c.dir }), ...(c.facts && { facts: c.facts }) })
  calm.run(TYPES, { ...on, output: '' })
  runs.forEach((run, i) => Object.assign(run, { id: ids[i] }))
  return {
    runs, now, hasTypes, plan, testing, quiet, hasRefusedStep: refused.some((c) => plan?.some((step) => c.text.includes(step) || COMMANDS.some((x) => x.text === step && x.folder === c.folder && (x.thing ?? x.text) === (c.thing ?? c.text)))), ended: judge(calm, 'there'),
    isBack: history.slice(history.indexOf(code())).some((c) => c !== code()),
    story: `Seed ${seed}, plan ${plan?.join(' + ') ?? 'none'}: ${story.join('; ')}; now ${now ?? `not known (${kind})`}. The line: ${testing.tests.is}, the tab: ${testing.overall}`
  }
}

/** What can be known of the runs, by the tests in them. */
function known({ runs, now }: World) {
  // Code that was changed and put back while a run went on looks to the app as if it had stayed.
  const isOnNow = (r: Run): boolean => now !== undefined && r.before === now && r.after === now
  const good = runs.filter((r) => r.says === 'passed' && isOnNow(r))
  const after = (r: Run): Run[] => runs.slice(runs.indexOf(r) + 1)
  /** Every test of it passed since. */
  const isMadeGood = (r: Run): boolean => after(r).some((g) => good.includes(g) && r.command.tests.every((t) => g.command.tests.includes(t)))
  // Nor can it know of code that was there only between its two looks.
  const canBeOfNow = (r: Run): boolean => now === undefined || (r.codes.has(now) && [r.before, r.after].some((code) => code === undefined || code === now))
  const red = runs.filter((r) => r.says === 'failed')
  const isSeenOther = (r: Run): boolean => now !== undefined && !r.codes.has(now)
  /** The last one that began to test. */
  const last = runs.findLast((r) => r.command.is !== 'gone')
  return { good, red, last, isSeenOther, after, isOnNow, isMadeGood, canBeOfNow, bad: runs.filter((r) => r.says !== 'passed' && canBeOfNow(r) && !isMadeGood(r)) }
}

/**
 * What it told of a failure is no news any more: the same tests, or more, were seen to pass whole after it, on one code that the app saw before and after.
 * Only the words of a command say to the app which tests it runs, so of two that share none of them it cannot know this.
 */
const isAnswered = ({ runs }: World, r: Run): boolean => runs.slice(runs.indexOf(r) + 1).some((g) => (g.endedWell && g.command === r.command) || (g.says === 'passed' && g.before !== undefined && g.before === g.after && r.command.tests.every((t) => g.command.tests.includes(t))))
const thingOf = ({ command: { thing, text, folder = '' } }: Run): string => `${folder}: ${thing ?? text}`

/** The first few that break it, as somebody can read them. */
const broken = (all: World[], isBroken: (w: World) => boolean): string[] => all.filter(isBroken).map((w) => w.story)
const none = (stories: string[]): void => expect(stories.length === 0 ? [] : [`${stories.length} of ${SEEDS}`, ...stories.sort((a, b) => a.length - b.length).slice(0, 4)]).toEqual([])

describe('random logs', () => {
  const all = Array.from({ length: SEEDS }, (_, i) => play(i + FIRST))
  const line = (w: World) => w.testing.tests.is
  const isRedLine = (t: Testing): boolean => t.tests.is.startsWith('failed')

  it('the line is green only when tests passed on this code, and no run that began since can have failed on it', () => {
    none(broken(all, (w) => ['passed', 'part'].includes(line(w)) && !known(w).good.some((g) => !known(w).after(g).some((r) => known(w).bad.includes(r)))))
  })
  it('nor is it while a red run stands that can be of this code, or without a plan one on any code', () => {
    none(broken(all, (w) => line(w) === 'passed' && !w.isBack && known(w).red.some((r) => known(w).bad.includes(r))))
    none(broken(all, (w) => line(w) === 'passed' && w.plan === undefined && known(w).red.some((r) => !known(w).isMadeGood(r) && !(known(w).isSeenOther(r) && known(w).good.some((g) => r.command.tests.every((t) => g.command.tests.includes(t)))))))
  })
  it('green in the line and "failing" in the tab never stand together, unless a check that is no test failed', () => {
    none(broken(all, (w) => line(w) === 'passed' && w.testing.overall === 'failing' && !w.testing.steps.some((s) => s.state === 'failed' && s.command === TYPES)))
  })
  it('a step that is green in the tab is so by a run of it on this code', () => {
    none(broken(all, (w) => w.testing.steps.some((s) => s.state === 'passed' && s.command !== TYPES && !known(w).good.some((g) => g.command.text === s.command))))
  })
  it('"failed" in the line and "tested" in the tab never stand together', () => {
    none(broken(all, (w) => isRedLine(w.testing) && w.testing.overall === 'tested'))
  })

  it('each word of the line is so', () => {
    const isSo: Record<string, (w: World) => boolean> = {
      failed: (w) => known(w).red.some((r) => known(w).canBeOfNow(r)),
      'failed-last': (w) => known(w).last?.says === 'failed',
      'failed-before': (w) => known(w).last?.says === 'failed' && known(w).good.length === 0 && (w.isBack || !known(w).canBeOfNow(known(w).last!)),
      old: (w) => known(w).last !== undefined && (w.isBack || !w.runs.some(known(w).canBeOfNow)),
      none: isUnseen,
      unrecorded: (w) => w.runs.length > 0 && w.runs.every((r) => r.isBare && !r.isBadBare)
    }
    none(broken(all, (w) => isSo[line(w)]?.(w) === false))
  })
  /** The app saw no run on this code. Without a look it knows that only where there was none at all. */
  const isUnseen = (w: World): boolean => (w.now === undefined ? !w.runs.length : !w.runs.some((r) => r.before === w.now || r.after === w.now))

  it("Claude's word is held only against what is certain", () => {
    const differs = (w: World, tests: 'passed' | 'failed' | 'not run'): boolean => sawParts(w.testing, { at: 1, hasChange: true, claims: { tests } })[0]!.differs !== undefined
    /** Red on this code, and nothing since that can be of this code and did not fail. */
    const isRed = (w: World): boolean => known(w).red.some((r) => known(w).isOnNow(r) && !known(w).after(r).some((x) => x.says !== 'failed' && known(w).canBeOfNow(x) && x.command.is !== 'gone'))
    none(broken(all, (w) => differs(w, 'failed') && line(w) !== 'passed' && !isUnseen(w)))
    none(broken(all, (w) => differs(w, 'passed') && !isRed(w) && known(w).last?.says !== 'failed' && !isUnseen(w)))
    none(broken(all, (w) => differs(w, 'not run') && !w.runs.some((r) => known(w).isOnNow(r) && r.says !== 'nothing')))
  })

  it('no failure that the app was told of is out of sight: it stands on the page without a press, or a newer one of the same', () => {
    const isTold = (w: World, r: Run): boolean => {
      const { hasPlan, steps, others } = w.testing
      const shown = new Set([...steps, ...others].filter((s) => s.tellsFailure).flatMap((s) => [s.run, s.last, s.also, ...(hasPlan && steps.includes(s) ? [...s.runs, ...s.parts] : [])].flatMap((x) => x?.id ?? [])))
      // All that ran where nobody can tell is one entry, also what main was too late to say a word of.
      const isLike = (x: Run): boolean => thingOf(x) === thingOf(r) || (r.command.folder === '?' && x.isOld === true && x.command.thing === r.command.thing)
      const runs = w.runs.slice(w.runs.indexOf(r)).filter((x) => x.tellsFailure && isLike(x))
      return runs.some((x) => shown.has(x.id!))
    }
    none(broken(all, (w) => w.runs.some((r) => r.tellsFailure && !isAnswered(w, r) && !isTold(w, r))))
    // Those that tell of one stand before all others.
    none(broken(all, (w) => [w.testing.hasPlan ? [] : w.testing.steps, w.testing.others].some((list) => list.some((s, i) => s.tellsFailure && list.slice(0, i).some((x) => !x.tellsFailure)))))
    expect(all.filter((w) => w.runs.some((r) => r.tellsFailure && r.says !== 'failed' && !isAnswered(w, r))).length).toBeGreaterThan(SEEDS / 10)
  })
  it('the head is never better than the line, and "partly" and "tested" are words on tests that passed on this code', () => {
    const isTypes = (w: World): boolean => w.plan?.every((command) => command === TYPES) === true
    none(broken(all, (w) => isRedLine(w.testing) && w.testing.overall !== 'failing'))
    none(broken(all, (w) => w.testing.overall === 'partly' && !['passed', 'part'].includes(line(w))))
    none(broken(all, (w) => w.testing.overall === 'tested' && line(w) !== 'passed' && !(isTypes(w) && line(w) === 'none')))
    none(broken(all, (w) => (w.testing.overall === 'partly' || (w.testing.overall === 'tested' && !isTypes(w))) && known(w).good.length === 0))
    // Green in the line needs that nothing told of a failure that can be of this code and that no pass has come after.
    none(broken(all, (w) => line(w) === 'passed' && !w.isBack && w.runs.some((r) => r.tellsFailure && known(w).canBeOfNow(r) && !isAnswered(w, r))))
    for (const is of ['partly', 'tested', 'old', 'failing']) expect([is, all.filter((w) => w.testing.overall === is).length > SEEDS / 400]).toEqual([is, true])
  })

  it('without a plan the list has every run once in its place, and says what the head of the tab says', () => {
    const free = all.filter((w) => w.plan === undefined)
    const steps = (w: World) => w.testing.steps
    none(broken(free, (w) => new Set([...steps(w).flatMap((s) => s.runs), ...w.testing.before].filter((r) => r.command !== TYPES).map((r) => r.id)).size !== w.runs.length))
    // Nobody can take one for another, and a run stands under no two of them, as none of these lines has two tests.
    none(broken(free, (w) => new Set(steps(w).map((s) => `${s.name} ${s.note}`)).size !== steps(w).length))
    none(broken(free, (w) => new Set(steps(w).flatMap((s) => s.runs.map((r) => r.id))).size !== steps(w).flatMap((s) => s.runs).length))
    none(broken(free, (w) => w.testing.overall === 'failing' && !steps(w).some((s) => s.state === 'failed')))
    none(broken(free, (w) => w.testing.overall === 'unclear' && !steps(w).some((s) => s.state === 'unclear' || [s.also, s.last].some((r) => r?.state === 'unclear'))))
    none(broken(free, (w) => w.testing.overall === 'old' && !steps(w).some((s) => s.state === 'old')))
  })
  it('without a plan a failure on this code never vanishes: the tab is failing until it passes, whatever ran since', () => {
    none(broken(all, (w) => w.plan === undefined && known(w).red.some((r) => known(w).isOnNow(r) && r.codes.size === 1 && !known(w).isMadeGood(r)) && w.testing.overall !== 'failing'))
    // Nor is one left without a word that can be of this code. That a code came back nobody saw is what the app cannot know.
    none(broken(all, (w) => w.plan === undefined && !w.isBack && known(w).red.some((r) => known(w).canBeOfNow(r) && !known(w).isMadeGood(r)) && !w.testing.steps.some((s) => s.tellsFailure)))
  })

  it('what ran before the app kept results is no question to anybody, and nobody calls it anything else', () => {
    const old = (w: World): Run[] => w.runs.filter((r) => r.isBare && !r.isBadBare)
    const isOnlyOld = (w: World): boolean => w.plan === undefined && w.runs.length > 0 && old(w).length === w.runs.length
    // Neither says what the other one does not: no sign of doubt, and no word on tests that somebody could look for.
    none(broken(all, (w) => isOnlyOld(w) && !hasOther(w) && (w.testing.overall !== 'unrecorded' || w.testing.steps.length > 0 || !['unrecorded', 'none'].includes(line(w)))))
    none(broken(all, (w) => w.testing.overall === 'unrecorded' && !isOnlyOld(w)))
    none(broken(all, (w) => line(w) === 'unrecorded' && w.plan === undefined && !hasOther(w) && w.testing.overall !== 'unrecorded'))
    // Each is told of, and one that ended with an error is said as what it is.
    none(broken(all, (w) => w.plan === undefined && w.testing.before.length !== old(w).length))
    none(broken(all, (w) => w.plan === undefined && w.testing.before.some((r) => w.testing.steps.some((s) => s.runs.some((x) => x.id === r.id)))))
    expect(all.filter((w) => isOnlyOld(w)).length).toBeGreaterThan(SEEDS / 200)
    expect(all.filter((w) => old(w).length > 0 && w.testing.tests.is === 'part').length).toBeGreaterThan(SEEDS / 200)
  })
  /** Types ran, which are a check and no test. */
  const hasOther = (w: World): boolean => w.testing.steps.some((s) => s.command === TYPES)

  it('what only looks like tests changes nothing, nor does a run that he said No to', () => {
    none(broken(all, (w) => w.quiet.tests.is !== line(w) || (!w.hasRefusedStep && w.quiet.overall !== w.testing.overall)))
  })
  it('nothing is held for good: once every suite that there is has passed on this code, nothing is red any more', () => {
    none(broken(all, ({ ended }) => isRedLine(ended) || ended.overall === 'failing' || ended.outside.length > 0 || ended.takenOut.length > 0))
  })

  it('come to each word often enough to mean it, and to green and "tested" together', () => {
    const count = new Map<string, number>()
    for (const w of all) count.set(line(w), (count.get(line(w)) ?? 0) + 1)
    for (const is of ['passed', 'part', 'failed', 'failed-before', 'failed-last', 'old', 'none', 'unsure', 'unrecorded']) expect([is, (count.get(is) ?? 0) > SEEDS / 200]).toEqual([is, true])
    expect(all.filter((w) => line(w) === 'passed' && w.testing.overall === 'tested').length).toBeGreaterThan(SEEDS / 400)
    expect(all.filter((w) => w.ended.tests.is === 'passed').length).toBeGreaterThan(SEEDS / 4)
    expect(all.every((w) => testFact(w.testing).words !== undefined)).toBe(true)
  })
})
