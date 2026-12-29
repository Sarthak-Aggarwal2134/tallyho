// A scene of Claude's story as what is drawn (steps in lanes) and as what is played (one cue after the other). Pure.
import { repoPath } from './changePicture'
import { plainText } from './sanitize'
import type { StepKind, StoryScene } from './summary'

export type Lane = 'both' | 'before' | 'after'

export interface SceneStep {
  id: string
  lane: Lane
  /** Its place in the row, from 0. Before and after count on from the shared ones, beside each other. */
  column: number
  kind: StepKind
  text: string
  say?: string
  outcome?: 'good' | 'bad'
  /** The changed file that makes it happen, from the root of the repository. Only one that git lists. */
  file?: string
}

export interface ScenePicture {
  when: string
  /** The shared ones, then before, then after. */
  steps: SceneStep[]
  /** From one step to the next, by id. */
  links: Array<{ from: string; to: string }>
  columns: number
  /** Before and after stand beside each other. With one of them alone there is a single row. */
  hasFork: boolean
}

/**
 * The shared steps, and then two lanes. Claude's order can be odd: a step of both that comes after the fork stands in each lane
 * at its place there. Null when no step has words.
 */
export function scenePicture(scene: StoryScene, changed: ReadonlySet<string>, roots: readonly string[]): ScenePicture | null {
  const lanes: Record<Lane, Array<Omit<SceneStep, 'id' | 'lane' | 'column'>>> = { both: [], before: [], after: [] }
  let isForked = false
  for (const { side, kind, text: said, say: long, outcome, file: named } of scene.steps) {
    const text = plainText(said)
    if (!text) continue
    const say = plainText(long ?? '')
    const file = named === undefined ? null : repoPath(named, roots)
    const known = { kind, text, ...(say && { say }), ...(outcome && { outcome }) }
    const step = { ...known, ...(file !== null && changed.has(file) && { file }) }
    if (side !== 'both') isForked = true
    if (!isForked) lanes.both.push(step)
    else if (side !== 'both') lanes[side].push(step)
    else {
      // It happened before the change too, so no file made it happen.
      lanes.before.push(known)
      lanes.after.push(known)
    }
  }
  const shared = lanes.both.length
  const steps = (['both', 'before', 'after'] as const).flatMap((lane) => lanes[lane].map((step, i): SceneStep => ({ ...step, id: `${lane}-${i}`, lane, column: lane === 'both' ? i : shared + i })))
  if (steps.length === 0) return null
  const links = steps.flatMap(({ id, lane, column }) => {
    if (column === 0) return []
    const isFirst = lane !== 'both' && column === shared
    return [{ from: isFirst ? `both-${shared - 1}` : `${lane}-${column - (lane === 'both' ? 0 : shared) - 1}`, to: id }]
  })
  return { when: plainText(scene.when), steps, links, columns: Math.max(...steps.map((s) => s.column)) + 1, hasFork: lanes.before.length > 0 && lanes.after.length > 0 }
}

/** The step from which a change goes on to a place: the first one of now that comes from the same file, else the first of now. */
export function sourceOf(picture: ScenePicture, files: readonly string[]): string {
  const now = picture.steps.filter((s) => s.lane === 'after')
  return (now.find((s) => s.file !== undefined && files.includes(s.file)) ?? now[0] ?? picture.steps.at(-1)!).id
}

export type Part = 'before' | 'now' | 'places'

/** One moment of the film. */
export interface Cue {
  part: Part
  /** The caption. */
  say: string
  /** The step or place that lights up. */
  step?: string
  place?: number
  /** All places that have no moment of their own light up. */
  isRest?: true
}

/** A place, as the film speaks of it. */
export interface PlayedPlace {
  name: string
  effect: 'changes' | 'safe' | 'unclear'
}
/** So many places light up one by one. */
export const MAX_PLAYED = 6

const EFFECT_SAID: Record<PlayedPlace['effect'], string> = { unclear: 'not clear yet', changes: 'something is different there now', safe: 'safe, it stays the same' }
const sentence = (s: string): string => (/[.!?…]$/.test(s) ? s : `${s}.`)

/** The film of a scene: before, now, and what else feels it. A part that has nothing to show is not there. */
export function cuesOf(picture: ScenePicture, places: readonly PlayedPlace[]): Cue[] {
  const of = (lane: Lane, part: Part): Cue[] => picture.steps.filter((s) => s.lane === lane).map((s) => ({ part, step: s.id, say: s.say ?? sentence(s.text) }))
  const [hasShared, hasBefore, hasAfter] = (['both', 'before', 'after'] as const).map((lane) => picture.steps.some((s) => s.lane === lane))
  const cues: Cue[] = []
  if (hasBefore || (hasShared && hasAfter)) {
    cues.push(...of('both', 'before'), ...of('before', 'before'))
    if (!hasBefore) cues.push({ part: 'before', say: 'Before, it ended there.' })
    cues.push({ part: 'now', say: hasAfter ? 'The same again, with this change.' : hasShared ? 'Now it ends earlier.' : 'Now none of this happens.' })
  } else cues.push(...of('both', 'now'))
  cues.push(...of('after', 'now'))
  if (places.length > 0) {
    cues.push({ part: 'places', say: 'This is what else feels it.' })
    places.slice(0, MAX_PLAYED).forEach(({ name, effect }, i) => cues.push({ part: 'places', place: i, say: `${name}: ${EFFECT_SAID[effect]}.` }))
    const rest = places.length - MAX_PLAYED
    if (rest > 0) cues.push({ part: 'places', isRest: true, say: `And ${rest} more ${rest === 1 ? 'place' : 'places'}.` })
  }
  return cues
}

/** What the caption says once the film is over, and when it does not play. */
export function lastWords(cues: readonly Cue[], places: readonly PlayedPlace[]): string {
  const open = places.filter((p) => p.effect === 'unclear')
  if (open.length === 1) return `One place needs a look: ${open[0]!.name}.`
  if (open.length > 1) return `${open.length} places need a look.`
  return cues.findLast((c) => c.part === 'now')?.say ?? ''
}
