// The model and the effort of a ticket's Claude Code: what can be asked for, and how that compares with what Claude Code reports.
// Nothing chosen means that nothing is said to Claude Code, which then decides itself.

/** The aliases that the menus offer; any other name is typed in. Each stands for the latest model of its kind (docs: model-config). */
export const MODELS = ['opus', 'sonnet', 'haiku', 'fable'] as const
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type Effort = (typeof EFFORTS)[number]

/** How the menus call it when nothing is chosen. */
export const OWN_CHOICE = "Claude Code's own choice"

/** The value of `--model` and `/model`: one word that starts with a letter or digit, so it can never be read as a flag. */
export const MODEL_PATTERN = /^[A-Za-z0-9][\w.:@/[\]-]{0,199}$/
export const isModelName = (s: string): boolean => MODEL_PATTERN.test(s)
/** What is wrong with the model of a form, where '' is Claude Code's own choice; undefined when it can be used. */
export const modelError = (model: string): string | undefined => (model.trim() === '' || isModelName(model.trim()) ? undefined : 'That does not look like a model name.')
export const isEffort = (s: string): s is Effort => (EFFORTS as readonly string[]).includes(s)

/** What the user asked for. */
export interface ModelChoice {
  model?: string
  effort?: Effort
}
/** What Claude Code said last of the session; null while it has said nothing. */
export interface ReportedModel {
  model: string | null
  effort: string | null
}
/** A click in one of the two menus of a ticket's header; null for Claude Code's own choice. */
export type ModelChange = { model: string | null } | { effort: Effort | null }

/** The ticket with that choice. Not its time: this is no news about it. */
export function withChoice<T extends ModelChoice>(ticket: T, change: ModelChange): T {
  const next = { ...ticket }
  delete next['model' in change ? 'model' : 'effort']
  const [chosen] = Object.values(change)
  return chosen === null ? next : { ...next, ...change }
}

export function mustBeModel(name: string): string {
  if (!isModelName(name)) throw new Error('That does not look like a model name')
  return name
}
export function mustBeEffort(level: string): Effort {
  if (!isEffort(level)) throw new Error('That is not an effort level')
  return level
}

/**
 * Claude Code's own command, which changes a session that runs. Nothing but a checked word ever stands behind it. There is none for
 * its own choice: `/model default` and `/effort auto` would throw away what the user has saved there for all sessions.
 */
export function commandFor(change: ModelChange): string | undefined {
  if ('model' in change) return change.model === null ? undefined : `/model ${mustBeModel(change.model)}`
  return change.effort === null ? undefined : `/effort ${mustBeEffort(change.effort)}`
}

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)
const LARGE = /\[1m\]$/i

/** "Opus 5.6" for `claude-opus-5-6`, "Opus" for the alias, and any other name as it is. */
export function modelLabel(name: string): string {
  if ((MODELS as readonly string[]).includes(name)) return capital(name)
  const [, kind, major, minor] = /(?:^|[./])claude-(opus|sonnet|haiku|fable)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/.exec(name) ?? []
  if (!kind) return name
  return `${capital(kind)} ${major}${minor === undefined ? '' : `.${minor}`}${LARGE.test(name) ? ' [1m]' : ''}`
}

/** Names that leave open which model works: `default` and `best` are Claude Code's to say, and `opusplan` is two models in turn. */
const OPEN = new Set(['default', 'best', 'opusplan'])
/** `opus` is answered with `claude-opus-5-6`, and a cloud provider's name has the model's in it. */
function isAnsweredBy(asked: string, reported: string): boolean {
  const name = asked.toLowerCase().replace(LARGE, '')
  return OPEN.has(name) || reported.toLowerCase().includes(name)
}

/** What of the choice Claude Code reports otherwise: a level that the model does not have, a model it fell back from, or a command not sent yet. */
export function otherThanAsked(asked: ModelChoice, reported: ReportedModel): ModelChoice {
  return {
    ...(asked.model !== undefined && reported.model !== null && !isAnsweredBy(asked.model, reported.model) && { model: asked.model }),
    ...(asked.effort !== undefined && reported.effort !== null && asked.effort !== reported.effort && { effort: asked.effort })
  }
}

const words = (model: string | null | undefined, effort: string | null | undefined): string =>
  [model && modelLabel(model), effort && `${effort} effort`].filter(Boolean).join(' and ')

/**
 * What stands below the two chips while they do not show what was asked for. A session that has only begun has reported nothing yet,
 * and is no reason to doubt; without a session the choice waits for the next one, and that is said.
 */
export function choiceNote(asked: ModelChoice, reported: ReportedModel, isRunning: boolean): string | undefined {
  const other = otherThanAsked(asked, reported)
  if (isRunning) {
    const { model, effort } = other
    if (!model && !effort) return undefined
    return `You asked for ${words(model, effort)}. Claude Code last reported ${words(model && reported.model, effort && reported.effort)}.`
  }
  const model = asked.model !== undefined && (reported.model === null || other.model !== undefined) ? asked.model : undefined
  const effort = asked.effort !== undefined && (reported.effort === null || other.effort !== undefined) ? asked.effort : undefined
  if (!model && !effort) return undefined
  const last = words(model && reported.model, effort && reported.effort)
  return `From the next Resume: ${words(model, effort)}.${last && ` Claude Code last reported ${last}.`}`
}
