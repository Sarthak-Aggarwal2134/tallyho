// The words of the Testing tab: one name for each state, everywhere.
import type { CheckRun, Overall, StepState, StepView, Testing } from '@shared/testing/judge'
import { onDay, shortDate, stopwatch } from '../util/time'

export const STATE_WORDS: Record<StepState, string> = {
  waiting: 'Waiting',
  asks: 'Asks you',
  running: 'Running',
  passed: 'Passed',
  failed: 'Failed',
  old: 'Out of date',
  hand: 'By hand',
  ticked: 'You ticked it',
  unclear: 'Cannot tell',
  looking: 'Looking at the code'
}

export const OVERALL_WORDS: Record<Overall, string> = {
  failing: 'Failing',
  testing: 'Testing',
  looking: 'Looking at the code',
  old: 'Out of date',
  unclear: 'Cannot tell',
  waits: 'Waits for you',
  partly: 'Partly tested',
  tested: 'Tested',
  none: 'Not tested',
  unrecorded: 'No result recorded'
}

const SIGN: Record<Overall, StepState> = { failing: 'failed', testing: 'running', looking: 'looking', old: 'old', unclear: 'unclear', waits: 'hand', partly: 'waiting', tested: 'passed', none: 'waiting', unrecorded: 'waiting' }

/** The sign for the whole. Green stands for what the app saw alone: with a tick of the user among it, it is that sign. */
export const signOf = (t: Testing): StepState => (t.overall === 'tested' && t.count.ticked > 0 ? 'ticked' : SIGN[t.overall])

/** "14 s", "2:05": how long it took. */
export const tookWords = (ms: number): string => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : stopwatch(ms))

/** "14 s · 14:31", or "since 14:31" while it goes on. */
export const timesOf = ({ startedAt, endedAt }: CheckRun, now: number): string => (endedAt === undefined ? `since ${shortDate(startedAt, now)}` : `${tookWords(endedAt - startedAt)} · ${shortDate(endedAt, now)}`)

/** "11 runs from before the app kept results, the last on 25 Dec". `runs`: newest first. */
export const beforeLine = (runs: readonly CheckRun[], now: number): string =>
  `${runs.length} ${runs.length === 1 ? 'run' : 'runs'} from before the app kept results, ${runs.length === 1 ? '' : 'the last '}${onDay(runs[0]?.endedAt ?? runs[0]?.startedAt ?? now, now)}`

const lastEnd = (t: Testing): number => Math.max(0, ...t.steps.map((s) => s.run?.endedAt ?? 0))

const alsoFailed = (t: Testing): string[] => [
  ...(t.outside.length > 0 ? [`${t.outside.length} failed outside the plan`] : []),
  ...(t.takenOut.length > 0 ? [`${t.takenOut.length} failed and taken out`] : [])
]

/** "2 of 6 passed · 1 failed · 1 running · 2 left" */
export function countLine(t: Testing, now: number): string {
  const { passed, failed, running, ticked, left } = t.count
  if (t.overall === 'tested') {
    const what = [...(passed > 0 ? [`${passed} passed`] : []), ...(ticked > 0 ? [`${ticked} ticked by you`] : [])].join(', ')
    const end = lastEnd(t)
    return `${what}${end > 0 ? `, on the code of ${shortDate(end, now)}` : ', on the code as it is now'}`
  }
  if (t.steps.length + t.before.length === 0) return 'The app has not seen a check in this ticket'
  if (!t.hasPlan) return 'No test plan yet'
  return [
    `${passed} of ${t.steps.length} passed`,
    ...(ticked > 0 ? [`${ticked} ticked by you`] : []),
    ...(failed > 0 ? [`${failed} failed`] : []),
    ...(running > 0 ? [`${running} running`] : []),
    ...(left > 0 ? [`${left} left`] : []),
    ...alsoFailed(t)
  ].join(' · ')
}

/** For the header of a column: "Tests 2 of 6, 1 failed". */
export function shortLine(t: Testing): string {
  const { passed, failed, all, told } = t.testCount
  const mayHave = told > 0 ? [`${told} may have failed`] : []
  const say = (...words: string[]): string => words.join(', ')
  switch (t.overall) {
    case 'old':
      return say('Tests out of date', ...mayHave)
    case 'unclear':
      return say('Tests: cannot tell', ...mayHave)
    case 'looking':
      return 'Tests: looking at the code'
    case 'testing':
      return `${t.tests.is === 'running' ? 'Tests' : 'Checks'} are running`
    case 'waits':
      return say('Tests wait for you', ...mayHave)
    case 'tested':
      return 'Tested'
    case 'none':
      return say('Not tested', ...mayHave)
    case 'unrecorded':
      return 'Tests: no result recorded'
    default: {
      // "Tests" is a word on tests alone. Types, lint and builds are told apart, and only where one failed.
      const others = t.count.failed - failed
      const done = all > 0 ? `Tests ${passed}${t.hasPlan ? ` of ${all}` : ' passed'}` : t.hasPlan ? `Checks ${t.count.passed} of ${t.steps.length}` : 'No test seen'
      return say(done, ...(failed > 0 ? [`${failed} failed`] : []), ...(others > 0 ? [`${others} ${all > 0 ? 'other ' : ''}${others === 1 ? 'check' : 'checks'} failed`] : []), ...alsoFailed(t).slice(0, 1), ...mayHave)
    }
  }
}

/** The same where nobody looks at the code, as on the page of a folder: what only a look can say is said where the look is. */
export const restLine = (t: Testing): string => (t.overall === 'looking' ? 'Tests: open the ticket to see whether they passed on the code as it is now' : shortLine(t))

/** What stands under a node: "14 s · 14:31". */
export function whenLine(s: StepView, now: number): string {
  if (s.state === 'waiting') return s.run ? shortDate(s.run.endedAt ?? s.run.startedAt, now) : 'not run yet'
  if (s.state === 'hand') return 'waits for you'
  if (s.tickedAt !== undefined) return shortDate(s.tickedAt, now)
  if (s.run?.endedAt === undefined) return s.run ? shortDate(s.run.startedAt, now) : ''
  return `${tookWords(s.run.endedAt - s.run.startedAt)} · ${shortDate(s.run.endedAt, now)}`
}

/** What is known of a run that proves nothing stands before the reason why it does not. */
export const sayRun = ({ known, why }: Pick<CheckRun, 'known' | 'why'>): string => (known === undefined ? why : `${known} ${why}`)
/** The same of a step, as long as it is its run that says so. */
export const sayStep = ({ run, why }: Pick<StepView, 'run' | 'why'>): string => (run?.why === why ? sayRun(run) : why)

/** "Unit, step 3 of 6, failed, 1 failed, 211 passed" */
export const spokenStep = (s: StepView, i: number, of: number): string =>
  [s.name, `step ${i + 1} of ${of}`, STATE_WORDS[s.state].toLowerCase(), ...((s.state === 'waiting' && !s.run) || s.state === 'hand' ? [] : [sayStep(s)]), ...(s.also ? [`an earlier run: ${STATE_WORDS[s.also.state].toLowerCase()}, ${sayRun(s.also)}`] : [])].join(', ')

/** Such a state has its reason right beside it; of every other one it stands in a line of its own. */
export const isEnd = (state: StepState): boolean => state === 'passed' || state === 'failed'
/** "npm test in packages/web": what was tested, where no plan has a name for it. */
export const nameInFull = ({ name, note }: Pick<StepView, 'name' | 'note'>): string => (note === undefined ? name : `${name} ${note}`)
/** A run that the state does not tell of, for a line of its own: "The last run, 14:31: cannot tell. 18 passed, by what it printed." */
export const alsoLine = (which: 'The last run' | 'An earlier run', run: CheckRun, now: number): string =>
  `${which}, ${shortDate(run.endedAt ?? run.startedAt, now)}: ${STATE_WORDS[run.state].toLowerCase()}. ${sayRun(run).replace(/[^.]$/, '$&.')}`

/** All that stands beside it, for whoever hears only its name: "npm test in packages/web, cannot tell, 3 failed, by what it printed. It was stopped before its end., 3 runs". */
export function spokenEntry(s: StepView): string {
  const other = (which: string, run: CheckRun | undefined): string[] => (run === undefined ? [] : [`${which}: ${STATE_WORDS[run.state].toLowerCase()}, ${sayRun(run)}`])
  return [
    nameInFull(s),
    STATE_WORDS[s.state].toLowerCase(),
    ...(s.state === 'running' || s.state === 'looking' ? [] : [sayStep(s)]),
    ...(s.runs.length > 1 ? [`${s.runs.length} runs`] : []),
    ...other('the last run', s.last),
    ...other('an earlier run', s.also)
  ].join(', ')
}
