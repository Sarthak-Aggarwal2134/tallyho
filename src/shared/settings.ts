import * as z from 'zod'
import { CODE_FONTS, FONT_NAME_PATTERN, SYSTEM_FONT, TERMINAL_FONT_SIZE } from './fonts'
import { MEETINGS_FROM, type MeetingsFrom } from './meetings'
import { DONE_FOLDER, type DoneFolderChoice } from './doneFolder'
import { SMALL } from './checkModel'
import { EFFORTS, MODEL_PATTERN, type Effort } from './modelChoice'
import { portVariableProblem } from './port'
import { isPluginId, MAX_PLUGINS_OFF } from './sessionLoads'
import { PROMPT_ADDITION_MAX, PROMPT_PACK_HASH_PATTERN, PROMPT_PACK_ID_PATTERN } from './promptPack'
import { THEME_ID_PATTERN } from './theme'

export interface RepoSettings {
  path: string
  jiraProjectKeys: string[]
  setupCommand?: string
  /** Runs in a ticket's worktree before the app removes that, when the user asks for it. */
  cleanupCommand?: string
  /** The name under which a session and both commands get the ticket's port. Absent: `TD_PORT` (port.ts). */
  portVariable?: string | undefined
  branchTemplate: string
  /** The user wants `branchTemplate`, also where it is the usual one: it goes before the form that was found in the repo. */
  ownTemplate?: true | undefined
}

/** Layout, view presets, theme slots (§5.1) and fonts. */
export interface Appearance {
  layout: 'dashboard-first' | 'side-by-side' | 'flip'
  agentsView: 'flow' | 'tree' | 'timeline'
  /**
   * What the Graph tab shows: the service board, the story of the change, or every function around it, whose layout is `graphView`. It took the
   * place of `graphShows`, which stays in the file for older versions: everybody begins at the board.
   */
  graphPage: 'board' | 'story' | 'functions'
  graphView: 'folders' | 'left-right' | 'rings'
  whyView: 'cards' | 'by-change'
  /** The lines of a change: as they were beside as they are, or all in one column. */
  diffView: 'two' | 'one'
  /** `system` follows the OS light/dark setting live. */
  themeMode: 'system' | 'light' | 'dark'
  /** Theme id used in light mode. */
  themeLight: string
  /** Theme id used in dark mode. */
  themeDark: string
  /** The name of the font for the terminal, keys, times, labels and code: one that ships with the app, or one of this Mac. */
  codeFont: string
  /** The same for all other text; `System` is the font of the system. */
  textFont: string
  /** In px, for the terminal alone. */
  terminalFontSize: number
}

export const defaultAppearance: Appearance = {
  layout: 'dashboard-first',
  agentsView: 'flow',
  graphPage: 'board',
  graphView: 'folders',
  whyView: 'cards',
  diffView: 'two',
  themeMode: 'system',
  themeLight: 'light',
  themeDark: 'dark',
  codeFont: CODE_FONTS[0],
  textFont: SYSTEM_FONT,
  terminalFontSize: TERMINAL_FONT_SIZE.initial
}

/** Spec §5.8: OS alerts when a ticket needs you or Claude finishes, and the Dock badge. The watcher's own alerts have their own switch. */
export interface NotificationSettings {
  needsYou: boolean
  finished: boolean
  sound: boolean
  dockBadge: boolean
}

export const defaultNotifications: NotificationSettings = { needsYou: true, finished: true, sound: false, dockBadge: true }

/** The user's own lines per ticket type, after the app's (spec §5.9 item 6); at most 2000 characters each. */
export interface PromptAdditionsSetting {
  manual: string
  jira: string
  slack: string
}

export const defaultPromptAdditions: PromptAdditionsSetting = { manual: '', jira: '', slack: '' }

/** The onboarding tour (spec §5.12). */
export interface OnboardingSettings {
  /** The tour version last finished or skipped; 0 for never. It shows by itself while this is below the app's version. */
  tourSeen: number
}

export const defaultOnboarding: OnboardingSettings = { tourSeen: 0 }

/**
 * What the background checks may read of the user's Slack: all that the user can see, with private channels and direct messages;
 * only public channels; or nothing.
 */
export const SLACK_SCOPES = ['all', 'public', 'off'] as const
export type SlackScope = (typeof SLACK_SCOPES)[number]

/** A conversation of direct messages in Slack whose messages the user does not want here, as those of an app that Slack does not call one. */
export interface LeftOutChat {
  /** Slack's own id: it alone says which one it is. */
  channelId: string
  /** What it was called then. */
  name: string
}
export const MAX_LEFT_OUT_CHATS = 200
export const leftOutChatSchema = z.object({ channelId: z.string().regex(/^D[A-Z0-9]{2,20}$/), name: z.string().max(200) })

export const MAX_CALENDARS_OFF = 200
export const calendarIdSchema = z.string().min(1).max(500)

export interface Settings {
  repos: RepoSettings[]
  /** The ids of the Slack groups that the user is in. An entry that is a name is kept, but not looked for (isGroupId). */
  teamHandles: string[]
  /** What the user calls them, by id: Slack's connector does not say it. */
  groupNames: Record<string, string>
  watcherIntervalMin: number
  idleThresholdMin: number
  jiraJql: string
  /** Slack and Jira read tools the watcher session may use without asking (names come from the user's connectors). */
  watcherTools: string[]
  /** The user's answer to that question. Absent until there is one: then no check runs, for nobody may speak for the user. */
  slackScope?: SlackScope
  /** What a check brings from these makes no ticket and is not told. */
  leftOutChats: LeftOutChat[]
  /**
   * Where the meetings above the tickets are read from, by the user's own word. Absent until there is one: then no calendar is read. Only
   * a press on one of the ways sets it (main/meetings/desk.ts), so no patch has it.
   */
  meetingsFrom?: MeetingsFrom
  /** A notification of the Mac a minute before a meeting. Google sends one by itself. */
  meetingsRemind: boolean
  /** The ids of the Mac's calendars whose events are no meetings to the user. */
  meetingCalendarsOff: string[]
  /** The user's own yes to checks that read their Microsoft Teams. An answer about Slack never counts for it. */
  teamsEnabled: boolean
  teamsIntervalMin: number
  /** False after the user pauses the watcher: then nothing is checked, Teams neither. */
  watcherEnabled: boolean
  /** `--model` for watcher checks; unset uses the user's own default model. */
  watcherModel?: string
  /** The user was told that a smaller model is enough for the checks, and keeps his own. */
  watcherModelKept: boolean
  /** The model and effort that the Start window begins with for a ticket that was never started. Unset: Claude Code's own choice. */
  sessionModel?: string
  sessionEffort?: Effort
  /** The sessions of tickets start without the connectors of claude.ai. */
  sessionConnectorsOff: boolean
  /** Plugins of the user's Claude Code that the sessions of tickets start without, by `name@marketplace` (sessionLoads.ts). */
  sessionPluginsOff: string[]
  claudeBinary?: string
  /** A bare binary name or path with no arguments (e.g. `code`); the app appends `-g path:line`. */
  editorCommand?: string
  appearance: Appearance
  /** Under a light theme, give the terminal the paired dark theme's palette (§6b item 1). */
  terminalKeepDark: boolean
  notifications: NotificationSettings
  promptAdditions: PromptAdditionsSetting
  /** The enabled prompt pack's id; unset for none. */
  promptPackId?: string
  /**
   * The content hash of the pack text the user was shown when they chose it. Main sets it (never the window): a pack
   * whose text no longer has this hash is left out of sessions until it is read and chosen again.
   */
  promptPackHash?: string
  /** Ticket sessions use the app's readable output style (where Claude Code can set it per session). */
  readableStyle: boolean
  /**
   * Claude Code's commit and PR attribution in ticket sessions (Settings → About): `follow` leaves it to the user's own
   * Claude Code settings; `off` turns it off for each ticket session, where Claude Code can take that per session.
   */
  attribution: 'follow' | 'off'
  onboarding: OnboardingSettings
  /** Claude is asked for a test plan and for what it found out (Testing, Exploration). Off, both tabs show only what the app saw. */
  claudeNotes: boolean
  /** Claude in the app's sessions can ask the code index (src/main/codeTool/). Off: no session that starts from then on has the tool, and the index is not started for one. */
  codeTool: boolean
  /** The Mac does not go to sleep on its own while a ticket works. Off by default: it uses more battery. */
  keepAwake: boolean
  /** The app looks for tickets about the same work: by fixed rules, and with a small model that gets the beginning of each open ticket (main/matches/). */
  findMatches: boolean
  /** What happens to a ticket's worktree when the user marks it done. A word that is not known leaves it. */
  doneFolder: DoneFolderChoice
}

export const DEFAULT_WATCHER_TOOLS = [
  'mcp__claude_ai_Slack__slack_search_public_and_private',
  'mcp__claude_ai_Slack__slack_read_thread',
  'mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql'
]

/**
 * Slack's id of a user group, such as `S0123ABCD`. Slack's messages hold only this and not the group's name, so of the team
 * handles only an id can be looked for. A word in capitals, such as SUPPORT, is none: an id has a digit, and at least 9 characters.
 */
export const GROUP_ID_PATTERN = /^S(?=[A-Z0-9]*\d)[A-Z0-9]{8,19}$/
/** The names that the user has given his groups. */
export const groupNamesSchema = z.record(z.string().regex(GROUP_ID_PATTERN), z.string().trim().min(1).max(80))
export const isGroupId = (handle: string): boolean => GROUP_ID_PATTERN.test(handle)

/** An MCP tool name only: `mcp__<server>__<tool>`. Never a built-in tool, and never something an argv could read as a flag. */
export const WATCHER_TOOL_PATTERN = /^mcp__[A-Za-z0-9_.-]+__[A-Za-z0-9_.-]+$/

export const JQL_MAX = 1000
/** Plain words for what is wrong with a JQL query; undefined when it is fine. */
export function jqlError(s: string): string | undefined {
  if (s.trim() === '') return 'Enter a JQL query.'
  if (s.length > JQL_MAX) return `The JQL query can be at most ${JQL_MAX} characters.`
  if (/[\r\n]/.test(s)) return 'The JQL query must be on one line.'
  return undefined
}

export const clampInterval = (n: number): number => Math.min(30, Math.max(15, Math.round(n)))
/** Each check of Teams is paid for beside those of Slack and Jira. */
export const clampTeamsInterval = (n: number): number => Math.min(240, Math.max(30, Math.round(n)))
export const clampIdleThreshold = (n: number): number => Math.min(240, Math.max(5, Math.round(n)))

export const defaultSettings: Settings = {
  repos: [],
  teamHandles: [],
  groupNames: {},
  watcherIntervalMin: 20,
  idleThresholdMin: 30,
  jiraJql: 'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC',
  watcherTools: DEFAULT_WATCHER_TOOLS,
  leftOutChats: [],
  meetingsRemind: false,
  meetingCalendarsOff: [],
  teamsEnabled: false,
  teamsIntervalMin: 60,
  watcherModelKept: false,
  sessionConnectorsOff: false,
  sessionPluginsOff: [],
  watcherEnabled: true,
  appearance: defaultAppearance,
  terminalKeepDark: false,
  notifications: defaultNotifications,
  promptAdditions: defaultPromptAdditions,
  readableStyle: true,
  attribution: 'follow',
  onboarding: defaultOnboarding,
  claudeNotes: true,
  codeTool: true,
  keepAwake: false,
  findMatches: true,
  doneFolder: 'remove'
}

/**
 * Those of a new installation: the small model is enough for a check (checkModel.ts). An empty one in a file that is there means the user's Claude Code
 * default. Until 29 December 2026 the first one was `sonnet`, and a file does not say whether that was picked: so it stays, and the panel asks.
 */
export const firstSettings: Settings = { ...defaultSettings, watcherModel: SMALL }

const repoFields = {
  path: z.string(),
  jiraProjectKeys: z.array(z.string()),
  setupCommand: z.string().optional(),
  cleanupCommand: z.string().optional(),
  portVariable: z.string().refine((name) => portVariableProblem(name) === undefined, 'That name cannot be used for the port').optional(),
  branchTemplate: z.string().default('{key}-{title}'),
  ownTemplate: z.literal(true).optional().catch(undefined)
}
/** A repo as the window sends it: only what this version knows. */
export const repoSettingsSchema: z.ZodType<RepoSettings> = z.object(repoFields)
export const isKnownOfRepo = (field: string): boolean => Object.hasOwn(repoFields, field)

export const fontNameSchema = z.string().regex(FONT_NAME_PATTERN)
export const terminalFontSizeSchema = z.number().int().min(TERMINAL_FONT_SIZE.min).max(TERMINAL_FONT_SIZE.max)

// Each field falls back on its own: one bad value must not fail the whole file, which would set settings.json aside.
const appearanceSchema: z.ZodType<Appearance> = z
  .looseObject({
    layout: z.enum(['dashboard-first', 'side-by-side', 'flip']).catch(defaultAppearance.layout),
    agentsView: z.enum(['flow', 'tree', 'timeline']).catch(defaultAppearance.agentsView),
    graphPage: z.enum(['board', 'story', 'functions']).catch(defaultAppearance.graphPage),
    graphView: z.enum(['folders', 'left-right', 'rings']).catch(defaultAppearance.graphView),
    whyView: z.enum(['cards', 'by-change']).catch(defaultAppearance.whyView),
    diffView: z.enum(['two', 'one']).catch(defaultAppearance.diffView),
    themeMode: z.enum(['system', 'light', 'dark']).catch(defaultAppearance.themeMode),
    themeLight: z.string().regex(THEME_ID_PATTERN).catch(defaultAppearance.themeLight),
    themeDark: z.string().regex(THEME_ID_PATTERN).catch(defaultAppearance.themeDark),
    codeFont: fontNameSchema.catch(defaultAppearance.codeFont),
    textFont: fontNameSchema.catch(defaultAppearance.textFont),
    terminalFontSize: terminalFontSizeSchema.catch(defaultAppearance.terminalFontSize)
  })
  .catch(() => ({ ...defaultAppearance }))

const notificationsSchema: z.ZodType<NotificationSettings> = z
  .looseObject({
    needsYou: z.boolean().catch(defaultNotifications.needsYou),
    finished: z.boolean().catch(defaultNotifications.finished),
    sound: z.boolean().catch(defaultNotifications.sound),
    dockBadge: z.boolean().catch(defaultNotifications.dockBadge)
  })
  .catch(() => ({ ...defaultNotifications }))

// A hand-edited value that is too long is cut, not dropped: it is the user's own text.
const additionText = z
  .string()
  .transform((s) => s.slice(0, PROMPT_ADDITION_MAX))
  .catch('')
const promptAdditionsSchema: z.ZodType<PromptAdditionsSetting> = z
  .looseObject({ manual: additionText, jira: additionText, slack: additionText })
  .catch(() => ({ ...defaultPromptAdditions }))

const onboardingSchema: z.ZodType<OnboardingSettings> = z
  .looseObject({ tourSeen: z.number().int().min(0).catch(defaultOnboarding.tourSeen) })
  .catch(() => ({ ...defaultOnboarding }))

const settingsFields = {
  // A bad name for the port is left out alone: then it is the usual one.
  repos: z.array(z.looseObject({ ...repoFields, portVariable: repoFields.portVariable.catch(undefined) })).default(() => []),
  teamHandles: z.array(z.string()).default(() => []),
  // Without it a row says "a Slack group", which is true as well.
  groupNames: groupNamesSchema.catch(() => ({})),
  watcherIntervalMin: z.number().default(defaultSettings.watcherIntervalMin).transform(clampInterval),
  idleThresholdMin: z.number().default(defaultSettings.idleThresholdMin).transform(clampIdleThreshold),
  jiraJql: z
    .string()
    .refine((s) => jqlError(s) === undefined, 'Jira search (JQL) must be one non-empty line of at most 1000 characters')
    .default(defaultSettings.jiraJql),
  watcherTools: z.array(z.string().regex(WATCHER_TOOL_PATTERN, 'Watcher tools must look like mcp__server__tool')).default(() => [...DEFAULT_WATCHER_TOOLS]),
  // Anything but an answer is none, so the app asks again: a damaged value must never stand for a yes.
  slackScope: z.enum(SLACK_SCOPES).optional().catch(undefined),
  // One that cannot be read goes alone: then its messages are told again, which nobody misses.
  leftOutChats: z
    .array(leftOutChatSchema.nullable().catch(null))
    .transform((list) => list.filter((c) => c !== null).slice(0, MAX_LEFT_OUT_CHATS))
    .catch(() => []),
  // As with the answer about Slack: anything else is no answer, and never a yes.
  meetingsFrom: z.enum(MEETINGS_FROM).optional().catch(undefined),
  meetingsRemind: z.boolean().catch(false),
  meetingCalendarsOff: z
    .array(calendarIdSchema.nullable().catch(null))
    .transform((list) => list.filter((id) => id !== null).slice(0, MAX_CALENDARS_OFF))
    .catch(() => []),
  // The same here: only a plain yes is one.
  teamsEnabled: z.boolean().catch(false),
  teamsIntervalMin: z.number().catch(defaultSettings.teamsIntervalMin).transform(clampTeamsInterval),
  watcherEnabled: z.boolean().default(true),
  // An argv value: a leading dash could be read as a flag. A bad value falls back to the default model, not a reset file.
  watcherModel: z.string().regex(MODEL_PATTERN).optional().catch(undefined),
  watcherModelKept: z.boolean().catch(false),
  sessionModel: z.string().regex(MODEL_PATTERN).optional().catch(undefined),
  sessionEffort: z.enum(EFFORTS).optional().catch(undefined),
  // Damaged, the session loads all, as it did before there was a choice.
  sessionConnectorsOff: z.boolean().catch(false),
  sessionPluginsOff: z.array(z.unknown()).transform((all) => all.filter(isPluginId).slice(0, MAX_PLUGINS_OFF)).catch([]),
  claudeBinary: z.string().optional(),
  editorCommand: z.string().optional(),
  appearance: appearanceSchema,
  terminalKeepDark: z.boolean().catch(false),
  notifications: notificationsSchema.default(() => ({ ...defaultNotifications })),
  promptAdditions: promptAdditionsSchema,
  promptPackId: z.string().regex(PROMPT_PACK_ID_PATTERN).optional().catch(undefined),
  promptPackHash: z.string().regex(PROMPT_PACK_HASH_PATTERN).optional().catch(undefined),
  readableStyle: z.boolean().catch(true),
  attribution: z.enum(['follow', 'off']).catch('follow'),
  // A settings file from before the tour has none: 0, so the tour shows once.
  onboarding: onboardingSchema,
  claudeNotes: z.boolean().catch(true),
  codeTool: z.boolean().catch(true),
  keepAwake: z.boolean().catch(false),
  // It uses the user's limit: a damaged value is no yes.
  findMatches: z.boolean().default(true).catch(false),
  // Absent it is the default. Damaged, nobody knows what the user wants, and what is removed is gone.
  doneFolder: z.enum(DONE_FOLDER).default(defaultSettings.doneFolder).catch('leave')
}

/**
 * Missing fields fall back to defaults, so older settings files keep loading. Unknown ones, of a newer version, stay as they are at
 * every level, as in tickets: who goes back to this version for a day loses none of them.
 */
export const settingsSchema: z.ZodType<Settings> = z.looseObject(settingsFields)

const groups = { appearance: defaultAppearance, notifications: defaultNotifications, promptAdditions: defaultPromptAdditions, onboarding: defaultOnboarding }

/** The names in saved settings that this version does not know, each with the way to it, as `appearance.density`: misspelt, or of a newer version. */
export function unknownSettings(saved: object): string[] {
  const unknownIn = (o: unknown, known: object, way: string): string[] =>
    typeof o === 'object' && o !== null && !Array.isArray(o) ? Object.keys(o).flatMap((k) => (Object.hasOwn(known, k) ? [] : [`${way}${k}`])) : []
  const { repos, ...others } = saved as Record<string, unknown>
  return [
    ...unknownIn(others, settingsFields, ''),
    ...Object.entries(groups).flatMap(([name, known]) => unknownIn(others[name], known, `${name}.`)),
    ...(Array.isArray(repos) ? repos.flatMap((r, i) => unknownIn(r, repoFields, `repos[${i}].`)) : [])
  ]
}
