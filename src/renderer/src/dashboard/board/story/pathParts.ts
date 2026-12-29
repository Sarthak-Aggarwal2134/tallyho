// The path of a case on the page. Pure: the steps that main has found go in, and what stands beside them comes out.
import { STORY_LIMITS, type BoardStory, type StoryPath, type StoryStep } from '@shared/board'
import { isTestFile } from '@shared/changeImpact'
import { fileNameOf } from '@shared/changePicture'
import type { DiffFile } from '@shared/diff'
import { plainText } from '@shared/sanitize'
import { boxOf, type BoxId } from './storyParts'

/** One that was not there before has no number: those of the others are the same before and now. */
export function numbersOf(steps: readonly StoryStep[]): string[] {
  let n = 0
  return steps.map((s) => (s.before === 'absent' ? '+' : String(++n)))
}

/** So many steps stand in the first view, and so many where there is less room. */
const MOST_SMALL = 6
export const MOST_SHORT = 4
/** What the case only passes through says least: what changed, what is reached for the first time, and where it goes into a library say more. */
const weightOf = (s: StoryStep, at: number, steps: readonly StoryStep[]): number => (s.isChanged ? 3 : s.before !== s.now || s.now === 'stopped' ? 2 : s.library && !steps.slice(0, at).some((x) => x.library?.name === s.library!.name) ? 1 : 0)
/** Without these nobody understands it: where it begins, what is new or else changed, where it stopped before, and the end. */
function musts(steps: readonly StoryStep[]): number[] {
  const added = steps.findIndex((s) => s.isChanged && s.before === 'absent')
  return [0, added < 0 ? steps.findIndex((s) => s.isChanged) : added, steps.findIndex((s) => s.before === 'stopped'), steps.length - 1]
}
/** The steps for the first view, with their place on the whole path. `passed`: how many right before each stand nowhere. */
export function smallOf(steps: readonly StoryStep[], most = MOST_SMALL): Array<{ step: StoryStep; at: number; passed: number }> {
  const its = musts(steps)
  const weight = (at: number): number => (its.includes(at) ? 4 : weightOf(steps[at]!, at, steps))
  const kept = new Set([...steps.keys()].toSorted((a, b) => weight(b) - weight(a) || a - b).slice(0, most))
  let passed = 0
  return steps.flatMap((step, at) => {
    passed += step.passed ?? 0
    if (!kept.has(at)) {
      passed++
      return []
    }
    const its = { step, at, passed }
    passed = 0
    return [its]
  })
}

/** What of a file's name goes first where there is no room, and its end, which stays: "order_expor" and "ter.py". */
export function cutName(name: string): [head: string, tail: string] {
  const dot = name.lastIndexOf('.')
  const end = dot > 0 && name.length - dot <= 6 ? name.length - dot + 3 : 3
  return name.length <= 10 ? ['', name] : [name.slice(0, -end), name.slice(-end)]
}

export interface Band {
  library?: NonNullable<StoryStep['library']>
  steps: StoryStep[]
}
/** From the first step of a library to its last one: what stands between runs inside of it. */
export function bandsOf(steps: readonly StoryStep[]): Band[] {
  const bands: Band[] = []
  for (let at = 0; at < steps.length; ) {
    const { library } = steps[at]!
    const end = library ? steps.findLastIndex((s) => s.library?.name === library.name) + 1 : ((n) => (n < 0 ? steps.length : n))(steps.findIndex((s, i) => i > at && s.library !== undefined))
    bands.push({ ...(library && { library }), steps: steps.slice(at, end) })
    at = end
  }
  return bands
}

const isIn = (s: StoryStep, file: string | undefined, line: number | undefined): boolean => s.library === undefined && s.file === file && line !== undefined && line >= s.line && line <= (s.to ?? s.line)
/** By its place in the code; else the one that changed, for before the one where it stopped, and for the start the first. */
export function firstStepOf({ steps }: StoryPath, story: BoardStory, id: BoxId): number {
  const box = boxOf(story, id)
  const placed = steps.findIndex((s) => isIn(s, box?.file, box?.line))
  if (placed >= 0) return placed
  if (id === 'start') return 0
  const stopped = id.startsWith('before') ? steps.findIndex((s) => s.before === 'stopped') : -1
  return stopped >= 0 ? stopped : steps.findIndex((s) => s.isChanged)
}

/** Those of the step itself first, then those of its file that belong to no other step. */
export function explainsOf(steps: readonly StoryStep[], step: StoryStep, explains: BoardStory['explains']): BoardStory['explains'] {
  const its = explains.filter((e) => e.file === step.file)
  const inside = its.filter((e) => isIn(step, e.file, e.line))
  return [...inside, ...its.filter((e) => !inside.includes(e) && !steps.some((s) => s !== step && isIn(s, e.file, e.line)))].slice(0, STORY_LIMITS.explains)
}

const MOST_NAMED = 2
const linesOf = (files: readonly DiffFile[]): string => {
  const sum = (key: 'added' | 'removed'): number => files.reduce((n, f) => n + (f[key] ?? 0), 0)
  return [[sum('added'), '+'], [sum('removed'), '−']].flatMap(([n, sign]) => (n === 0 ? [] : [` ${sign}${n!.toLocaleString('en-US')}`])).join('')
}
/** What else of the change there is, by git: "tests +93". */
export function offPath(files: readonly DiffFile[] | undefined, steps: readonly StoryStep[]): string[] {
  const off = (files ?? []).filter((f) => f.isNow === undefined && !steps.some((s) => s.library === undefined && s.file === f.path))
  const [tests, others] = [off.filter((f) => isTestFile(f.path)), off.filter((f) => !isTestFile(f.path))]
  const named = others.length > MOST_NAMED + 1 ? others.slice(0, MOST_NAMED) : others
  const left = others.length - named.length
  return [...(tests.length > 0 ? [`tests${linesOf(tests)}`] : []), ...named.map((f) => `${plainText(fileNameOf(f.path))}${linesOf([f])}`), ...(left > 0 ? [`${left} more files`] : [])]
}

/** Which steps the tests really run, and what is a stand-in there. */
export function testedText({ steps, tested }: StoryPath): string | undefined {
  if (!tested) return undefined
  const { from, to, says } = tested
  const numbers = numbersOf(steps)
  const [first, last] = [from, to].map((at) => (at === undefined ? undefined : steps[at])) as [StoryStep | undefined, StoryStep | undefined]
  const range = !first || !last ? undefined : numbers[from!] === '+' || numbers[to!] === '+' ? (from === to ? `Only ${plainText(first.name)}.` : `From ${plainText(first.name)} to ${plainText(last.name)}.`) : from === to ? `Step ${numbers[from!]}.` : `Steps ${numbers[from!]} to ${numbers[to!]}.`
  return [range, says && plainText(says)].filter(Boolean).join(' ') || undefined
}
