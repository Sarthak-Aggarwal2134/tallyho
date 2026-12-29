// The test plan as Claude writes it, and the ticks of the user. Both are data of others: shown as text, and never run.
import * as z from 'zod'
import { plainText } from '../sanitize'
import { shorten } from '../text'
import { readCommand, type Part } from './command'

export const MAX_STEPS = 12
const MAX_NAME = 60
const MAX_COMMAND = 300
const MAX_HOW = 300
/** Steps that Claude has taken out. More than anybody makes: one that failed must not get lost. */
const MAX_REMOVED = 200

export interface PlanStep {
  name: string
  /** What runs it. Without one, only a person can do it. */
  command?: string
  /** What to look at, in words. */
  how?: string
  /** Claude says that it has passed. That is no more than its word. */
  saysPassed?: true
}
export interface TestPlan {
  steps: PlanStep[]
  updatedAt: number
  /** Steps that were in the plan before, and when they went. */
  removed?: Array<{ step: PlanStep; at: number }>
}
/** `tree`: the code that the user has ticked it on. */
export interface Tick {
  key: string
  at: number
  tree: string
}

const words = (max: number) => z.string().transform((s) => shorten(plainText(s), max))
const optional = <S extends z.ZodType>(schema: S) => schema.optional().catch(undefined)

const stepInput = z
  .object({
    name: words(MAX_NAME).describe('Two or three words, such as "Unit tests"'),
    // Cut, a command would be another one. A longer one is left out by itself, and the step becomes one by hand.
    command: optional(z.string().max(MAX_COMMAND)).describe('The one command that runs it, exactly as you will run it. Left out for a step that only a person can do.'),
    how: optional(words(MAX_HOW)).describe('What to look at, for a step by hand'),
    saysPassed: optional(z.boolean()).describe('true when it has passed. The app shows it only as your word: it looks for the run itself.')
  })
  .transform(({ name, command, how, saysPassed }): PlanStep => ({
    name,
    ...(command !== undefined && plainText(command) !== '' && { command: command.trim() }),
    ...(how !== undefined && how !== '' && { how }),
    ...(saysPassed === true && { saysPassed: true })
  }))

/** A step that cannot be read is left out alone, and what is too much is cut. */
export const planInputSchema = z.array(stepInput.nullable().catch(null)).transform((list) => list.filter((s) => s !== null && s.name !== '').slice(0, MAX_STEPS) as PlanStep[])

const storedStep = z.looseObject({ name: z.string(), command: z.string().optional(), how: z.string().optional(), saysPassed: z.literal(true).optional().catch(undefined) })
export const testPlanSchema: z.ZodType<TestPlan> = z.looseObject({
  steps: z.array(storedStep),
  updatedAt: z.number(),
  removed: z.array(z.looseObject({ step: storedStep, at: z.number() })).optional()
})
export const ticksSchema: z.ZodType<{ ticks: Tick[] }> = z.looseObject({ ticks: z.array(z.looseObject({ key: z.string(), at: z.number(), tree: z.string() })) })

/** With other variables, or of another package, it is another command. */
const partKey = (p: Part): string => [...(p.env ?? []), ...(p.package === undefined ? [] : [`of ${p.package}`]), ...p.words].join('\u0001')
export const partKeys = (parts: readonly Part[]): string[] => parts.map(partKey)

/** Where in the folder a line of the plan runs; undefined when it leads out of it. */
export function dirOf(into: readonly string[], folder: string | undefined): string | undefined {
  let at: string[] = []
  for (const to of into) {
    let rest = to
    if (to.startsWith('/')) {
      if (folder === undefined || (to !== folder && !to.startsWith(`${folder}/`))) return undefined
      at = []
      rest = to.slice(folder.length)
    }
    if (rest.startsWith('~')) return undefined
    for (const name of rest.split('/')) {
      if (name === '' || name === '.') continue
      if (name !== '..') at.push(name)
      else if (at.pop() === undefined) return undefined
    }
  }
  return at.join('/')
}

/**
 * A folder as the judge tells one from another: '' is that of the ticket, `web/api` one inside it, and one that begins with `/` or `~` lies elsewhere.
 * `start`: such a folder, `into`: where it goes on from there.
 */
export function goInto(start: string, into: readonly string[], folder: string | undefined): string {
  const top = folder ?? '/\u0000'
  const isWhole = (path: string): boolean => /^[/~]/.test(path)
  const last = into.findLastIndex(isWhole)
  const all = [...(last === -1 ? [isWhole(start) ? start : `${top}/${start}`] : []), ...into.slice(Math.max(last, 0))].join('/')
  const at: string[] = []
  for (const name of all.split('/')) {
    if (name === '..') at.pop()
    else if (name !== '' && name !== '.') at.push(name)
  }
  const path = `${all.startsWith('~') ? '' : '/'}${at.join('/')}`
  return path === top ? '' : path.startsWith(`${top}/`) ? path.slice(top.length + 1) : path
}

/** For the screen: "web", "../main", or "the worktree agent-1". */
export function placeWords(place: string, folder: string | undefined): string {
  const tree = /(?:^|\/)\.claude\/worktrees\/([^/]+)(?:\/(.+))?$/.exec(place)
  if (tree) return `the worktree ${tree[1]}${tree[2] === undefined ? '' : `, ${tree[2]}`}`
  if (!place.startsWith('/') || folder === undefined) return place
  const [from, to] = [folder.split('/'), place.split('/')]
  const same = from.findIndex((name, i) => name !== to[i])
  // Close by it is said from here, as the line says it.
  return same < from.length - 2 ? place : [...from.slice(same).map(() => '..'), ...to.slice(same)].join('/')
}

/** Says which step it is: by what it runs, or for one by hand by its words. */
export function stepKey(step: PlanStep, folder?: string): string {
  if (step.command === undefined) return `hand\u0002${step.name}\u0002${step.how ?? ''}`
  const { parts, into, doubt } = readCommand(step.command)
  return doubt !== undefined || parts.length === 0 ? `line\u0002${step.command}` : `run\u0002${dirOf(into, folder) ?? '..'}\u0002${partKeys(parts).join('\u0002')}`
}

/** The new plan over the one before it: what is not in it any more is noted. */
export function nextPlan(before: TestPlan | null, all: readonly PlanStep[], at: number, folder?: string): TestPlan {
  // Two that run the same are one.
  const steps = all.filter((s, i) => all.findIndex((x) => stepKey(x, folder) === stepKey(s, folder)) === i)
  const kept = new Set(steps.map((s) => stepKey(s, folder)))
  const gone = [...(before?.removed ?? []), ...(before?.steps ?? []).filter((s) => s.command !== undefined).map((step) => ({ step, at }))].filter((r) => !kept.has(stepKey(r.step, folder)))
  // Of one that went twice, the last time.
  const removed = [...new Map(gone.map((r) => [stepKey(r.step, folder), r])).values()].slice(-MAX_REMOVED)
  return { steps, updatedAt: at, ...(removed.length > 0 && { removed }) }
}
