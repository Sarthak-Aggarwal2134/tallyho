// The editable shape of Settings: text boxes hold strings, and `validate` says what is wrong in plain words.
import { isModelName, modelError } from '@shared/modelChoice'
import { DEFAULT_PORT_VARIABLE, portVariableOf, portVariableProblem } from '@shared/port'
import { PROMPT_ADDITION_MAX, PROMPT_TYPES } from '@shared/promptPack'
import {
  jqlError,
  WATCHER_TOOL_PATTERN,
  
  type NotificationSettings,
  type PromptAdditionsSetting,
  type RepoSettings,
  type Settings
} from '@shared/settings'
import { changesIn, same, type SettingsPatch } from '@shared/settingsPatch'
import type { TicketSource } from '@shared/ticket'
import type { ModelForm } from '../tickets/ModelFields'

export const INTERVAL_RANGE = { min: 15, max: 30 } as const
export const IDLE_RANGE = { min: 5, max: 240 } as const
export const DEFAULT_TEMPLATE = '{key}-{title}'

export interface RepoForm {
  path: string
  /** Comma-separated. */
  keys: string
  setupCommand: string
  cleanupCommand: string
  /** Of the port. Empty is the usual one. */
  portVariable: string
  branchTemplate: string
  /** The usual template is wanted, before the form that was found in the repo. */
  ownTemplate: boolean
}

/** The watcher's on/off switch is not here: it saves at once, through the watcher (Ruling P28). */
export interface SettingsForm {
  repos: RepoForm[]
  interval: string
  idle: string
  model: string
  jql: string
  tools: string[]
  /** For new tickets, as the Start window begins with them. */
  sessionModel: ModelForm['model']
  sessionEffort: ModelForm['effort']
  claudeBinary: string
  editorCommand: string
  /** Settings → Notifications. */
  notifications: NotificationSettings
  /** Settings → Prompts: the user's own lines per ticket type, the chosen pack ('' for none) and the readable style. */
  promptAdditions: PromptAdditionsSetting
  promptPackId: string
  /** The content hash of the chosen pack's text as it was shown ('' for none): main checks it before saving the choice. */
  promptPackHash: string
  readableStyle: boolean
  /** Settings → General. */
  claudeNotes: boolean
  codeTool: boolean
  keepAwake: boolean
  doneFolder: Settings['doneFolder']
}

/** How Settings names each ticket type. */
export const PROMPT_TYPE_LABEL: Record<TicketSource, string> = { manual: 'Manual', jira: 'Jira', slack: 'Slack' }

export interface FormErrors {
  interval?: string
  idle?: string
  model?: string
  jql?: string
  /** By row. */
  tools: Record<number, string>
  portVariable: Record<number, string>
  sessionModel?: string
  claudeBinary?: string
  editorCommand?: string
  /** By ticket type. */
  promptAdditions: Partial<Record<TicketSource, string>>
}

export const splitList = (s: string): string[] =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter((x) => x !== '')

export function toForm(s: Settings): SettingsForm {
  return {
    repos: s.repos.map((r) => ({ path: r.path, keys: r.jiraProjectKeys.join(', '), setupCommand: r.setupCommand ?? '', cleanupCommand: r.cleanupCommand ?? '', portVariable: portVariableOf(r), branchTemplate: r.branchTemplate, ownTemplate: r.ownTemplate === true })),
    interval: String(s.watcherIntervalMin),
    idle: String(s.idleThresholdMin),
    model: s.watcherModel ?? '',
    jql: s.jiraJql,
    tools: [...s.watcherTools],
    sessionModel: s.sessionModel ?? '',
    sessionEffort: s.sessionEffort ?? '',
    claudeBinary: s.claudeBinary ?? '',
    editorCommand: s.editorCommand ?? '',
    notifications: { ...s.notifications },
    promptAdditions: { ...s.promptAdditions },
    promptPackId: s.promptPackId ?? '',
    promptPackHash: s.promptPackHash ?? '',
    readableStyle: s.readableStyle,
    claudeNotes: s.claudeNotes,
    codeTool: s.codeTool,
    keepAwake: s.keepAwake,
    doneFolder: s.doneFolder
  }
}

/** `onto` with the fields that differ between `from` and `edited` as they are in `edited`. */
function withEdits<T extends object>(from: T, edited: T, onto: T): T {
  const next = { ...onto }
  for (const key of Object.keys(onto) as Array<keyof T>) if (!same(from[key], edited[key])) next[key] = edited[key]
  return next
}

/** As `withEdits`, for each repo by its path. Which repos there are is not edited here: one is added and removed at once, by a save of its own. */
function reposWithEdits(from: RepoForm[], edited: RepoForm[], onto: RepoForm[]): RepoForm[] {
  return onto.map((r) => {
    const [before, mine] = [from, edited].map((list) => list.find((x) => x.path === r.path))
    return before && mine ? withEdits(before, mine, r) : r
  })
}

/**
 * Unsaved edits on top of settings that changed meanwhile: what the person edited, going from `from` to `edited`, stays, and
 * everything else is as in `onto`.
 */
export function rebaseForm(from: SettingsForm, edited: SettingsForm, onto: SettingsForm): SettingsForm {
  // The hash says which text of the pack was read, so the two are one choice.
  const pack = edited.promptPackId !== from.promptPackId || edited.promptPackHash !== from.promptPackHash ? edited : onto
  return {
    ...withEdits(from, edited, onto),
    repos: reposWithEdits(from.repos, edited.repos, onto.repos),
    notifications: withEdits(from.notifications, edited.notifications, onto.notifications),
    promptAdditions: withEdits(from.promptAdditions, edited.promptAdditions, onto.promptAdditions),
    promptPackId: pack.promptPackId,
    promptPackHash: pack.promptPackHash
  }
}

const whole = (s: string): number | null => (/^\d+$/.test(s.trim()) ? Number(s) : null)

export function validate(f: SettingsForm): FormErrors {
  const e: FormErrors = { tools: {}, portVariable: {}, promptAdditions: {} }
  const interval = whole(f.interval)
  if (interval === null || interval < INTERVAL_RANGE.min || interval > INTERVAL_RANGE.max) {
    e.interval = `Check interval must be a whole number from ${INTERVAL_RANGE.min} to ${INTERVAL_RANGE.max} minutes.`
  }
  const idle = whole(f.idle)
  if (idle === null || idle < IDLE_RANGE.min || idle > IDLE_RANGE.max) {
    e.idle = `Idle time must be a whole number from ${IDLE_RANGE.min} to ${IDLE_RANGE.max} minutes.`
  }
  if (f.model.trim() !== '' && !isModelName(f.model.trim())) e.model = 'That does not look like a model name. Leave it empty to use your default model.'
  const jql = jqlError(f.jql)
  if (jql) e.jql = jql
  f.tools.forEach((t, i) => {
    const name = t.trim()
    if (name !== '' && !WATCHER_TOOL_PATTERN.test(name)) e.tools[i] = 'Use an MCP tool name like mcp__server__tool. Built-in tools are not allowed here.'
  })
  f.repos.forEach((r, i) => {
    const problem = r.portVariable.trim() === '' ? undefined : portVariableProblem(r.portVariable.trim())
    if (problem !== undefined) e.portVariable[i] = problem
  })
  const sessionModel = modelError(f.sessionModel)
  if (sessionModel) e.sessionModel = sessionModel
  const bin = f.claudeBinary.trim()
  if (bin !== '' && !bin.startsWith('/')) e.claudeBinary = 'Use the full path, starting with /.'
  const editor = f.editorCommand.trim()
  // A bare name, or a full path (which may contain spaces, but not something that looks like an argument).
  const argsLike = editor.startsWith('/') ? / -/.test(editor) : /\s/.test(editor)
  if (editor !== '' && argsLike) e.editorCommand = 'Give just the program name or its full path, without arguments.'
  for (const t of PROMPT_TYPES) if (f.promptAdditions[t].length > PROMPT_ADDITION_MAX) e.promptAdditions[t] = `Keep your lines for ${PROMPT_TYPE_LABEL[t]} tickets to ${PROMPT_ADDITION_MAX} characters.`
  return e
}

/**
 * What a save sends (final review I2): the form's fields that differ from `base`, the settings the form was laid on. A field the user
 * left alone is not sent, so a newer value saved elsewhere meanwhile stays. Call only when `validate` found nothing at those fields.
 */
export function formPatch(base: Settings, f: SettingsForm): SettingsPatch {
  const repos: RepoSettings[] = f.repos.map((r) => ({
    path: r.path,
    jiraProjectKeys: splitList(r.keys),
    ...(r.setupCommand.trim() !== '' && { setupCommand: r.setupCommand.trim() }),
    ...(r.cleanupCommand.trim() !== '' && { cleanupCommand: r.cleanupCommand.trim() }),
    // The usual one is not written down.
    ...(!['', DEFAULT_PORT_VARIABLE].includes(r.portVariable.trim()) && { portVariable: r.portVariable.trim() }),
    branchTemplate: r.branchTemplate.trim() || DEFAULT_TEMPLATE,
    ...(r.ownTemplate && { ownTemplate: true as const })
  }))
  return changesIn(base, {
    repos,
    watcherIntervalMin: Number(f.interval),
    idleThresholdMin: Number(f.idle),
    jiraJql: f.jql.trim(),
    watcherTools: [...new Set(f.tools.map((t) => t.trim()).filter((t) => t !== ''))],
    watcherModel: f.model.trim() || null,
    sessionModel: f.sessionModel.trim() || null,
    sessionEffort: f.sessionEffort || null,
    claudeBinary: f.claudeBinary.trim() || null,
    editorCommand: f.editorCommand.trim() || null,
    notifications: { ...f.notifications },
    promptAdditions: { ...f.promptAdditions },
    // A pack choice always carries the hash of the text shown; one saved before hashes existed is left as it is.
    ...(f.promptPackId === '' ? { promptPack: null } : f.promptPackHash !== '' && { promptPack: { id: f.promptPackId, hash: f.promptPackHash } }),
    readableStyle: f.readableStyle,
    claudeNotes: f.claudeNotes,
    codeTool: f.codeTool,
    keepAwake: f.keepAwake,
    doneFolder: f.doneFolder
  })
}
