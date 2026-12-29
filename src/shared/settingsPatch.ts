// Settings change by patches (final review I2): each writer sends only the fields it owns, and main merges them one at a
// time onto what is saved, so two writers never undo each other. `applySettingsPatch` is that merge, shared by main, the
// window's own copy and the preview. The watcher switch is not here: it has its own door (watcher:setEnabled, Ruling P28).
import { MAX_PLUGINS_OFF, PLUGIN_ID_PATTERN } from './sessionLoads'
import * as z from 'zod'
import { groupNamesSchema } from './settings'
import { DONE_FOLDER } from './doneFolder'
import { EFFORTS, MODEL_PATTERN, type Effort } from './modelChoice'
import { PROMPT_ADDITION_MAX, PROMPT_PACK_HASH_PATTERN, PROMPT_PACK_ID_PATTERN } from './promptPack'
import {
  calendarIdSchema,
  fontNameSchema,
  jqlError,
  isKnownOfRepo,
  leftOutChatSchema,
  MAX_CALENDARS_OFF,
  MAX_LEFT_OUT_CHATS,
  repoSettingsSchema,
  SLACK_SCOPES,
  terminalFontSizeSchema,
  WATCHER_TOOL_PATTERN,
  type Appearance,
  type LeftOutChat,
  type NotificationSettings,
  type OnboardingSettings,
  type PromptAdditionsSetting,
  type RepoSettings,
  type Settings
} from './settings'
import { THEME_ID_PATTERN } from './theme'

/** A prompt pack choice: its id, and the content hash of the text the user was shown (main checks it against the file). */
export interface PromptPackChoice {
  id: string
  hash: string
}

/** Every field is optional; the four groups are merged one level deep, so a layout and a theme are separate fields. */
export interface SettingsPatch {
  repos?: RepoSettings[]
  teamHandles?: string[]
  groupNames?: Record<string, string>
  watcherIntervalMin?: number
  idleThresholdMin?: number
  jiraJql?: string
  watcherTools?: string[]
  leftOutChats?: LeftOutChat[]
  meetingsRemind?: boolean
  meetingCalendarsOff?: string[]
  /** It can be changed, and never taken back to "not asked yet". */
  slackScope?: Settings['slackScope']
  /** null clears it (the user's default model). */
  watcherModel?: string | null
  watcherModelKept?: boolean
  /** null clears each (Claude Code's own choice). */
  sessionModel?: string | null
  sessionEffort?: Effort | null
  /** null clears it (look for Claude Code in the usual places). */
  claudeBinary?: string | null
  /** null clears it (the system's default app). */
  editorCommand?: string | null
  appearance?: Partial<Appearance>
  teamsEnabled?: boolean
  teamsIntervalMin?: number
  terminalKeepDark?: boolean
  notifications?: Partial<NotificationSettings>
  promptAdditions?: Partial<PromptAdditionsSetting>
  /** null: no pack. */
  promptPack?: PromptPackChoice | null
  readableStyle?: boolean
  attribution?: Settings['attribution']
  sessionConnectorsOff?: boolean
  sessionPluginsOff?: string[]
  onboarding?: Partial<OnboardingSettings>
  claudeNotes?: boolean
  codeTool?: boolean
  keepAwake?: boolean
  findMatches?: boolean
  doneFolder?: Settings['doneFolder']
}

const PLAIN = ['repos', 'teamHandles', 'groupNames', 'watcherIntervalMin', 'idleThresholdMin', 'jiraJql', 'watcherTools', 'leftOutChats', 'meetingsRemind', 'meetingCalendarsOff', 'slackScope', 'watcherModelKept', 'teamsEnabled', 'teamsIntervalMin', 'terminalKeepDark', 'readableStyle', 'attribution', 'sessionConnectorsOff', 'sessionPluginsOff', 'claudeNotes', 'codeTool', 'keepAwake', 'findMatches', 'doneFolder'] as const
const CLEARABLE = ['watcherModel', 'sessionModel', 'sessionEffort', 'claudeBinary', 'editorCommand'] as const
const GROUPS = ['appearance', 'notifications', 'promptAdditions', 'onboarding'] as const
type Group = (typeof GROUPS)[number]

const LAYOUTS = ['dashboard-first', 'side-by-side', 'flip'] as const
const addition = z.string().max(PROMPT_ADDITION_MAX).optional()

/**
 * The IPC boundary's check: strict at every level, with no defaults and no fallbacks, so a bad value is refused rather
 * than quietly replaced, and an unknown field (`watcherEnabled` and `meetingsFrom` among them) is refused outright.
 */
export const settingsPatchSchema: z.ZodType<SettingsPatch> = z.strictObject({
  repos: z.array(repoSettingsSchema).optional(),
  teamHandles: z.array(z.string()).optional(),
  groupNames: groupNamesSchema.optional(),
  watcherIntervalMin: z.number().optional(),
  idleThresholdMin: z.number().optional(),
  jiraJql: z
    .string()
    .refine((s) => jqlError(s) === undefined, 'Jira search (JQL) must be one non-empty line of at most 1000 characters')
    .optional(),
  watcherTools: z.array(z.string().regex(WATCHER_TOOL_PATTERN, 'Watcher tools must look like mcp__server__tool')).optional(),
  leftOutChats: z.array(z.strictObject(leftOutChatSchema.shape)).max(MAX_LEFT_OUT_CHATS).optional(),
  meetingsRemind: z.boolean().optional(),
  meetingCalendarsOff: z.array(calendarIdSchema).max(MAX_CALENDARS_OFF).optional(),
  slackScope: z.enum(SLACK_SCOPES).optional(),
  teamsEnabled: z.boolean().optional(),
  teamsIntervalMin: z.number().optional(),
  watcherModel: z.string().regex(MODEL_PATTERN, 'That does not look like a model name').nullable().optional(),
  watcherModelKept: z.boolean().optional(),
  sessionModel: z.string().regex(MODEL_PATTERN, 'That does not look like a model name').nullable().optional(),
  sessionEffort: z.enum(EFFORTS).nullable().optional(),
  claudeBinary: z.string().nullable().optional(),
  editorCommand: z.string().nullable().optional(),
  appearance: z
    .strictObject({
      layout: z.enum(LAYOUTS).optional(),
      agentsView: z.enum(['flow', 'tree', 'timeline']).optional(),
      graphPage: z.enum(['board', 'story', 'functions']).optional(),
      graphView: z.enum(['folders', 'left-right', 'rings']).optional(),
      whyView: z.enum(['cards', 'by-change']).optional(),
      diffView: z.enum(['two', 'one']).optional(),
      themeMode: z.enum(['system', 'light', 'dark']).optional(),
      themeLight: z.string().regex(THEME_ID_PATTERN).optional(),
      themeDark: z.string().regex(THEME_ID_PATTERN).optional(),
      codeFont: fontNameSchema.optional(),
      textFont: fontNameSchema.optional(),
      terminalFontSize: terminalFontSizeSchema.optional()
    })
    .optional(),
  terminalKeepDark: z.boolean().optional(),
  notifications: z
    .strictObject({ needsYou: z.boolean().optional(), finished: z.boolean().optional(), sound: z.boolean().optional(), dockBadge: z.boolean().optional() })
    .optional(),
  promptAdditions: z.strictObject({ manual: addition, jira: addition, slack: addition }).optional(),
  promptPack: z.strictObject({ id: z.string().regex(PROMPT_PACK_ID_PATTERN), hash: z.string().regex(PROMPT_PACK_HASH_PATTERN) }).nullable().optional(),
  readableStyle: z.boolean().optional(),
  attribution: z.enum(['follow', 'off']).optional(),
  sessionConnectorsOff: z.boolean().optional(),
  sessionPluginsOff: z.array(z.string().regex(PLUGIN_ID_PATTERN)).max(MAX_PLUGINS_OFF).optional(),
  onboarding: z.strictObject({ tourSeen: z.number().int().min(0).optional() }).optional(),
  claudeNotes: z.boolean().optional(),
  codeTool: z.boolean().optional(),
  keepAwake: z.boolean().optional(),
  findMatches: z.boolean().optional(),
  doneFolder: z.enum(DONE_FOLDER).optional()
})

/** The entries of `o` whose value is not undefined. */
function defined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>
}

/** A patch names each repo whole, though only what this version knows of it. What a newer version has added to a repo stays. */
export const withUnknown = (saved: readonly RepoSettings[], repos: readonly RepoSettings[]): RepoSettings[] =>
  repos.map((r) => ({ ...Object.fromEntries(Object.entries(saved.find((x) => x.path === r.path) ?? {}).filter(([k]) => !isKnownOfRepo(k))), ...r }))

/** `s` with the patch merged in. Pure: main saves the result; the window shows it until main answers. */
export function applySettingsPatch(s: Settings, p: SettingsPatch): Settings {
  const next: Settings = { ...s }
  const out = next as unknown as Record<string, unknown>
  for (const key of PLAIN) if (p[key] !== undefined) out[key] = p[key]
  if (p.repos) next.repos = withUnknown(s.repos, p.repos)
  for (const key of CLEARABLE) {
    const v = p[key]
    if (v === null) delete next[key]
    else if (v !== undefined) out[key] = v
  }
  for (const key of GROUPS) {
    const v = p[key]
    if (v) out[key] = { ...s[key], ...defined(v) }
  }
  if (p.promptPack === null) {
    delete next.promptPackId
    delete next.promptPackHash
  } else if (p.promptPack) {
    next.promptPackId = p.promptPack.id
    next.promptPackHash = p.promptPack.hash
  }
  return next
}

/** One field a patch sets: a top-level field, or one field inside a group. */
type Leaf = { key: keyof SettingsPatch; sub?: string }

function leavesOf(p: SettingsPatch): Leaf[] {
  const leaves: Leaf[] = []
  for (const [key, v] of Object.entries(p) as Array<[keyof SettingsPatch, unknown]>) {
    if (v === undefined) continue
    if ((GROUPS as readonly string[]).includes(key) && v !== null && typeof v === 'object') {
      for (const [sub, sv] of Object.entries(v)) if (sv !== undefined) leaves.push({ key, sub })
    } else {
      leaves.push({ key })
    }
  }
  return leaves
}

function valueAt(s: Settings, { key, sub }: Leaf): unknown {
  if (key === 'promptPack') return [s.promptPackId, s.promptPackHash]
  const v = (s as unknown as Record<string, unknown>)[key]
  return sub === undefined ? v : (v as Record<string, unknown> | undefined)?.[sub]
}

/** The patch that sets exactly these fields to their values in `s`. */
function patchAt(s: Settings, leaves: readonly Leaf[]): SettingsPatch {
  const p: Record<string, unknown> = {}
  for (const { key, sub } of leaves) {
    if (key === 'promptPack') p[key] = s.promptPackId !== undefined && s.promptPackHash !== undefined ? { id: s.promptPackId, hash: s.promptPackHash } : null
    else if ((CLEARABLE as readonly string[]).includes(key)) p[key] = valueAt(s, { key }) ?? null
    else if (sub !== undefined) p[key] = { ...(p[key] as object | undefined), [sub]: (s[key as Group] as unknown as Record<string, unknown>)[sub] }
    else p[key] = valueAt(s, { key })
  }
  return p as SettingsPatch
}

/** Structural equality for JSON-like values (settings hold nothing else). */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined)
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined)
  return ka.length === kb.length && ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}

/** The part of `p` that would change `s`; empty when it changes nothing. */
export function changesIn(s: Settings, p: SettingsPatch): SettingsPatch {
  const after = applySettingsPatch(s, p)
  return patchAt(
    after,
    leavesOf(p).filter((l) => !same(valueAt(after, l), valueAt(s, l)))
  )
}

export const isEmptyPatch = (p: SettingsPatch): boolean => leavesOf(p).length === 0

/**
 * After a failed save of `p`: `current` with the fields `p` set put back as they were in `before`, but only where
 * `current` still holds what `p` set. A field a later change has replaced, and every field `p` never named, stay.
 */
export function revertSettingsPatch(current: Settings, before: Settings, p: SettingsPatch): Settings {
  const after = applySettingsPatch(before, p)
  const ours = leavesOf(p).filter((l) => same(valueAt(current, l), valueAt(after, l)))
  return applySettingsPatch(current, patchAt(before, ours))
}
