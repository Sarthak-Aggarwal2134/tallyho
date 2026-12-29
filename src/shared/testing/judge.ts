// Which step of a test plan is what, worked out from the ticket's log, the plan, the ticks and the last look at the code. The tab,
// its mark and the column all ask this. It begins at "Cannot tell": a step passes only when each rule in `judgeRun` says so.
import type { TdEvent } from '../events'
import { callOfQuestion } from '../openQuestions'
import { processGone, runsCommands } from '../status'
import { plainText } from '../sanitize'
import { shorten } from '../text'
import { isAppTool } from '../watcherTools'
import { DOUBT, doubtOf, isCheck, outputOf, readCommand, runsOthers, scriptOf, startsUnknownScript, type CommandLine, type Part } from './command'
import { countWords, type NeverBegan, type TestCounts, type Trouble } from './counts'
import type { CodeLook } from './look'
import { dirOf, goInto, partKeys, placeWords, stepKey, type PlanStep, type TestPlan, type Tick } from './plan'
import { isWithin, Passes, scopeOf, type Scope } from './scope'
import { namesApart, testedIn, type Tested } from './tested'

export type StepState = 'waiting' | 'asks' | 'running' | 'passed' | 'failed' | 'old' | 'hand' | 'ticked' | 'unclear' | 'looking'

export interface CheckRun {
  id: string
  command: string
  /** The helper that ran it; absent for Main. */
  agentId?: string
  startedAt: number
  endedAt?: number
  state: StepState
  /** In plain words, a sentence. */
  why: string
  counts?: TestCounts
  /** What it printed, a sentence too, where that proves nothing. Only from the numbers that main has kept with it. */
  known?: string
  /** It ran before the app kept how a run ended, and its numbers: nobody will ever know more of it. */
  isBefore?: true
}

export interface StepView {
  key: string
  name: string
  command?: string
  how?: string
  state: StepState
  why: string
  /** The run that says so. */
  run?: CheckRun
  /** All runs of it, newest first. */
  runs: CheckRun[]
  /** Runs of a part of it, newest first: they pass nothing. */
  parts: CheckRun[]
  tickedAt?: number
  /** Of what no plan names: what tells it apart from the same command elsewhere, as in "in packages/web". */
  note?: string
  /** The last run, where another one says the state: a failure that nobody has taken back, or a pass on the code of now. */
  last?: CheckRun
  /** A run that neither of them tells of and that still counts: a failure that no pass has come after, or a doubt beside a pass. */
  also?: CheckRun
  /** A run of it tells of a failure: a proven one, one that it printed, or that its line ended with an error. */
  tellsFailure?: true
  /** Claude says that it passed, and the app saw no run. */
  isClaimed?: true
}

/** The first one that fits names the whole, but never better than the line on the tests (`headOf()` of the judge). `unrecorded`: without a plan, and all that ran was from before the app kept results. */
export type Overall = 'failing' | 'testing' | 'looking' | 'old' | 'unclear' | 'waits' | 'partly' | 'tested' | 'none' | 'unrecorded'

/**
 * What the log says of the tests alone, for the line "What the app saw" (saw.ts): types, lint and a build are none. It is said here and not worked out
 * from the steps, which do not say on which code a run failed. Only what is certain has a word of its own, and `unsure` is everything else.
 */
export interface TestsNow {
  /**
   * `passed`, `part` and `failed` are of the code as it is now. A pass is only as long as no run since then failed or was unclear, unless that one was
   * certainly of other code; with `part` more is known to be there than what passed. `failed-last`: the last one failed, and it can be of this code.
   * `failed-before`: none ran on it, and the last one failed. `old`: none ran on it, and the last one did not fail. `none`: the app saw none on it.
   * `unrecorded`: `unsure` for the one reason that all of them are from before the app kept results.
   */
  is: 'passed' | 'part' | 'failed' | 'failed-before' | 'failed-last' | 'old' | 'none' | 'unsure' | 'unrecorded' | 'running' | 'looking'
  /** With `failed`: another run came after it that did not fail and can be of the same code, so nobody knows which of the two tells. */
  isMixed?: true
  /** When the last one began. */
  lastAt?: number
}

export interface Testing {
  hasPlan: boolean
  /** Those of the plan; without one, each thing that the app saw tested, a failure first and then what ran last. */
  steps: StepView[]
  /** With a plan: the same of what belongs to no step of it. */
  others: StepView[]
  /** Checks from before the app kept results, newest first: no question to anybody, as no answer can come. With a plan those that are of no step. */
  before: CheckRun[]
  /** Steps that failed, and that Claude has taken out of the plan or reworded since. */
  takenOut: Array<{ name: string; failedAt: number }>
  /** With a plan: runs that failed, on the code as it is now or as the last word on the tests, and that no step of the plan answers for. */
  outside: Array<{ command: string; failedAt: number }>
  overall: Overall
  count: Record<'passed' | 'failed' | 'running' | 'ticked' | 'left', number>
  tests: TestsNow
  /** Of the steps, or without a plan of the entries, those that are tests: types, lint and builds are none. `told`: of all, those that tell of a failure and prove none. */
  testCount: Record<'passed' | 'failed' | 'all' | 'told', number>
  /** Something here can only be said after a look at the code. */
  needsLook: boolean
}

export interface TestingFacts {
  events: readonly TdEvent[]
  plan: TestPlan | null
  ticks: readonly Tick[]
  /** The last look of this run of the app at the code; undefined before the first one. */
  look: CodeLook | undefined
  /** The ticket's Claude Code runs. */
  isAlive: boolean
  /** The ticket's folder, as the ticket names it. */
  folder?: string
}

/** Tools that leave the code as it is. After any other call a new look has to say which code is there. */
const ONLY_LOOK = new Set(['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch', 'TodoWrite', 'ToolSearch', 'AskUserQuestion', 'SubagentHandback'])
const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
/** The look after a check can wait for one before it, and each takes up to 10 seconds. After that it never comes. */
const END_LOOK_MS = 25_000

const mayChange = (e: TdEvent): boolean => e.kind === 'tool-end' && !ONLY_LOOK.has(e.tool) && !isAppTool(e.tool)
/** When the last call ended that could have changed the code; 0 without one. */
export const lastChangeAt = (events: readonly TdEvent[]): number => events.findLast(mayChange)?.at ?? 0

interface Seen {
  id: string
  /** As the log has it, which can be its beginning alone; `text` is what of it runs. */
  command: string
  text: string
  line: CommandLine
  agentId?: string
  startedAt: number
  isOpen: boolean
  isLost: boolean
  isAsked: boolean
  /** The user has said No to it in the app. It can have run all the same, answered elsewhere first: then its end says so. */
  isRefused?: boolean
  /** It began before the first event of the log that shows that the app kept results. */
  isEarly: boolean
  /** Which start of Claude Code it belongs to. As long as one goes on, the app is the same. */
  launch: number
  /** One of Claude's own tools changed a file while it ran. */
  isDisturbed: boolean
  /** When it was over for certain. In the background that is long after its call has ended. */
  overAt?: number
  end?: Extract<TdEvent, { kind: 'tool-end' }>
  before?: Extract<TdEvent, { kind: 'code-seen' }>
  after?: Extract<TdEvent, { kind: 'code-seen' }>
}

/** Of a check that is no test, whose command ended well all the same. */
const SAYS: Record<Trouble, string> = {
  errors: 'It ended well, and still its output tells of an error.',
  nothing: 'Its output says that nothing was done.',
  cut: 'Its output was too long for the app to read to its end.'
}
const NEVER: Record<NeverBegan, string> = {
  command: 'It never began: there is no such command here.',
  script: 'It never began: there is no such script.',
  module: 'It never began: a program that it needs is not installed.',
  tests: 'It found no tests to run.',
  option: 'It never began: it does not know one of its options.',
  start: 'It ended before any test began.'
}
/** Why it never began to test, which is no failure. Of a log from before this was noted only the word of the shell is left. */
function neverBegan({ line, end }: Seen): NeverBegan | undefined {
  // Of several nobody can say which one that was, and another one can have failed.
  if (line.parts.length > 1 || end?.ok !== false || end.counts !== undefined) return undefined
  return end.neverBegan ?? (/^Exit code 12[67]\b/.test(end.error ?? '') ? 'command' : undefined)
}
/** The user said No to it, and it did not run: it says nothing at all. */
const isRefused = ({ isRefused: said, end }: Seen): boolean => said === true && end === undefined
/** Why the app does not see the code that a run looked at; undefined when it does. */
const placeDoubt = ({ before }: Seen): string | undefined => {
  if (before?.dir !== undefined && /(?:^|\/)\.claude\/worktrees(?:\/|$)/.test(before.dir)) return DOUBT.helperTree
  if (before === undefined || before.doubt === 'big' || (before.dir !== undefined && (before.doubt === undefined || before.script !== undefined))) return undefined
  return before.doubt === undefined ? 'It ran in another folder.' : DOUBT[before.doubt]
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

type Verdict = Pick<CheckRun, 'state' | 'why'>
const unclear = (why: string): Verdict => ({ state: 'unclear', why })
/** Claude Code explains the exit code of these, and for some days the app left such an end out: that an event has none shows no age then. */
const EXPLAINED = /^(?:[efz]?grep|rg|ag|diff|cmp|find|test|\[)$/
/** The line ends in one of these, or its end is not known. */
const isExplained = (text: string): boolean => {
  const { parts, doubt } = readCommand(text)
  const last = parts.at(-1)
  return last === undefined || doubt === DOUBT.long || EXPLAINED.test(last.words[0] ?? '')
}
const endedBadly = ({ end }: Seen): boolean => end?.ok === false && end.end !== 'cut-off' && /^Exit code \d/.test(end.error ?? '')
/** What its output said of an error, for a check that is no test. */
const tellsOfError = ({ line, end, before }: Seen): boolean => end?.says === 'errors' && !line.mayTest && before?.isTest !== true && !line.parts.some((p) => p.kind === 'test')
/** Numbers that this command of the line can have printed, as far as it is a test or may be one. */
const numbersOf = ({ end }: Seen, part: Part | undefined): TestCounts | undefined =>
  end?.isOther || end?.counts === undefined || end.counts.passed + end.counts.failed === 0 || (part !== undefined && part.kind !== 'test' && part.kind !== 'other') ? undefined : end.counts
/**
 * What is known of a run that proves nothing, said as what it is: its own numbers only where they can be of nothing else, and what a pipe has left of
 * them as that. `part`: of a line with several checks the one that is asked about.
 */
function knownOf(r: Seen, { state, why }: Verdict, part: Part | undefined): string | undefined {
  if (state !== 'unclear' && state !== 'old') return undefined
  const { line, end } = r
  const said: string[] = []
  const counts = numbersOf(r, part)
  if (counts !== undefined && !why.includes(countWords(counts))) {
    const { isOwn, isCut } = part === undefined || line.parts.filter((p) => p.kind === 'test').length > 1 ? { isOwn: false, isCut: line.parts.some((p) => outputOf(line, p).isCut) } : outputOf(line, part)
    const words = countWords(counts)
    if (isCut || end?.says === 'cut') said.push(`What was left of ${isOwn ? 'its output' : 'the output of the line'} says ${words}.`, ...(counts.failed === 0 ? ['A failure can have been cut away.'] : []))
    else said.push(isOwn ? `${words}, by what it printed.` : `The line printed: ${words}.`)
  }
  if (endedBadly(r) && (counts?.failed ?? 0) === 0 && neverBegan(r) === undefined && !/failed|with an error/.test(why)) said.push(line.parts.length > 1 ? 'The line ended with an error.' : 'It ended with an error.')
  if (tellsOfError(r) && !why.includes('tells of an error')) said.push('Its output tells of an error.')
  return said.length === 0 ? undefined : said.join(' ')
}

/**
 * The checks in the log, oldest first, and when Claude's own tools have changed a file of the folder. `oldLaunch`: the last start
 * of Claude Code in which an older version of the app wrote the log: one that kept no end of a call, not even of one that has always been told.
 */
function readLog(events: readonly TdEvent[], isWanted: (command: string) => boolean, folder: string | undefined): { seen: Seen[]; editedAt: number[]; oldLaunch: number } {
  const runs = new Map<string, Seen>()
  const edits = new Map<string, unknown>()
  const editedAt: number[] = []
  const lose = (isGone: (r: Seen) => boolean): void => {
    for (const r of runs.values()) if (r.isOpen && isGone(r)) Object.assign(r, { isOpen: false, isLost: true, overAt: at })
  }
  /** Those in the background are over once no command runs there any more. */
  const endBackground = (): void => {
    for (const r of inBackground.splice(0)) r.overAt = at
  }
  const inBackground: Seen[] = []
  let at = 0
  let [keepsResults, launch, oldLaunch] = [false, 0, -1]
  const texts = new Map<string, string>()
  for (const e of events) {
    at = e.at
    if (e.kind === 'code-seen' || (e.kind === 'tool-end' && e.end !== undefined)) keepsResults = true
    else if (e.kind === 'tool-end' && e.tool === 'Bash' && e.ok !== false && !keepsResults && !isExplained(texts.get(e.toolUseId) ?? '')) oldLaunch = launch
    else if (e.kind === 'session-launched') launch++
    if (!keepsResults && e.kind === 'tool-start' && e.tool === 'Bash') texts.set(e.toolUseId, e.line ?? String(e.input['command']))
    if (processGone(e)) {
      lose(() => true)
      endBackground()
    }
    switch (e.kind) {
      case 'tool-start': {
        if (EDITS.has(e.tool)) edits.set(e.toolUseId, e.input['file_path'] ?? e.input['notebook_path'])
        const command = e.input['command']
        if (e.tool !== 'Bash' || typeof command !== 'string' || !isWanted(e.line ?? command)) break
        runs.set(e.toolUseId, { id: e.toolUseId, command, line: readCommand(e.line ?? command), text: e.line ?? command, ...(e.agentId !== undefined && { agentId: e.agentId }), startedAt: e.at, isOpen: true, isLost: false, isAsked: false, isEarly: !keepsResults, launch, isDisturbed: false })
        break
      }
      case 'permission-request': {
        if (e.tool !== 'Bash') break
        const asked = [...runs.values()].filter((r) => r.isOpen && r.agentId === e.agentId && (e.input === undefined || e.input['command'] === r.command))
        const last = asked[asked.length - 1]
        if (last) Object.assign(last, { isAsked: true, isRefused: false })
        break
      }
      case 'question-answered': {
        const run = runs.get(callOfQuestion(e.question) ?? '')
        if (run) Object.assign(run, { isAsked: false, isRefused: e.said === 'no' })
        break
      }
      case 'code-seen': {
        const run = runs.get(e.toolUseId)
        if (run) run[e.when === 'start' ? 'before' : 'after'] = e
        break
      }
      case 'tool-end': {
        const run = runs.get(e.toolUseId)
        if (run) {
          // Its own end can come after the turn was cut off. Then it was no part of that.
          Object.assign(run, { isOpen: false, end: e, ...(e.end === 'whole' && { isLost: false }) })
          if (e.end === 'background') inBackground.push(run)
          else run.overAt = e.at
        }
        if (!EDITS.has(e.tool) || e.ok === false) break
        const path = edits.get(e.toolUseId)
        // Below this folder each helper has a copy of its own.
        const isOutside = folder !== undefined && typeof path === 'string' && path.startsWith('/') && (!path.startsWith(`${folder}/`) || path.startsWith(`${folder}/.claude/worktrees/`))
        if (isOutside) break
        editedAt.push(e.at)
        for (const r of runs.values()) if (r.isOpen) r.isDisturbed = true
        break
      }
      // Main's turn is over, and no end came: it was cut off, or the event was lost.
      case 'turn-stop':
      case 'turn-failed':
      case 'interrupt':
      case 'session-launched':
      case 'session-end':
        lose((r) => r.agentId === undefined)
        if (e.kind === 'turn-stop' && !runsCommands(e)) endBackground()
        break
      case 'helper-stop':
        lose((r) => r.agentId === e.agentId)
        break
      default:
        break
    }
  }
  return { seen: [...runs.values()], editedAt, oldLaunch }
}

export function judgeTesting(facts: TestingFacts): Testing {
  const { events, plan, ticks, isAlive, folder } = facts
  const steps = plan?.steps ?? []
  const lines = new Map([...steps, ...(plan?.removed ?? []).map((r) => r.step)].flatMap((s) => (s.command === undefined ? [] : [[s, readCommand(s.command)] as const])))
  const planned = new Set([...lines.values()].flatMap((l) => partKeys(l.parts)))
  const isPlanned = ({ parts }: CommandLine): boolean => partKeys(parts).some((k) => planned.has(k))
  const isAsked = (command: string): boolean => isCheck(command) || readCommand(command).mayTest === true || isPlanned(readCommand(command))
  const { seen: all, editedAt, oldLaunch } = readLog(events, (command) => isAsked(command) || startsUnknownScript(command), folder)
  // Of a script with any other name main says whether it runs tests.
  const seen = all.filter((r) => isAsked(r.text) || r.before?.isTest)
  if (!isAlive) for (const r of seen) if (r.isOpen) Object.assign(r, { isOpen: false, isLost: true, overAt: events.at(-1)?.at ?? 0 })

  /** Only a look that began after the last change says which code is there now. */
  const look = facts.look !== undefined && facts.look.at >= lastChangeAt(events) ? facts.look : undefined
  let needsLook = false
  /** The last rule for a run and for a tick: the code is still the same. */
  const onThisCode = (tree: string, same: Verdict, changed: string): Verdict => {
    needsLook = true
    if (look === undefined) return { state: 'looking', why: 'Looking at the code.' }
    if (look.tree === undefined) return unclear(look.problem === 'big' ? DOUBT.big : look.problem === 'slow' ? 'A look at the code takes too long now.' : 'The app cannot look at the code now.')
    return look.tree === tree ? same : { state: 'old', why: changed }
  }

  /** Nothing of it was kept but that it ran, and nothing can come any more. One that is known to have ended with an error is none: that is said. */
  function isBefore({ isEarly, isOpen, isLost, isRefused: isNo, launch, end, before, after }: Seen): boolean {
    if (!isEarly || launch > oldLaunch || isOpen || isNo || before !== undefined || after !== undefined) return false
    if (end === undefined) return isLost
    return end.ok !== false && [end.end, end.counts, end.says, end.neverBegan, end.isOther].every((word) => word === undefined)
  }

  function judgeRun(run: Seen): Verdict {
    const { line, end, before, after } = run
    const { counts } = end ?? {}
    const checks = line.parts.filter((p) => p.kind !== 'other')
    if (run.isRefused && end === undefined) return unclear('You said No to it.')
    if (run.isOpen) return run.isAsked ? { state: 'asks', why: 'Claude Code waits for your yes to it.' } : { state: 'running', why: 'It runs now.' }
    if (isBefore(run)) return unclear('It ran before the app kept results.')
    if (run.isLost || end === undefined) return unclear('Its end was not seen.')
    if (end.isOther) return unclear('Another command ran than the one that was asked for.')
    const never = neverBegan(run)
    if (never !== undefined) return unclear(NEVER[never])
    // Rule 2: in the ticket's folder.
    const elsewhere = placeDoubt(run)
    if (elsewhere !== undefined) return unclear(elsewhere)
    // Rule 3: its own end was seen.
    if (line.doubt !== undefined) return unclear(checks.length > 0 ? doubtOf(line, checks.at(-1)!)! : line.doubt)
    if (end.end === 'background') return unclear(DOUBT.background)
    if (end.end === 'cut-off') return unclear('It was stopped before its end.')
    const isTest = line.parts.some((p) => p.kind === 'test')
    if (counts !== undefined && counts.failed > 0 && isTest && line.parts.length === 1) return { state: 'failed', why: countWords(counts) }
    if (end.ok === false) {
      if (end.end !== 'whole') return unclear(endedBadly(run) ? 'It ended with an error, and the app kept no more of it.' : 'It did not run to its end.')
      // It may have run tests, and what failed may be something else. Nor could it ever pass, and be rid of the red.
      if (line.mayTest) return unclear(DOUBT.unknown)
      return line.parts.length === 1 ? { state: 'failed', why: 'Ended with an error' } : unclear('One of several commands in the same line failed.')
    }
    if (end.ok !== true || end.end !== 'whole') return unclear('Claude Code did not say how it ended.')
    if (line.parts.length === 0 || line.parts.some((p) => p.kind === 'other')) return unclear(DOUBT.unknown)
    if (line.parts.some(runsOthers)) return unclear(DOUBT.others)
    if (before?.doubt === 'big') return unclear(DOUBT.big)
    // The script that it runs is judged as if Claude had typed it. Without a word of main nobody has read it.
    if (before?.doubt !== undefined) return unclear(`Its script in package.json: ${DOUBT[before.doubt]}`)
    if (before !== undefined && before.script !== 'followed' && line.parts.some((p) => scriptOf(p) && !scriptOf(p)?.mayBeProgram)) return unclear(`Its script in package.json: ${DOUBT.unread}`)
    if (end.says !== undefined && line.parts.some((p) => p.kind !== 'test')) return unclear(SAYS[end.says])
    // Rule 4: a test step ran a test.
    if (isTest || before?.isTest) {
      if (counts === undefined) return unclear('It did not say how many tests ran.')
      if (counts.failed > 0) return unclear(`It ended well, and still it printed: ${countWords(counts)}.`)
      if (counts.passed < 1) return unclear('It ran no test.')
    }
    // Rule 5: the same code before, after and now.
    if (before?.tree === undefined) return unclear('The app did not see the code when it began.')
    if (after === undefined) {
      needsLook = true
      const isLate = facts.look !== undefined && facts.look.at > end.at + END_LOOK_MS
      return isLate ? unclear('The app could not look at the code when it ended.') : { state: 'looking', why: 'Looking at the code.' }
    }
    if (after.tree === undefined) return unclear('The app could not look at the code when it ended.')
    if (after.tree !== before.tree || isDisturbed(run)) return { state: 'old', why: 'The code changed while it ran.' }
    return onThisCode(before.tree, { state: 'passed', why: counts ? `${countWords(counts)}${(counts.skipped ?? 0) > counts.passed ? ', so most of them did not run' : ''}` : 'Ended without an error' }, 'The code changed since.')
  }

  /** In the background both looks are at its beginning. */
  const treesOf = ({ before, after, end }: Seen): string[] => [before?.tree, end?.end === 'background' ? undefined : after?.tree].filter((tree) => tree !== undefined)
  /** Which code a run tells of, by what was seen before it and after it. Undefined: not both were seen, or it changed on the way. */
  function codeOf(r: Seen): 'now' | 'other' | undefined {
    const trees = treesOf(r)
    if (trees.length < 2 || look?.tree === undefined) return undefined
    if (trees.every((tree) => tree === look.tree)) return isDisturbed(r) ? undefined : 'now'
    return trees.includes(look.tree) ? undefined : 'other'
  }
  /** Each look of a run, with a time that it was not before. */
  const looks = seen.flatMap((r) => [{ at: r.startedAt, tree: r.before?.tree }, { at: r.end?.at ?? r.startedAt, tree: r.after?.tree }]).filter((l) => l.tree !== undefined)
  /** When the code of now was first seen. */
  const nowSeenAt = looks.reduce((first, l) => (l.tree === look?.tree ? Math.min(first, l.at) : first), Infinity)
  /** When it is known that the code was another one than now, or that Claude changed it. */
  const otherAt = [...editedAt, ...looks.filter((l) => l.tree !== look?.tree).map((l) => l.at)].sort((a, b) => a - b)
  /** The first of these that is not before that time. */
  function otherFrom(at: number): number | undefined {
    let [from, to] = [0, otherAt.length]
    while (from < to) {
      const middle = (from + to) >> 1
      if (otherAt[middle]! < at) from = middle + 1
      else to = middle
    }
    return otherAt[from]
  }
  /** The code was another one while it ran, whatever its own two looks say: Claude changed a file, or another run saw that. */
  function isDisturbed(r: Seen): boolean {
    const other = r.before?.tree === look?.tree ? otherFrom(r.startedAt + 1) : undefined
    return r.isDisturbed || (other !== undefined && r.end !== undefined && other < r.end.at)
  }
  /**
   * It is certainly of other code: both looks say so, or the code is known to have been another one since it was over. That proves nothing once the code of
   * now was seen before that: then it came back. Nor does anything before a look has said which code is there now.
   */
  function isPast(r: Seen): boolean {
    const code = codeOf(r)
    if (look?.tree === undefined || code !== undefined || treesOf(r).includes(look.tree)) return code === 'other'
    const since = r.overAt === undefined ? undefined : otherFrom(r.overAt)
    return since !== undefined && nowSeenAt >= since
  }
  /** The app knows that it looked at another folder. */
  const isElsewhere = (r: Seen): boolean => {
    const doubt = placeDoubt(r)
    return doubt !== undefined && (doubt === DOUBT.helperTree || doubt === DOUBT.otherRepo || r.before?.doubt === undefined)
  }

  const literalKey = (line: CommandLine): string => line.parts.map((p) => [partKeys([p])[0], ...(p.into === undefined ? [] : [p.into?.join('/') ?? '?'])].join('\u0004')).join('\u0002')
  /** Where each command ran, as far as main has said so. */
  const dirsOf = new Map<string, Set<string>>()
  for (const { line, before } of seen) if (before?.dir !== undefined) dirsOf.set(literalKey(line), (dirsOf.get(literalKey(line)) ?? new Set()).add(before.dir))
  /** Without a word of main the line itself says where it goes, or the one folder where this command ran otherwise. That is a guess (`isGuess`). */
  const guessOf = ({ before, line }: Seen): string | undefined => {
    const [only, ...more] = before === undefined && line.into.length === 0 ? (dirsOf.get(literalKey(line)) ?? []) : []
    return more.length === 0 && only !== '' ? only : undefined
  }
  const isGuess = (r: Seen): boolean => guessOf(r) !== undefined
  const bases = new Map<Seen, string | undefined>()
  /** The folder where a line began (`goInto()`), after its first `cd`; undefined when nobody can tell. */
  function baseOf(r: Seen): string | undefined {
    if (!bases.has(r)) bases.set(r, find(r))
    return bases.get(r)
    function find({ before, line }: Seen): string | undefined {
      if (before?.dir !== undefined) return before.dir
      if (before?.place !== undefined) return goInto('', [before.place], folder)
      const said = line.into.length > 0 ? goInto('', line.into, folder) : undefined
      // Main saw that it was not here, and in logs of before 30 December 2026 it did not write down where.
      return before === undefined ? (said ?? guessOf(r) ?? '') : said === '' ? undefined : said
    }
  }
  /** Where one command of a line ran. Whatever is asked of two runs is asked of one folder: what nobody can tell is no folder, not even the same one. */
  function placeOf(r: Seen, { into }: Part): string | undefined {
    const base = baseOf(r)
    if (into === undefined) return base
    if (into === null || (base === undefined && !into.some((to) => /^[/~]/.test(to)))) return undefined
    return goInto(base ?? '', into, folder)
  }

  const judged = new Map<Seen, CheckRun>()
  const runOf = (r: Seen): CheckRun => {
    const known = judged.get(r)
    if (known) return known
    const verdict = judgeRun(r)
    const checks = r.line.parts.filter((p) => p.kind !== 'other')
    const printed = knownOf(r, verdict, checks.length === 1 ? checks[0] : r.line.parts.length === 1 ? r.line.parts[0] : undefined)
    const run: CheckRun = {
      id: r.id,
      command: r.command,
      ...(r.agentId !== undefined && { agentId: r.agentId }),
      startedAt: r.startedAt,
      ...(r.end && { endedAt: r.end.at }),
      ...verdict,
      ...(r.end?.counts && { counts: r.end.counts }),
      ...(printed !== undefined && { known: printed }),
      ...(isBefore(r) && { isBefore: true as const })
    }
    judged.set(r, run)
    return run
  }
  const newestFirst = (list: Seen[]): CheckRun[] => list.map(runOf).reverse()
  /** The one that says how a command stands: the last one, or a pass on the code of now after which it ran only on other code. */
  function tellingOf(list: Seen[]): Seen | undefined {
    const told = list.findLast((r) => !isPast(r) && runOf(r).state !== 'old')
    return told && runOf(told).state === 'passed' ? told : list.at(-1)
  }

  /** What the log says of one command: its runs, those of a part of it, and what comes of them. */
  function judgeCommand(line: CommandLine): Pick<StepView, 'state' | 'why' | 'run' | 'runs' | 'parts'> & { all: Array<{ r: Seen; part: Part }> } {
    const dir = dirOf(line.into, folder)
    const wanted = partKeys(line.parts)
    const wantedAt = line.parts.map((p) => (p.into === null ? undefined : goInto(goInto('', line.into, folder), p.into ?? [], folder)))
    const isAt = (r: Seen, p: Part, i: number): boolean => placeOf(r, p) !== undefined && placeOf(r, p) === wantedAt[i]
    // Rule 1: the same command, and all of it.
    const isWhole = (r: Seen): boolean => wanted.length > 0 && wanted.every((k) => partKeys(r.line.parts).includes(k))
    const isHere = (r: Seen): boolean => wanted.every((k, i) => r.line.parts.some((p) => partKeys([p])[0] === k && isAt(r, p, i)))
    const scopes = line.parts.map((p) => (p.kind === 'test' ? scopeOf(p) : undefined))
    const isPartOf = (r: Seen, p: Part): boolean => wanted.some((w, i) => isAt(r, p, i) && (p.kind === 'test' ? scopes[i] !== undefined && isWithin(scopeOf(p), scopes[i]) : partKeys([p])[0]!.startsWith(`${w}\u0001`)))
    const isPart = (r: Seen): boolean => r.line.parts.some((p) => isPartOf(r, p))
    const its = seen.filter(isWhole)
    // One that never ran for his No is shown only where there is nothing else.
    const asked = its.every(isRefused) ? its.filter(isHere) : its.filter((r) => !isRefused(r))
    // What ran in another folder has a place of its own. Only the last one is told here, and that for as long as nothing ran in this folder.
    const whole = asked.some(isHere) ? asked.filter(isHere) : asked.slice(-1)
    const parts = seen.filter((r) => !isWhole(r) && isPart(r))
    const isAnyHere = asked.some(isHere)
    /** The commands of these runs that are of this step. What else stood in their lines is not told by it. */
    const all = [
      ...whole.flatMap((r) => r.line.parts.filter((p) => wanted.some((k, i) => k === partKeys([p])[0] && (!isAnyHere || isAt(r, p, i)))).map((part) => ({ r, part }))),
      ...parts.flatMap((r) => r.line.parts.filter((p) => isPartOf(r, p)).map((part) => ({ r, part })))
    ]
    const views = { runs: newestFirst(whole), parts: newestFirst(parts), all }
    const last = tellingOf(whole.filter(isHere)) ?? whole.at(-1)
    if (!last) return { state: 'waiting', why: 'Not run yet', ...views }
    const run = runOf(last)
    if (run.isBefore) return { state: 'waiting', why: 'Not run since the app keeps results', run, ...views }
    if (!isHere(last)) return { ...unclear(placeDoubt(last) ?? 'It ran in another folder.'), run, ...views }
    // A step whose own line cannot be followed never passes, whatever a run of its commands says.
    if (run.state === 'passed' && (line.doubt !== undefined || dir === undefined)) return { ...unclear(line.doubt ?? DOUBT.elsewhere), run, ...views }
    const isAgainst = (r: Seen): boolean => r.startedAt >= last.startedAt && r.before?.tree === last.before?.tree && runOf(r).state === 'failed' && (r.end?.counts?.failed ?? 0) > 0
    const against = run.state === 'passed' ? parts.filter(isAgainst).pop() : undefined
    if (against) return { state: 'failed', why: `A part of it failed after that: ${runOf(against).why}`, run: runOf(against), ...views }
    return { state: run.state, why: run.why, run, ...views }
  }

  /** A failure of it that nothing on its line tells of: it stands there until a whole pass came after it, whatever ran since. */
  function alsoIn({ run, state }: ReturnType<typeof judgeCommand>, failure: Seen | undefined): Pick<StepView, 'also' | 'tellsFailure'> {
    if (failure === undefined) return {}
    return { tellsFailure: true, ...(state !== 'failed' && failure.id !== run?.id && { also: runOf(failure) }) }
  }

  function judgeStep(step: PlanStep): { view: StepView; all: Seen[]; named: Array<{ r: Seen; part: Part }>; failure?: Seen | undefined } {
    const line = lines.get(step)
    const base = { key: stepKey(step, folder), name: step.name, ...(step.command !== undefined && { command: step.command }), ...(step.how !== undefined && { how: step.how }) }
    if (line) {
      const judged = judgeCommand(line)
      const { all, ...found } = judged
      const failure = failureIn([...all].sort((a, b) => a.r.startedAt - b.r.startedAt))
      return { view: { ...base, ...found, ...alsoIn(judged, failure), ...(step.saysPassed && found.runs.length === 0 && { isClaimed: true as const }) }, all: [...new Set(all.map((x) => x.r))], named: all, failure }
    }
    const tick = ticks.find((t) => t.key === base.key)
    const verdict = tick ? onThisCode(tick.tree, { state: 'ticked', why: 'You ticked it' }, 'The code changed since you ticked it.') : { state: 'hand' as const, why: 'Waits for you' }
    return { view: { ...base, ...verdict, runs: [], parts: [], ...(tick && { tickedAt: tick.at }) }, all: [], named: [] }
  }

  const isShown = (r: Seen): boolean => !isRefused(r) && (isCheck(r.text) || isTestRun(r))
  /** Checks that no plan names: of each command the run that tells how it stands. The whole goes by these. */
  function tellingOnes(list: Seen[]): Seen[] {
    const groups = new Map<string, Seen[]>()
    for (const r of list) push(groups, r.line.doubt === undefined ? `${baseOf(r) ?? '?'}\u0002${literalKey(r.line)}` : r.command, r)
    return [...groups.values()].map((its) => tellingOf(its)!)
  }
  /** One check of a line with several: the reason and what is known are its own. */
  function runIn(r: Seen, { from }: Tested): CheckRun {
    const run = runOf(r)
    const checks = r.line.parts.filter((p) => p.kind !== 'other')
    if (from.kind === 'other' || (checks.length < 2 && checks[0] === from)) return run
    const isOfLine = run.state === 'unclear' && checks.length > 0 && run.why === doubtOf(r.line, checks.at(-1)!)
    const why = isOfLine ? doubtOf(r.line, from)! : run.state === 'passed' && from.kind !== 'test' ? 'Ended without an error' : run.why
    const { counts, known, ...rest } = run
    const said = knownOf(r, { state: run.state, why }, from)
    void known
    return { ...rest, why, ...(counts && from.kind === 'test' && { counts }), ...(said !== undefined && { known: said }) }
  }
  /** The folder of an entry, and how it is said beside the name. What nobody can tell is no folder of any other entry. */
  function whereOf(r: Seen, part: Part): { key: string; words?: string } {
    const place = isGuess(r) ? undefined : placeOf(r, part)
    if (place !== undefined) return { key: place, ...(place !== '' && { words: `in ${placeWords(place, folder)}` }) }
    const doubt = part.into === null || r.before?.place !== undefined || r.before?.dir !== undefined ? undefined : placeDoubt(r)
    const words = doubt === DOUBT.helperTree ? 'in another worktree' : doubt === DOUBT.otherRepo ? 'in another repository' : doubt !== undefined && r.before?.doubt === undefined ? 'in another folder' : 'in a folder that the app cannot tell'
    return { key: `\u0000${words}`, words }
  }
  /**
   * It tells of a failure of this command. That is no proof, but for a run that is red: numbers can be of another command of the line, and an error too. So
   * it turns nothing red, and it is told until a whole pass has come after it, or a program that nobody knows has ended well by itself.
   */
  function tellsFailure(r: Seen, part: Part): boolean {
    if (runOf(r).state === 'failed') return true
    if (r.isOpen || runOf(r).state !== 'unclear' || r.end?.isOther || neverBegan(r) !== undefined) return false
    return (numbersOf(r, part)?.failed ?? 0) > 0 || endedBadly(r) || tellsOfError(r)
  }
  /** The newest of these that tells of a failure and that no whole pass of the same in the same folder has come after, on whatever code. */
  const failureIn = (its: ReadonlyArray<{ r: Seen; part: Part }>): Seen | undefined => its.findLast(({ r, part }) => tellsFailure(r, part) && !isAnswered(r, part))?.r
  /**
   * What no plan names, for the eye: one entry for each thing that was tested, whatever stood around it in the line (tested.ts). `telling`: of each
   * command its telling run. An entry goes by its last run, but for a failure that nobody has taken back.
   */
  function tested(list: Seen[], telling: Seen[]): Array<{ view: StepView; run: Seen; isTest: boolean; failure?: Seen }> {
    interface Its {
      what: Tested
      its: Array<{ r: Seen; what: Tested; part: Part }>
      stand: Seen[]
    }
    const entries = new Map<string, Its>()
    const entryOf = (r: Seen, what: Tested): string => `${whereOf(r, what.part).key}\u0002${what.key}`
    const whatsIn = (r: Seen): Tested[] => testedIn(r.line).filter((what) => !isNamed(r, what.from))
    for (const r of list) {
      for (const what of whatsIn(r)) {
        const [key, its] = [entryOf(r, what), { r, what, part: what.from }]
        const known = entries.get(key)
        // The same twice in one line is one run.
        if (known?.its.at(-1)?.r === r) continue
        if (known) Object.assign(known, { what }).its.push(its)
        else entries.set(key, { what, its: [its], stand: [] })
      }
    }
    for (const r of [...telling].sort((a, b) => a.startedAt - b.startedAt)) if (!isLaidDown(r)) for (const what of whatsIn(r)) entries.get(entryOf(r, what))!.stand.push(r)
    const stateOf = (r: Seen): StepState => runOf(r).state
    const isRed = (r: Seen): boolean => stateOf(r) === 'failed'
    const found = [...entries].map(([key, { what, its: all, stand }]) => {
      const its = all.map((x) => x.r)
      const last = its.at(-1)!
      const red = stand.findLast(isRed) ?? (last.isOpen ? undefined : its.findLast((r) => isRed(r) && codeOf(r) === 'now' && !isOver(r)))
      const run = red ?? tellingOf(its)!
      const failure = failureIn(all)
      const doubt = failure === undefined && stateOf(run) === 'passed' ? stand.findLast((r) => stateOf(r) === 'unclear') : undefined
      // Where it is red already, an older failure says nothing more. A newer one that proves nothing does.
      const also = [failure, doubt].find((r) => r !== undefined && r !== run && r !== last && !(isRed(run) && r.startedAt < run.startedAt))
      const whatOf = (r: Seen): Tested => all.find((x) => x.r === r)!.what
      const own = runIn(run, whatOf(run))
      const note = [what.part.package === undefined ? undefined : `of the package ${what.part.package}`, whereOf(last, what.part).words].filter((w) => w !== undefined).join(', ') || undefined
      return {
        run,
        isTest: what.part.kind === 'test' || (isTestRun(run) && !isTestLine(run.line)),
        ...(failure && { failure }),
        what,
        // A proven failure, one that is only told, one that was taken back, and all else; of each the newest first.
        at: [red ? 3 : failure ? 2 : isRed(run) ? 1 : 0, last.startedAt] as const,
        view: { key, name: what.name, command: run.command, state: own.state, why: own.why, run: own, runs: all.map((x) => runIn(x.r, x.what)).reverse(), parts: [], ...(run !== last && { last: runIn(last, whatOf(last)) }), ...(also && { also: runIn(also, whatOf(also)) }), ...((failure || isRed(run)) && { tellsFailure: true as const }), ...(note !== undefined && { note }) } as StepView
      }
    })
    /** Those that would look the same, by their words on the screen. */
    const alike = (): Array<typeof found> => {
      const by = new Map<string, typeof found>()
      for (const e of found) push(by, `${e.view.name}\u0002${e.view.note ?? ''}`, e)
      return [...by.values()].filter((same) => same.length > 1)
    }
    const addNote = (e: (typeof found)[number], words: string): void => void (e.view = { ...e.view, note: e.view.note === undefined ? words : `${e.view.note}, ${words}` })
    // The variable that the name leaves out, then the words that were cut from it. What is left differs in nothing that fits beside it.
    for (const same of alike()) for (const e of same) if (e.what.part.env) addNote(e, `with ${shorten(plainText(e.what.part.env.join(' ')), 60)}`)
    for (const same of alike()) namesApart(same.map((e) => e.what)).forEach((name, i) => (same[i]!.view = { ...same[i]!.view, name }))
    for (const same of alike()) same.slice(1).forEach((e, i) => addNote(e, `another one (${i + 2})`))
    return found.sort((a, b) => b.at[0] - a.at[0] || b.at[1] - a.at[1])
  }

  const isTestLine = (line: CommandLine): boolean => line.parts.some((p) => p.kind === 'test')
  const isKnownTest = (r: Seen): boolean => isTestLine(r.line) || r.before?.isTest === true
  /** What may be a run of tests counts as one: it never makes anything green or red, and it is never passed over. */
  function isTestRun(r: Seen): boolean {
    return isKnownTest(r) || r.line.mayTest === true || r.end?.counts !== undefined
  }

  /** What stands beside the tests in a line, such as a pipe, is no test that could be missing. */
  const partsOf = (r: Seen): Part[] => (isTestLine(r.line) ? r.line.parts.filter((p) => p.kind === 'test') : r.line.parts)
  const scopes = new Map<string, Scope[]>()
  /** What it runs by its own words, and by those of the script that it comes down to. Main has not said that of each run. */
  function scopesIn(r: Seen, part: Part): Scope[] {
    const runs = r.line.parts.length === 1 ? r.before?.runs : undefined
    const key = [partKeys([part])[0], runs ?? ''].join('\u0003')
    const known = scopes.get(key) ?? [scopeOf(part), ...(runs === undefined ? [] : [scopeOf(part, runs)])]
    scopes.set(key, known)
    return known
  }
  const sizeOf = ({ end }: Seen): number | undefined => end?.counts && end.counts.passed + end.counts.failed
  const keyIn = (dir: string, part: Part): string => `${dir}\u0002${partKeys([part])[0]}`

  /** What passed on the code of now, and when: the tests by what they ran, all else by its words. */
  const passes = new Passes()
  const passedAt = new Map<string, number>()
  /** When tests passed last, in each folder and at all. */
  const testsPassedIn = new Map<string, number>()
  let testsPassedAt = 0
  /** When a command was last tried and never began, as it is not there any more. */
  const goneAt = new Map<string, { at: number; why: NeverBegan }>()
  const ownKey = (r: Seen): string => `${baseOf(r) ?? '?'}\u0002${literalKey(r.line)}`
  /** A program that the app does not know, alone in its line, that ended well and told of no failure. */
  const endedWellUnknown = (r: Seen): boolean => r.line.parts.length === 1 && r.line.parts[0]!.kind === 'other' && r.line.doubt === undefined && r.end?.end === 'whole' && r.end.ok === true && !tellsFailure(r, r.line.parts[0]!)
  const sizeIn = (r: Seen): number | undefined => (r.line.parts.length === 1 ? sizeOf(r) : undefined)
  for (const r of seen) {
    const [never, base] = [neverBegan(r), baseOf(r)]
    if (never !== undefined) goneAt.set(ownKey(r), { at: r.startedAt, why: never })
    if (base === undefined) continue
    // Of a program that the app does not know this is all that it can ever say.
    if (endedWellUnknown(r)) passedAt.set(keyIn(base, r.line.parts[0]!), r.startedAt)
    if (runOf(r).state !== 'passed') continue
    if (isKnownTest(r)) {
      testsPassedAt = r.startedAt
      testsPassedIn.set(base, r.startedAt)
    }
    for (const part of r.line.parts) {
      const place = placeOf(r, part)
      if (place === undefined) continue
      if (part.kind === 'test') for (const scope of scopesIn(r, part)) passes.add(place, scope, r.startedAt, sizeIn(r))
      passedAt.set(keyIn(place, part), r.startedAt)
    }
  }
  /** The same on whatever code: these take back nothing, and after them a failure is no news any more. */
  const wholePasses = new Passes()
  const wholeAt = new Map<string, number>()
  for (const r of seen) {
    const { state } = runOf(r)
    const place = placeOf(r, r.line.parts[0] ?? { words: [], kind: 'other' })
    if (endedWellUnknown(r) && place !== undefined) wholeAt.set(keyIn(place, r.line.parts[0]!), r.startedAt)
    if (state !== 'passed' && !(state === 'old' && r.before?.tree === r.after?.tree && !isDisturbed(r))) continue
    for (const part of r.line.parts) {
      const place = placeOf(r, part)
      if (place === undefined) continue
      if (part.kind === 'test') for (const scope of scopesIn(r, part)) wholePasses.add(place, scope, r.startedAt, sizeIn(r))
      wholeAt.set(keyIn(place, part), r.startedAt)
    }
  }
  const isAnswered = (r: Seen, part: Part): boolean => !isGuess(r) && isPassedIn(wholePasses, wholeAt, r, part)
  /** A pass since then ran all of it, in its own folder. */
  function isPassedIn(all: Passes, at: ReadonlyMap<string, number>, r: Seen, part: Part): boolean {
    const place = placeOf(r, part)
    if (place === undefined) return false
    return part.kind === 'test' ? scopesIn(r, part).some((scope) => all.covers(place, scope, r.startedAt, sizeIn(r))) : (at.get(keyIn(place, part)) ?? 0) > r.startedAt
  }
  const isPartOver = (r: Seen, part: Part): boolean => isPassedIn(passes, passedAt, r, part)
  /**
   * It says nothing any more: all of it passed later, or its command never began since then and tests passed after that. In another folder these count
   * only where there is nothing left to run, no such script or no such tests: a program that is not installed here says nothing of what failed.
   */
  function isOver(r: Seen, parts: Part[] = partsOf(r)): boolean {
    const gone = goneAt.get(ownKey(r))
    if (gone !== undefined && gone.at >= r.startedAt && ((gone.why === 'script' || gone.why === 'tests') ? testsPassedAt : (testsPassedIn.get(baseOf(r) ?? '?') ?? 0)) > gone.at) return true
    return parts.length > 0 && parts.every((part) => isPartOver(r, part))
  }

  const hasPlan = steps.length > 0
  const judgedSteps = steps.map(judgeStep)
  const ofPlan = new Set(judgedSteps.flatMap((s) => s.all))
  /** The commands that a step tells of, by run: a line can have others beside them. */
  const named = new Map<Seen, Set<Part>>()
  for (const { r, part } of judgedSteps.flatMap((s) => s.named)) named.set(r, (named.get(r) ?? new Set()).add(part))
  const isNamed = (r: Seen, part: Part): boolean => named.get(r)?.has(part) === true
  const unnamed = seen.filter((r) => isShown(r) && (!ofPlan.has(r) || testedIn(r.line).some((what) => !isNamed(r, what.from))))
  const before = newestFirst(unnamed.filter(isBefore))
  const byId = new Map(seen.map((r) => [r.id, r]))

  /** The runs that a line on screen names already. */
  const told = new Set(judgedSteps.filter((s) => s.view.state === 'failed').flatMap((s) => s.all.map((r) => r.id)))
  const takenOut = (plan?.removed ?? []).flatMap(({ step, at }) => {
    const line = lines.get(step)
    const { runs, all } = line ? judgeCommand(line) : { runs: [], all: [] }
    const failed = runs.find((r) => r.startedAt <= at && r.state !== 'unclear')
    // What passes now has not vanished, by itself or in a run of more.
    if (failed?.state !== 'failed' || runs[0]?.state === 'passed' || isOver(byId.get(failed.id)!, byId.get(failed.id)!.line.parts)) return []
    for (const { r } of all) told.add(r.id)
    return [{ name: step.name, failedAt: failed.endedAt ?? failed.startedAt }]
  })

  /** With the run that says so, when it is one that failed. */
  function testsNow(): { tests: TestsNow; failed?: Seen } {
    const runs = seen.filter((r) => isTestRun(r) && !isRefused(r))
    const last = runs.at(-1)
    if (!last) return { tests: { is: 'none' } }
    const is = (what: TestsNow['is']): { tests: TestsNow } => ({ tests: { is: what, lastAt: last.startedAt } })
    if (last.isOpen) return is('running')
    const stateOf = (r: Seen): StepState => runOf(r).state
    // Which code a failed one tells of, only a look can say. One that only waits for the look after it is said by its state.
    if (runs.some((r) => stateOf(r) === 'looking') || (look === undefined && runs.some((r) => stateOf(r) === 'failed' && treesOf(r).length > 0))) {
      needsLook = true
      return is('looking')
    }
    if (runs.some((r) => stateOf(r) === 'failed')) needsLook = true
    /** Red only by proof: a run that is known to be one of tests. */
    const isRed = (r: Seen): boolean => stateOf(r) === 'failed' && isKnownTest(r)
    const canBeOfNow = (r: Seen): boolean => !isPast(r) && !isElsewhere(r)
    /** They did not pass, and nothing says that this is of other code or over. Where only a guess says so, nobody can tell. */
    const against = runs.filter((r) => ['failed', 'unclear'].includes(stateOf(r)) && canBeOfNow(r) && (isGuess(r) || !isOver(r)))
    const failed = against.findLast((r) => isRed(r) && codeOf(r) === 'now')
    if (failed) {
      const isMixed = runs.slice(runs.indexOf(failed) + 1).some((r) => stateOf(r) !== 'failed' && neverBegan(r) === undefined && canBeOfNow(r))
      return { tests: { ...is('failed').tests, ...(isMixed && { isMixed }) }, failed }
    }
    const from = against.length > 0 ? runs.indexOf(against.at(-1)!) + 1 : 0
    const counted = runs.slice(from).filter((r) => stateOf(r) === 'passed')
    if (counted.length > 0) return is(isAll(counted, runs, against, isRed) ? 'passed' : 'part')
    if (isRed(last) && !isPast(last)) return { ...is('failed-last'), failed: last }
    if (runs.some((r) => stateOf(r) === 'passed' || !isPast(r))) return is(runs.every(isBefore) ? 'unrecorded' : 'unsure')
    const began = runs.filter((r) => neverBegan(r) === undefined)
    const newest = began.at(-1)
    // Of those whose code nobody saw it is not said that it was an earlier one.
    if (newest && isRed(newest)) return { ...is(codeOf(newest) === 'other' ? 'failed-before' : 'failed-last'), failed: newest }
    return is(newest && began.every((r) => codeOf(r) === 'other') ? 'old' : 'none')
  }
  /** By its words, or as main has read of its script. */
  const isTestStep = ({ view, named }: (typeof judgedSteps)[number]): boolean => (view.command !== undefined && isTestLine(readCommand(view.command))) || named.some(({ r }) => r.before?.isTest === true && r.line.parts.length === 1)
  /**
   * Nothing is known to be there that did not pass on this code. With a plan that is each test of it. Without one no run may be left that failed, on
   * whatever code, or that was more than these. `against`: runs before these that nobody has taken back.
   */
  function isAll(passed: Seen[], runs: Seen[], against: Seen[], isRed: (r: Seen) => boolean): boolean {
    if (against.some((r) => isRed(r) && !(isGuess(r) && isOver(r)))) return false
    const ids = new Set(passed.map((r) => r.id))
    const planned = judgedSteps.filter(isTestStep)
    // One that only told of a failure says nothing of the steps, and still the tests did not all pass.
    if (against.some((r) => r.line.parts.some((part) => tellsFailure(r, part)))) return false
    if (hasPlan && planned.length > 0) return planned.every(({ view }) => view.state === 'passed' && view.run !== undefined && ids.has(view.run.id))
    if (against.length > 0) return false
    const [its, most] = [new Passes(), passed.reduce((n, r) => Math.max(n, sizeOf(r) ?? 0), 0)]
    for (const r of passed) for (const part of partsOf(r)) if (part.kind === 'test') for (const scope of scopesIn(r, part)) its.add(placeOf(r, part) ?? '?', scope, Infinity, sizeOf(r))
    const covers = (r: Seen, part: Part, size?: number): boolean => placeOf(r, part) !== undefined && scopesIn(r, part).some((s) => its.covers(placeOf(r, part)!, s, 0, size))
    return runs.every((r) => {
      if (ids.has(r.id) || neverBegan(r) !== undefined || (isOver(r) && !isGuess(r))) return true
      // One that failed is of other code by now, and there these can have been before it.
      if (isRed(r)) return !isGuess(r) && partsOf(r).every((part) => covers(r, part, sizeOf(r)))
      const isMore = (part: Part): boolean => !covers(r, part) && (scopesIn(r, part).some((s) => its.hasPartOf(placeOf(r, part) ?? '?', s)) || (sizeOf(r) ?? 0) > most)
      return !partsOf(r).some((part) => part.kind === 'test' && isMore(part))
    })
  }
  const { tests, failed: lastWord } = testsNow()

  /**
   * Runs that failed and can be of the code of now, with something in them that no step runs. One that passed later takes it back, also when it ran more.
   * Of the tests also the one that is the last word on them, on whatever code: nobody has seen them pass since.
   */
  function failedOutside(): Testing['outside'] {
    const inPlan = new Set([...lines].flatMap(([step, line]) => (steps.includes(step) ? line.parts.flatMap((part) => (part.into === null ? [] : [keyIn(goInto(goInto('', line.into, folder), part.into ?? [], folder), part)])) : [])))
    const isBad = (r: Seen): boolean => {
      const { line, end } = r
      if (end?.end !== 'whole' || end.isOther || neverBegan(r) !== undefined || line.doubt !== undefined || line.mayTest || placeDoubt(r) !== undefined) return false
      return end.ok === false || ((end.counts?.failed ?? 0) > 0 && isTestLine(line))
    }
    const isLeftPart = (r: Seen, part: Part): boolean => placeOf(r, part) === undefined || !inPlan.has(keyIn(placeOf(r, part)!, part))
    const isLeft = (r: Seen): boolean => r.line.parts.some((part) => isLeftPart(r, part))
    const bad = seen.filter((r) => (isBad(r) || r === lastWord) && !told.has(r.id) && isLeft(r))
    if (bad.length === 0) return []
    needsLook = true
    const found = new Map<string, { command: string; failedAt: number }>()
    for (const r of bad) {
      // Of a run that the app saw no code for, it stands until the code is known to be another one.
      const isGone = look?.tree === undefined ? treesOf(r).length > 0 || otherFrom(r.overAt ?? Infinity) !== undefined : isPast(r)
      if (isGone && r !== lastWord) continue
      if (isOver(r, r.line.parts.filter((part) => isLeftPart(r, part)))) continue
      found.set(ownKey(r), { command: r.command, failedAt: r.end?.at ?? r.startedAt })
    }
    return [...found.values()]
  }
  const outside = hasPlan ? failedOutside() : []

  /**
   * Without a plan each command stands there by its last run, for good. Not one that was taken back since, none that never began on earlier code, and when
   * all tests pass now, none at all that ran on earlier code.
   */
  const isLaidDown = (r: Seen): boolean =>
    isTestRun(r) && ['failed', 'old', 'unclear'].includes(runOf(r).state) && (isOver(r) || (isPast(r) && (tests.is === 'passed' || neverBegan(r) !== undefined)))
  const others = unnamed.filter((r) => !isBefore(r))
  const telling = tellingOnes(others)
  const rest = tested(others, telling)
  const views = hasPlan ? judgedSteps.map((s) => s.view) : rest.map((e) => e.view)
  /** One that is only out of date has no word any more once the same was tested again. */
  const lastOf = new Map<string, number>()
  for (const { view } of rest) for (const r of view.runs) lastOf.set(r.id, Math.min(lastOf.get(r.id) ?? Infinity, view.runs[0]!.startedAt))
  const isFollowed = (r: Seen): boolean => runOf(r).state === 'old' && lastOf.get(r.id)! > r.startedAt
  const heads = hasPlan ? views.map((s) => s.state) : [...telling, ...rest.map((e) => e.run)].filter((r) => !isLaidDown(r) && !isFollowed(r)).map((r) => runOf(r).state)

  const has = (state: StepState): boolean => heads.includes(state)
  const count = (...states: StepState[]): number => views.filter((s) => states.includes(s.state)).length
  const isDone = views.length > 0 && views.every((s) => s.state === 'passed' || s.state === 'ticked')
  const isBegun = views.some((s) => s.state !== 'waiting' && s.state !== 'hand') || tests.is === 'passed' || tests.is === 'part'
  const isClean = takenOut.length + outside.length === 0
  /** One of today that says nothing any more is no run from before. */
  const none: Overall = !hasPlan && before.length > 0 && !rest.some((e) => e.isTest) ? 'unrecorded' : 'none'
  const own: Overall = has('failed')
    ? 'failing'
    : has('running')
      ? 'testing'
      : has('looking')
        ? 'looking'
        : has('old')
          ? 'old'
          : has('unclear')
            ? 'unclear'
            : !isBegun
              ? none
              : has('hand') || has('asks')
                ? 'waits'
                : isDone && hasPlan && isClean
                  ? 'tested'
                  : 'partly'
  /**
   * What the line below the head says of the tests binds it: "Failing" when that says that they failed, and "Partly tested" and "Tested" only where some
   * passed on the code of now. Nothing passed on it: "Out of date" when something passed on earlier code, else what the line says. A plan without any
   * test is one where the app saw none.
   */
  function headOf(): Overall {
    if (tests.is.startsWith('failed')) return 'failing'
    if (own !== 'partly' && own !== 'tested') return own
    if (tests.is === 'passed') return own
    if (tests.is === 'part') return 'partly'
    if (tests.is === 'none' && own === 'tested') return own
    if (tests.is === 'running') return 'testing'
    if (tests.is === 'looking') return 'looking'
    if (!isClean) return 'failing'
    if (testsPassedAt === 0 && seen.some((r) => isKnownTest(r) && runOf(r).state === 'old')) return 'old'
    return tests.is === 'none' || tests.is === 'unrecorded' ? none : 'unclear'
  }
  const inTests = hasPlan ? judgedSteps.filter(isTestStep).map((s) => s.view) : rest.filter((e) => e.isTest).map((e) => e.view)
  const stillTells = ({ view, failure }: { view: StepView; failure?: Seen | undefined }): boolean => failure !== undefined && view.state !== 'failed' && !isPast(failure) && !isElsewhere(failure)
  return {
    hasPlan,
    steps: views,
    others: hasPlan ? rest.map((e) => e.view) : [],
    before,
    takenOut,
    outside,
    overall: headOf(),
    count: { passed: count('passed'), failed: count('failed'), running: count('running'), ticked: count('ticked'), left: views.length - count('passed', 'failed', 'running', 'ticked') },
    tests,
    testCount: { passed: inTests.filter((s) => s.state === 'passed').length, failed: inTests.filter((s) => s.state === 'failed').length, all: inTests.length, told: [...(hasPlan ? judgedSteps : []), ...rest].filter(stillTells).length },
    needsLook
  }
}
