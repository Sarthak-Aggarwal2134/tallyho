// What of a summary is saved as it came, what is not, and what Claude is told of that: nothing is changed or left out without a word.
import { plainText } from '@shared/sanitize'
import {
  MAX_AFFECTED,
  MAX_CHANGE_CHARS,
  MAX_CHANGES,
  MAX_GIST_CHARS,
  MAX_HEADLINE_CHARS,
  MAX_IDEAS,
  MAX_NAME_CHARS,
  MAX_REASON_CHARS,
  MAX_SAY_CHARS,
  MAX_SCENES,
  MAX_SIDE_STEPS,
  MAX_STEP_CHARS,
  MAX_WAYS,
  type AffectedPlace,
  type Idea,
  type StoryScene,
  type StoryStep,
  type SummaryInput,
  type Way
} from '@shared/summary'
import { shorten } from '@shared/text'

const MAX_NAMED = 10
const name = (s: string): string => `"${shorten(plainText(s), 60)}"`
/** The first of them by name, and how many more. */
const listed = (all: string[]): string => (all.length > MAX_NAMED ? `${all.slice(0, MAX_NAMED).join(', ')} and ${all.length - MAX_NAMED} more` : all.join(', '))

/** Those that need the user stay first, then those that are different now, then the safe ones. What stays keeps its order. */
function placesToKeep(all: AffectedPlace[]): AffectedPlace[] {
  const kept = new Set((['unclear', 'changes', 'safe'] as const).flatMap((effect) => all.filter((p) => p.effect === effect)).slice(0, MAX_AFFECTED))
  return all.filter((p) => kept.has(p))
}

/** Of each side the first steps, and always its last one: it says how it ended. */
function stepsToKeep({ steps }: StoryScene): StoryStep[] {
  return steps.filter((step) => {
    const own = steps.filter((s) => s.side === step.side)
    const max = MAX_SIDE_STEPS[step.side]
    return own.length <= max || own.indexOf(step) < max - 1 || step === own.at(-1)
  })
}

/** The one that was taken stays first, then those that played a part in the decision. What stays keeps its order. */
function waysToKeep(all: Way[]): Way[] {
  const rank = (w: Way): number => (w.isTaken ? 0 : w.weighed === 'working' ? 1 : 2)
  const kept = new Set(all.toSorted((a, b) => rank(a) - rank(b)).slice(0, MAX_WAYS))
  return all.filter((w) => kept.has(w))
}

/** What is saved: no entry that could not be read. */
type Fits<T> = Omit<T, 'ways' | 'ideas'> & { ways?: Way[]; ideas?: Idea[] }

/** Of a list that Claude sent, what could be read. Undefined when that is nothing: an empty list says something of its own. */
function readable<E>(all: Array<E | null>, what: string, needs: string, said: string[]): E[] | undefined {
  const list = all.filter((e) => e !== null)
  const lost = all.length - list.length
  if (lost > 0) said.push(`${lost} of ${all.length} ${what} could not be read: each needs ${needs}. ${list.length === 0 ? `So ${what} stays as it was. S` : 'The others are saved. Correct it, and s'}end the whole list again.`)
  return lost > 0 && list.length === 0 ? undefined : list
}

export function fitSummary<T extends Pick<SummaryInput, 'changes' | 'affected' | 'story' | 'ways' | 'ideas'>>(given: T): { fits: Fits<T>; said: string[] } {
  const said: string[] = []
  const cut: string[] = []
  /** `what` names the text for Claude. */
  const fit = (s: string, max: number, what: string): string => {
    const short = shorten(s, max)
    if (short !== s) cut.push(`${what} (${max} characters at most)`)
    return short
  }
  const without = <E>(all: E[], kept: E[], nameOf: (e: E) => string): string => listed(all.filter((e) => !kept.includes(e)).map((e) => name(nameOf(e))))

  const { ways: sentWays, ideas: sentIdeas, ...rest } = given
  const fits: Fits<T> = rest
  if (given.changes) {
    const kept = given.changes.slice(0, MAX_CHANGES)
    if (kept.length < given.changes.length) said.push(`Left out, as changes takes at most ${MAX_CHANGES} files: ${without(given.changes, kept, (c) => c.file)}. Put the files that matter most first, and send the whole list again.`)
    fits.changes = kept.map((c) => ({
      ...c,
      what: fit(c.what, MAX_CHANGE_CHARS, `what of ${name(c.file)}`),
      ...(c.why !== undefined && { why: fit(c.why, MAX_CHANGE_CHARS, `why of ${name(c.file)}`) }),
      ...(c.sideEffects !== undefined && { sideEffects: fit(c.sideEffects, MAX_CHANGE_CHARS, `sideEffects of ${name(c.file)}`) })
    }))
  }
  if (given.affected) {
    const unproven = new Set<AffectedPlace>()
    const all = given.affected.map((p): AffectedPlace => {
      if (p.effect !== 'safe' || plainText(p.evidence ?? '') !== '') return p
      const unclear: AffectedPlace = { ...p, effect: 'unclear' }
      unproven.add(unclear)
      return unclear
    })
    const kept = placesToKeep(all)
    const named = kept.filter((p) => unproven.has(p)).map((p) => name(p.place))
    // All of them by name: the others would stay unclear for good.
    if (named.length > 0) said.push(`"safe" needs evidence, so these places are saved as unclear: ${named.join(', ')}. Say how you know, and send the whole list again.`)
    if (kept.length < all.length) said.push(`Left out, as affected takes at most ${MAX_AFFECTED} places: ${without(all, kept, (p) => p.place)}. Make one place of those that are one thing to the reader, and send the whole list again.`)
    fits.affected = kept.map((p) => ({
      ...p,
      place: fit(p.place, MAX_CHANGE_CHARS, `place of ${name(p.place)}`),
      what: fit(p.what, MAX_CHANGE_CHARS, `what of ${name(p.place)}`),
      ...(p.evidence !== undefined && { evidence: fit(p.evidence, MAX_CHANGE_CHARS, `evidence of ${name(p.place)}`) })
    }))
  }
  if (given.story) {
    const { headline, scenes } = given.story
    const kept = scenes.slice(0, MAX_SCENES)
    if (kept.length < scenes.length) said.push(`Left out, as a story takes at most ${MAX_SCENES} situations: ${without(scenes, kept, (s) => s.when)}. Keep those that say most, and send the whole story again.`)
    fits.story = {
      headline: fit(headline, MAX_HEADLINE_CHARS, 'headline'),
      scenes: kept.map((scene) => {
        const steps = stepsToKeep(scene)
        const { both, before, after } = MAX_SIDE_STEPS
        if (steps.length < scene.steps.length) said.push(`Left out of ${name(scene.when)}: ${without(scene.steps, steps, (s) => s.text)}. A situation takes at most ${both} steps of both, ${before} of before and ${after} of after, and the last of each stays. Tell it in fewer steps, and send the whole story again.`)
        return {
          when: fit(scene.when, MAX_STEP_CHARS, `when of ${name(scene.when)}`),
          steps: steps.map((s) => ({ ...s, text: fit(s.text, MAX_STEP_CHARS, `text of ${name(s.text)}`), ...(s.say !== undefined && { say: fit(s.say, MAX_SAY_CHARS, `say of ${name(s.text)}`) }) }))
        }
      })
    }
  }
  const ways = sentWays && readable(sentWays, 'ways', 'a name and a gist', said)
  if (ways) {
    const kept = waysToKeep(ways)
    const taken = ways.filter((w) => w.isTaken)
    const unexplained = kept.filter((w) => !w.isTaken && plainText(w.con ?? '') === '')
    if (unexplained.length > 0) said.push(`These ways do not say in con why not, which is what the user wants to know: ${listed(unexplained.map((w) => name(w.name)))}. Add it, and send the whole list again.`)
    if (taken.length > 1) said.push(`More than one way has isTaken, so none is saved as taken: ${listed(taken.map((w) => name(w.name)))}. Give it only to the way that the code now goes, and send the whole list again.`)
    if (taken.length === 0 && ways.length > 0) said.push('No way has isTaken. Give it to the way that the code now goes, and send the whole list again.')
    if (kept.length < ways.length) said.push(`Left out, as ways takes at most ${MAX_WAYS}: ${without(ways, kept, (w) => w.name)}. Keep the real choices, and send the whole list again.`)
    fits.ways = kept.map((w) => ({
      ...w,
      isTaken: w.isTaken && taken.length === 1,
      name: fit(w.name, MAX_NAME_CHARS, `name of ${name(w.name)}`),
      gist: fit(w.gist, MAX_GIST_CHARS, `gist of ${name(w.name)}`),
      ...(w.pro !== undefined && { pro: fit(w.pro, MAX_REASON_CHARS, `pro of ${name(w.name)}`) }),
      ...(w.con !== undefined && { con: fit(w.con, MAX_REASON_CHARS, `con of ${name(w.name)}`) }),
      ...(w.rightWhen !== undefined && { rightWhen: fit(w.rightWhen, MAX_REASON_CHARS, `rightWhen of ${name(w.name)}`) })
    }))
  }
  const ideas = sentIdeas && readable(sentIdeas, 'ideas', 'a name and what', said)
  if (ideas) {
    const kept = ideas.slice(0, MAX_IDEAS)
    if (kept.length < ideas.length) said.push(`Left out, as ideas takes at most ${MAX_IDEAS}: ${without(ideas, kept, (i) => i.name)}. Keep those that help the user most, and send the whole list again.`)
    fits.ideas = kept.map((i) => ({
      ...i,
      name: fit(i.name, MAX_NAME_CHARS, `name of ${name(i.name)}`),
      what: fit(i.what, MAX_REASON_CHARS, `what of ${name(i.name)}`),
      ...(i.deeper !== undefined && { deeper: fit(i.deeper, MAX_REASON_CHARS, `deeper of ${name(i.name)}`) })
    }))
  }
  if (cut.length > 0) said.push(`Cut short: ${listed(cut)}. Send them again, shorter.`)
  return { fits, said }
}
