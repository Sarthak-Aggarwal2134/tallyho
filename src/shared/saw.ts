// What the app itself saw of a ticket once a turn of Claude is over: its tests, its files, its commits. Claude's own word stands beside a fact only
// where the two differ, and the app says what it saw or did not see, never who is right.
import type { HalfDone } from './restore'
import type { Claims } from './summary'
import type { Pull } from './pulls'
import type { Testing, TestsNow } from './testing/judge'

/** The pull request of a ticket's branch, as it was when the user read it last. `head`: the branch that it is on. */
export type OwnPull = Pick<Pull, 'name' | 'state' | 'head'> & {
  readAt: number
  /** The commit that was read. */
  commit?: string
  /** What GitHub asks of a review, and how many checks of that commit ended how. Absent: GitHub said nothing of it, or could not be asked. */
  decision?: 'waits' | 'approved' | 'changes'
  checks?: { passed: number; failed: number; running: number; skipped?: number }
}

/** One look of main. What git could not say is not there. */
export interface Saw {
  /** When it began. */
  at: number
  /** Something is committed or lies in the folder that was not there when the branch began. */
  hasChange: boolean
  /** So many files are not as they were committed, new ones too. */
  uncommitted?: number
  /** So many more could be, and nobody can tell: they go through a program of git, as with Git LFS, or lie in a repo inside this one. */
  untold?: number
  /** git is in the middle of this. */
  halfDone?: HalfDone
  /** Commits of the branch that the default branch does not have. */
  commits?: number
  /** Those of them that no branch of the ticket's server has, as far as this Mac knows since its last fetch. Not there when it cannot know (main/testing/server.ts). */
  unpushed?: number
  /** That of the ticket's branch, as it was when the user last read it. */
  pull?: OwnPull
  /** Whether the folder is at the very commit that was read, with nothing in it that is not committed. Not there when nobody can tell. */
  isPullOfNow?: boolean
  /** What Claude has said of the very code that is there now. What it said of another one is left out. */
  claims?: Claims
  /** When. A run of the tests that began after that says more than it. */
  claimsAt?: number
  /** That code. Only with claims. */
  tree?: string
}

const plural = (n: number, one: string): string => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`

export interface TestFact extends Omit<TestsNow, 'lastAt'> {
  words: string
}
const FACTS: Record<TestsNow['is'], string> = {
  passed: 'Tests passed on this code',
  part: 'Some tests passed on this code',
  failed: 'Tests failed on this code',
  'failed-before': 'The last run of the tests failed, on earlier code',
  'failed-last': 'The last run of the tests failed',
  old: 'Tests ran on earlier code, and not on this',
  none: 'The app saw no test on this code',
  unsure: 'The app cannot tell whether the tests passed',
  unrecorded: 'No result of the tests was recorded',
  running: 'Tests are running',
  looking: 'Looking at the code'
}
/** Of the tests alone, as the judge of the tab Testing has them (testing/judge.ts). */
export const testFact = ({ tests: { is, isMixed } }: Pick<Testing, 'tests'>): TestFact => ({ is, words: FACTS[is], ...(isMixed && { isMixed }) })

export interface SawPart {
  is: 'tests' | 'halfDone' | 'committed' | 'pushed' | 'pull'
  words: string
  /** `passed` is green, which only what the app saw run can be. */
  sign: 'passed' | 'failed' | 'done' | 'open'
  /** In the place of the words, where Claude has said something else. */
  differs?: string
  /** More about it, for whoever asks. */
  why?: string
  /** It is not of this look: so it stood when the user read it. */
  readAt?: number
}

/** Nothing on this code that Claude's word could rest on. */
const UNSEEN: ReadonlySet<TestsNow['is']> = new Set(['none', 'old', 'failed-before'])
function testsDiffer(said: Claims['tests'], { is, isMixed }: TestFact): string | undefined {
  if (said === undefined || isMixed) return undefined
  if (said === 'not run') return is === 'passed' || is === 'part' ? 'Claude says no test ran. The app saw some pass on this code.' : is === 'failed' ? 'Claude says no test ran. The app saw some fail on this code.' : undefined
  if (said === 'failed') return is === 'passed' ? 'Claude says the tests failed. The app saw them pass on this code.' : is === 'none' || is === 'old' ? 'Claude says the tests failed. The app saw none on this code.' : undefined
  if (is === 'failed') return 'Claude says the tests passed. The app saw them fail on this code.'
  if (is === 'failed-last') return 'Claude says the tests passed. The last run that the app saw failed.'
  return UNSEEN.has(is) ? 'Claude says the tests passed. The app saw none on this code.' : undefined
}
function committedDiffers(said: Claims['committed'], n: number): string | undefined {
  if (said === 'yes' && n > 0) return `Claude says all is committed. The app saw ${plural(n, 'file')} that ${n === 1 ? 'is' : 'are'} not.`
  return said === 'no' && n === 0 ? 'Claude says not all is committed. The app saw nothing left to commit.' : undefined
}
function pushedDiffers(said: Claims['pushed'], n: number): string | undefined {
  if (said === 'yes' && n > 0) return `Claude says it is pushed. By the last fetch, ${plural(n, 'commit')} ${n === 1 ? 'is' : 'are'} not on the server.`
  return said === 'no' && n === 0 ? 'Claude says it is not pushed. By the last fetch, all its commits are on the server.' : undefined
}

/** As it was then. */
const STATE: Record<Pull['state'], string> = { open: 'was open', draft: 'was a draft', closed: 'was closed', merged: 'was merged' }
const UNTOLD = 'It goes through a program of git, as with Git LFS, or lies in a repository inside this one. The app runs no such program, so it cannot see whether this is committed.'
const SERVER = 'As this Mac knows the server since its last fetch. The app fetches nothing.'

function committedWords(n: number, untold: number): string {
  if (untold === 0) return n > 0 ? `${plural(n, 'file')} not committed` : 'All committed'
  return n > 0 ? `${plural(n, 'file')} not committed, and ${untold.toLocaleString('en-US')} that the app cannot tell` : `${plural(untold, 'file')} that the app cannot tell`
}

export function sawParts(testing: Pick<Testing, 'tests'>, { uncommitted, untold = 0, halfDone, commits = 0, unpushed, pull, claims, claimsAt = Infinity }: Saw): SawPart[] {
  const tests = testFact(testing)
  // A word on the tests is of before, once another run began.
  const isOlder = (testing.tests.lastAt ?? 0) > claimsAt
  const testsSign = tests.is === 'passed' ? 'passed' : tests.is.startsWith('failed') ? 'failed' : 'open'
  const parts: Array<Omit<SawPart, 'differs'> & { differs?: string | undefined }> = [{ is: 'tests', words: tests.words, sign: testsSign, differs: isOlder ? undefined : testsDiffer(claims?.tests, tests) }]
  if (halfDone !== undefined) parts.push({ is: 'halfDone', words: `A ${halfDone} is half done`, sign: 'open' })
  // In the middle of something not all is committed, whatever lies in the folder.
  if (uncommitted !== undefined && (uncommitted + untold > 0 || halfDone === undefined)) {
    const isTold = untold === 0 && !(halfDone !== undefined && uncommitted === 0)
    parts.push({ is: 'committed', words: committedWords(uncommitted, untold), sign: uncommitted + untold > 0 ? 'open' : 'done', ...(untold > 0 && { why: UNTOLD }), differs: isTold ? committedDiffers(claims?.committed, uncommitted) : undefined })
  }
  // Before the first commit there is nothing to push.
  if (unpushed !== undefined && commits > 0) parts.push({ is: 'pushed', words: unpushed > 0 ? `${plural(unpushed, 'commit')} not pushed, by the last fetch` : 'Pushed, by the last fetch', sign: unpushed > 0 ? 'open' : 'done', why: SERVER, differs: pushedDiffers(claims?.pushed, unpushed) })
  if (pull) parts.push({ is: 'pull', words: `${pull.name} ${STATE[pull.state]}`, sign: pull.state === 'merged' ? 'done' : 'open', readAt: pull.readAt })
  return parts.map(({ differs, ...part }) => ({ ...part, ...(differs !== undefined && { differs }) }))
}
