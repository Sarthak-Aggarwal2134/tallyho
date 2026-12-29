import * as z from 'zod'
import { findingsInputSchema, MAX_FINDINGS } from './exploration'
import { plainText } from './sanitize'
import { MAX_STEPS, planInputSchema } from './testing/plan'

/** A file the summary points at: a path relative to the repository root (or absolute), with an optional line (I9). */
export interface SummaryLink {
  kind: 'file'
  path: string
  line?: number
}

export interface SummaryField {
  short: string
  detail?: string
  links?: SummaryLink[]
}

export interface TicketSummary {
  why: SummaryField
  what: SummaryField
  sideEffects: SummaryField
  architecture: SummaryField
  impact: SummaryField
  /** What changed in each file, briefly. Absent in summaries written before v1.1. */
  changes?: FileChange[]
  /** What the change affects, as Claude checked it. Absent: nobody looked. Empty: Claude looked and found nothing. */
  affected?: AffectedPlace[]
  /** What happens now that did not happen before, to be played. Absent: not written yet. */
  story?: ChangeStory
  /** When Claude last sent `affected`, and `story`. Absent in an older file: nobody knows, so a reader takes `updatedAt`. */
  affectedAt?: number
  storyAt?: number
  /** The ways to solve it, the one taken among them. Absent: not written yet. Empty: there was no other. */
  ways?: Way[]
  /** What helps to know. Absent: not written yet. Empty: nothing that needs explaining. */
  ideas?: Idea[]
  waysAt?: number
  ideasAt?: number
  /** What Claude said last of its tests, commits and pushes, when, and of which code. */
  claims?: Claims
  claimsAt?: number
  claimsOn?: ClaimedCode
  updatedAt: number
}

export const SAID_OF_TESTS = ['passed', 'failed', 'not run'] as const
const YES_NO = ['yes', 'no'] as const
/** Claude's own word. The app shows it only beside what it saw itself (saw.ts), and only while the code is that of `claimsOn`. */
export interface Claims {
  tests?: (typeof SAID_OF_TESTS)[number] | undefined
  committed?: (typeof YES_NO)[number] | undefined
  pushed?: (typeof YES_NO)[number] | undefined
}
/** What was there when Claude said it: the code, the commit, and how many commits were not on the server. */
export interface ClaimedCode {
  tree: string
  head?: string | undefined
  unpushed?: number | undefined
}

export interface FileChange {
  file: string
  what: string
  why?: string
  sideEffects?: string
}

export const EFFECTS = ['changes', 'safe', 'unclear'] as const
/** `safe` means looked at and the same; `unclear` that it could not be checked. */
export type Effect = (typeof EFFECTS)[number]

/** One place that relies on what changed. */
export interface AffectedPlace {
  /** What it is, in plain words. */
  place: string
  effect: Effect
  /** What is different there now, or why nothing is. */
  what: string
  /** The changed file it comes from; absent when it is the change as a whole. */
  from?: string
  /** Where it is, when it is in this repository. */
  file?: string
  line?: number
  /** How Claude knows. */
  evidence?: string
}

export const STEP_KINDS = ['start', 'service', 'data', 'person', 'check', 'wait', 'again', 'message', 'stop', 'lost', 'done', 'other'] as const
/** Picks the picture of a step. */
export type StepKind = (typeof STEP_KINDS)[number]

export interface StoryStep {
  /** `both`: it happened before the change and still does. */
  side: 'both' | 'before' | 'after'
  kind: StepKind
  /** A few words under the step's picture. */
  text: string
  /** One sentence, shown while the step plays. */
  say?: string
  outcome?: 'good' | 'bad'
  /** The changed file that makes this step happen. */
  file?: string
}

/** One situation, played before and after the change. */
export interface StoryScene {
  when: string
  steps: StoryStep[]
}

export interface ChangeStory {
  headline: string
  /** Empty: nothing works differently, as after a clean-up. */
  scenes: StoryScene[]
}

export const WEIGHED = ['working', 'afterwards'] as const
/** When Claude thought of a way: before it decided, or only when it wrote the summary. The latter played no part in the decision. */
export type Weighed = (typeof WEIGHED)[number]

/** One way to solve it. */
export interface Way {
  name: string
  /** One line: the way in short, or what ruled it out. */
  gist: string
  isTaken: boolean
  weighed: Weighed
  /** What spoke for it. */
  pro?: string
  /** Why not; of the way that was taken, what it costs. */
  con?: string
  /** When it would be the right one. */
  rightWhen?: string
}

export const IDEA_KINDS = ['repeat', 'wait', 'twice', 'gate', 'order', 'limit', 'store', 'split', 'join', 'trust', 'other'] as const
/** Picks the picture of an idea. */
export type IdeaKind = (typeof IDEA_KINDS)[number]

/** One idea behind the change that the reader meets again elsewhere. */
export interface Idea {
  name: string
  kind: IdeaKind
  /** Two sentences, about this change. */
  what: string
  /** One step deeper: its usual name, where its limits are. */
  deeper?: string
  file?: string
  line?: number
}

/** In the prompt, in the skill and in the tool's own text: a list that is left out stays as it was, so an undone change has to be sent. */
export const NO_CHANGE_WORDS = 'Never changed code: leave "affected", "story", "ways" and "ideas" out. Changed and undone: send "story" without scenes and the other three empty.'

export const MAX_SCENES = 3
/** Of one situation, for each side: before the change it is played with `both` and `before`, now with `both` and `after`. */
export const MAX_SIDE_STEPS = { both: 4, before: 4, after: 6 } as const
/** Characters of `when` and `text`, of `say`, and of the headline. */
export const MAX_STEP_CHARS = 60
export const MAX_SAY_CHARS = 160
export const MAX_HEADLINE_CHARS = 120
export const MAX_AFFECTED = 40
/** With the one that was taken. */
export const MAX_WAYS = 6
export const MAX_IDEAS = 4
/** Characters of a way's or an idea's `name`, of `gist`, and of each longer text of the two. */
export const MAX_NAME_CHARS = 60
export const MAX_GIST_CHARS = 120
export const MAX_REASON_CHARS = 400
export const MAX_CHANGES = 50
export const MAX_CHANGE_CHARS = 300

/**
 * What Claude sends is not cut here but by fitSummary() in src/main/testing/, which tells it so. `file` is a path like a file link's and
 * has no limit: cutting it would name a different file.
 */
const fileChange = z.object({ file: z.string(), what: z.string(), why: z.string().optional(), sideEffects: z.string().optional() })
const changesList = z.array(fileChange)

/** A text without which its entry says nothing. */
const filled = z.string().refine((s) => plainText(s) !== '', 'This must not be empty')
/** One that may be left out counts as left out when it is null or of another kind: the plan and the findings of the same call are not lost for it. */
const optional = <S extends z.ZodType>(schema: S) => schema.optional().catch(undefined)

const affectedPlace = z.object({
  place: filled.describe('What it is, in plain words, such as "Nightly export"; not the name of a function'),
  effect: z.enum(EFFECTS).describe('changes: something is different there now. safe: you looked, and it stays the same; needs evidence. unclear: you could not check it, or did not look at all of it.'),
  what: filled.describe('What is different there now, or why nothing is'),
  from: optional(z.string()).describe('The changed file it comes from, as in "changes"; left out when it is the change as a whole'),
  file: optional(z.string()).describe("Where it is, when it is in this repository: a path like a link's"),
  line: optional(z.number().int().positive()),
  evidence: optional(z.string()).describe('How you know: a test, a file and line, a search. Without it, safe is saved as unclear')
})
const affectedList = z.array(affectedPlace)

const storyStep = z.object({
  side: z.enum(['both', 'before', 'after']).describe('both: before the change and still now; these come first. before: only without the change. after: only with it.'),
  kind: z.enum(STEP_KINDS).catch('other').describe('The picture it gets'),
  text: filled.describe(`What happens, in 2 to 6 plain words, such as "It tries again"; at most ${MAX_STEP_CHARS} characters`),
  say: optional(z.string()).describe(`On every step: one plain sentence, shown while it plays; at most ${MAX_SAY_CHARS} characters`),
  outcome: optional(z.enum(['good', 'bad'])).describe('Only where it ends well or badly'),
  file: optional(z.string()).describe('The changed file that makes this step happen, as in "changes"')
})
const storyScene = z.object({
  when: filled.describe(`The situation, in 2 to 6 plain words, such as "Storage fails once"; at most ${MAX_STEP_CHARS} characters`),
  steps: z.array(storyStep).min(1, 'This must not be empty')
})
const changeStory = z.object({
  headline: filled.describe(`What is different now, in one plain sentence for somebody who does not know the code; at most ${MAX_HEADLINE_CHARS} characters`),
  scenes: z.array(storyScene)
})

const way = z.object({
  name: filled.describe(`The way in 2 to 6 plain words, such as "Wait, then try again"; at most ${MAX_NAME_CHARS} characters`),
  gist: filled.describe(`One line: the way in short, or what speaks against it here; at most ${MAX_GIST_CHARS} characters`),
  isTaken: z.boolean().catch(false).describe('Only the way that the code now goes'),
  weighed: z.enum(WEIGHED).catch('afterwards').describe('working: you considered it before you decided, and this conversation shows it. afterwards: you think of it only now. When in doubt, afterwards.'),
  pro: optional(z.string()).describe('What speaks for it'),
  con: optional(z.string()).describe('Why not: the reason that decides it here, not a general drawback. Of the way that was taken, what it costs'),
  rightWhen: optional(z.string()).describe('When it would be the right one')
})
/** One that cannot be read is null here, and fitSummary() says so: the rest of the call is not lost for it. */
const orNull = <S extends z.ZodType>(entry: S) => z.array(entry.nullable().catch(null))
const waysList = orNull(way)
const idea = z.object({
  name: filled.describe(`The idea in 2 to 6 plain words, such as "Safe to do twice"; at most ${MAX_NAME_CHARS} characters`),
  kind: z.enum(IDEA_KINDS).catch('other').describe('The picture it gets'),
  what: filled.describe('Two plain sentences: the idea, and what it does in this change'),
  deeper: optional(z.string()).describe('One step deeper: its usual name, how the code does it, where it ends'),
  file: optional(z.string()).describe("Where it can be seen: a path like a link's"),
  line: optional(z.number().int().positive())
})
const ideasList = orNull(idea)

/** In the place of a part that cannot be read, so that Claude can be told of it (main/testing/notes.ts). It is never saved. */
export const UNREAD = '?'
const saidPart = <const W extends readonly string[]>(words: W) => z.enum(words).optional().catch(UNREAD as never)
const claimsInput = z.object({
  tests: saidPart(SAID_OF_TESTS).describe('What the last run said of the code as it is now; not run: none ran on it'),
  committed: saidPart(YES_NO).describe('Every change is'),
  pushed: saidPart(YES_NO).describe('Every commit is')
})
const storedClaims = z.object({ tests: optional(z.enum(SAID_OF_TESTS)), committed: optional(z.enum(YES_NO)), pushed: optional(z.enum(YES_NO)) })

const fileLink = z.object({ kind: z.literal('file'), path: z.string(), line: z.number().optional() })

const summaryField = z.object({
  short: z.string(),
  detail: z.string().optional(),
  links: z.array(fileLink).optional()
})

export const SUMMARY_FIELDS = ['why', 'what', 'sideEffects', 'architecture', 'impact'] as const

/** The five fields without `updatedAt` (the app stamps that). File links only: Claude cannot know graph ids or event times. */
export const summaryInputSchema = z.object({
  why: summaryField,
  what: summaryField,
  sideEffects: summaryField,
  architecture: summaryField,
  impact: summaryField,
  changes: changesList.optional().describe(`Per file: what changed, and optionally why and side effects. Briefly. At most ${MAX_CHANGES} entries, each text up to ${MAX_CHANGE_CHARS} characters; "file" is a path like a link's.`),
  affected: affectedList
    .optional()
    .describe(`What the change affects, at most ${MAX_AFFECTED} places, unclear and changes before safe, each text at most ${MAX_CHANGE_CHARS} characters. Always the whole list; an empty one means that you looked and found nothing.`),
  story: changeStory
    .optional()
    .describe(
      `Played on the dashboard as before and after: at most ${MAX_SCENES} situations in which the change makes a difference, each with at most ${MAX_SIDE_STEPS.both} steps of both, ${MAX_SIDE_STEPS.before} of before and ${MAX_SIDE_STEPS.after} of after, in the order they happen. Only what the code really does. No scenes when nothing works differently; the headline then says that.`
    ),
  ways: optional(waysList)
    .describe(
      `The ways to solve it: the one taken, and others that are real choices here, at most ${MAX_WAYS} in all, each longer text at most ${MAX_REASON_CHARS} characters. Always the whole list. Never make one up to fill it: with no other real way, send an empty list.`
    ),
  ideas: optional(ideasList)
    .describe(
      `What helps the user to understand this change and the next one like it: at most ${MAX_IDEAS} ideas behind it that the user will meet again elsewhere, each told by this change, for somebody who does not know the code; each longer text at most ${MAX_REASON_CHARS} characters. Always the whole list; empty when nothing needs explaining.`
    )
})

/**
 * With what Claude is only asked for while the user lets it (`claudeNotes` of the settings). A field that is left out stays as it was,
 * so that a plan alone does not cost the whole summary again.
 */
export const summaryAndNotesInputSchema = summaryInputSchema.partial().extend({
  testPlan: planInputSchema
    .optional()
    .describe(
      `How this ticket gets tested, at most ${MAX_STEPS} steps, in the order they run. Always the whole plan: a step that you leave out is shown as taken out. Send it before the first test run and whenever it changes, best along with another field.`
    ),
  findings: findingsInputSchema
    .optional()
    .describe(`What you found out while exploring, at most ${MAX_FINDINGS} findings, also what you ruled out. Always the whole list. Best along with another field.`),
  claims: claimsInput
    .optional()
    .catch({ tests: UNREAD, committed: UNREAD, pushed: UNREAD } as never)
    .describe('How the work stands now. Leave out each part that you did not check.')
})
export type SummaryInput = z.output<typeof summaryAndNotesInputSchema>

/** Summaries written before I9 may hold `node` and `moment` links: those (and any other kind) are dropped, never fatal. */
const storedLinks = z
  .array(z.union([fileLink, z.looseObject({ kind: z.string().refine((k) => k !== 'file') })]))
  .transform((links) => links.filter((l): l is SummaryLink => l.kind === 'file'))

const storedField: z.ZodType<SummaryField> = z.object({
  short: z.string(),
  detail: z.string().optional(),
  links: storedLinks.optional()
})

/**
 * A stored list, read entry by entry: a newer version may have written one that this one cannot read. When none can be read, the list
 * cannot either, as an empty one says something of its own: that nothing is affected, or that nothing works differently.
 */
const entries = <S extends z.ZodType>(entry: S) =>
  z
    .array(entry.nullable().catch(null))
    .refine((list) => list.length === 0 || list.some((e) => e !== null))
    .transform((list) => list.filter((e) => e !== null))

const storedPlace = z.object({
  place: z.string(),
  effect: z.enum(EFFECTS).catch('unclear'),
  what: z.string(),
  from: optional(z.string()),
  file: optional(z.string()),
  line: optional(z.number()),
  evidence: optional(z.string())
})
const storedStep = z.object({
  side: z.enum(['both', 'before', 'after']),
  kind: z.enum(STEP_KINDS).catch('other'),
  text: z.string(),
  say: optional(z.string()),
  outcome: optional(z.enum(['good', 'bad'])),
  file: optional(z.string())
})
const storedStory = z.object({ headline: z.string(), scenes: entries(z.object({ when: z.string(), steps: entries(storedStep) })) })

const storedWay = z.object({
  name: z.string(),
  gist: z.string(),
  isTaken: z.boolean().catch(false),
  weighed: z.enum(WEIGHED).catch('afterwards'),
  pro: optional(z.string()),
  con: optional(z.string()),
  rightWhen: optional(z.string())
})
const storedIdea = z.object({
  name: z.string(),
  kind: z.enum(IDEA_KINDS).catch('other'),
  what: z.string(),
  deeper: optional(z.string()),
  file: optional(z.string()),
  line: optional(z.number())
})

/** What is read. What it leaves out stays in the file (updateSummary() of the store). */
export const ticketSummarySchema: z.ZodType<TicketSummary> = z.object({
  why: storedField,
  what: storedField,
  sideEffects: storedField,
  architecture: storedField,
  impact: storedField,
  changes: changesList.optional(),
  affected: optional(entries(storedPlace)),
  story: optional(storedStory),
  affectedAt: optional(z.number()),
  storyAt: optional(z.number()),
  ways: optional(entries(storedWay)),
  ideas: optional(entries(storedIdea)),
  waysAt: optional(z.number()),
  ideasAt: optional(z.number()),
  claims: optional(storedClaims),
  claimsAt: optional(z.number()),
  claimsOn: optional(z.object({ tree: z.string(), head: optional(z.string()), unpushed: optional(z.number()) })),
  updatedAt: z.number()
})
