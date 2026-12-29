import { homedir } from 'node:os'
import { CODE_TOOL } from '@shared/codeTool'
import { extendedPath } from '../binaries'
import { mustBeEffort, mustBeModel, type Effort, type ModelChoice } from '@shared/modelChoice'
import { withPort, type PortVariable } from '@shared/port'
import { isPluginId } from '@shared/sessionLoads'
import { isSessionId } from '@shared/sessionId'
import type { Capabilities } from './capabilities'

/** What a ticket session asks of its `--settings` object; each field applies only where the CLI supports it. */
export interface SessionSettingsInput {
  /** An output style id, such as `tallyho:readable`. */
  outputStyle?: string
  /** Settings → About "Off for ticket sessions": no commit or PR attribution from Claude Code in this session. */
  attributionOff?: boolean
  /** Settings → "What a ticket session loads": without the connectors of claude.ai. */
  connectorsOff?: boolean
  /** The same: the plugins that are left out, by `name@marketplace`. */
  pluginsOff?: readonly string[]
}

/**
 * Claude Code's `attribution` setting (code.claude.com/docs/en/settings-reference): empty `commit` and `pr` texts hide
 * the Co-Authored-By trailer and the pull request line, and `sessionUrl: false` drops the session link. The object form,
 * not `false` (which Claude Code before 2.1.281 rejects) and not the deprecated `includeCoAuthoredBy`.
 */
export const ATTRIBUTION_OFF = { commit: '', pr: '', sessionUrl: false } as const

/** Without `model` and `effort` neither flag is passed, and Claude Code decides as it does without the app. */
export interface LaunchSpec extends ModelChoice {
  sessionId: string
  mode: 'new' | 'resume'
  pluginDir: string
  systemPromptFile: string
  permissionMode?: 'plan' | 'default'
  allowedTools: string[]
  /** For the `--append-system-prompt <contents>` fallback, the caller passes the flag and contents here. */
  extraArgs?: string[]
  sessionSettings?: SessionSettingsInput
}

/**
 * The one `--settings` object for a ticket session: every per-session setting goes in here, so the CLI gets a single
 * `--settings` flag. Null when nothing applies, and then no flag is passed at all.
 */
export function sessionSettings(o: SessionSettingsInput, caps: Capabilities): Record<string, unknown> | null {
  const settings: Record<string, unknown> = {}
  if (o.outputStyle !== undefined && caps.outputStyleSetting) settings['outputStyle'] = o.outputStyle
  if (o.attributionOff === true && caps.attributionSetting) settings['attribution'] = { ...ATTRIBUTION_OFF }
  if (caps.loadSettings) {
    if (o.connectorsOff === true) settings['disableClaudeAiConnectors'] = true
    // Only ever `false`: a `true` here could make Claude Code fetch a plugin (its page "Plugin loading reference").
    const off = (o.pluginsOff ?? []).filter(isPluginId)
    if (off.length > 0) settings['enabledPlugins'] = Object.fromEntries(off.map((id) => [id, false]))
  }
  return Object.keys(settings).length > 0 ? settings : null
}

export function buildClaudeArgs(spec: LaunchSpec, caps: Capabilities): string[] {
  // Only a UUID may follow --resume or --session-id: anything else could read as a flag or a transcript path (I3).
  if (!isSessionId(spec.sessionId)) throw new Error('Refusing to launch Claude Code: the session id is not a UUID')
  const args = [spec.mode === 'new' ? '--session-id' : '--resume', spec.sessionId, '--plugin-dir', spec.pluginDir]
  if (caps.appendSystemPromptFile) args.push('--append-system-prompt-file', spec.systemPromptFile)
  if (spec.permissionMode === 'plan' && caps.permissionModeFlag) args.push('--permission-mode', 'plan')
  // Checked here too, whatever wrote the ticket: a value that is no name could read as a flag.
  if (spec.model !== undefined) args.push('--model', mustBeModel(spec.model))
  if (spec.effort !== undefined) args.push('--effort', mustBeEffort(spec.effort))
  // Inline JSON, one argv element (no shell): before --allowedTools, which takes several values.
  const settings = sessionSettings(spec.sessionSettings ?? {}, caps)
  if (settings !== null) args.push('--settings', JSON.stringify(settings))
  if (spec.allowedTools.length > 0) args.push('--allowedTools', spec.allowedTools.join(','))
  return [...args, ...(spec.extraArgs ?? [])]
}

/** All that a side conversation has: none of these changes anything. */
export const SIDE_TOOLS = ['Read', 'Grep', 'Glob'] as const

/**
 * What such a run may use. `codeConfig`: a file that names one MCP server with one tool, `code`, which asks the app's index and changes nothing either
 * (codeTool/codeLoan.ts). `--mcp-config` takes several values, so another flag stands behind it. `--tools` is about built-in tools alone.
 */
const reading = (codeConfig: string | undefined): string[] => [
  '--tools',
  SIDE_TOOLS.join(','),
  '--allowedTools',
  [...SIDE_TOOLS, ...(codeConfig === undefined ? [] : [CODE_TOOL])].join(','),
  '--permission-mode',
  'dontAsk',
  '--strict-mcp-config',
  ...(codeConfig === undefined ? [] : ['--mcp-config', codeConfig])
]

export interface SideLaunchSpec extends ModelChoice {
  /** The main session, which it branches off. */
  sessionId: string
  systemPromptFile: string
  /** It has the tool `code` by this file. */
  codeConfig?: string | undefined
}

/**
 * A side conversation (src/main/side/): it knows what the main session knows, leaves no transcript, and goes on for as long as
 * questions come in. `--tools` leaves no other built-in tool, and `--strict-mcp-config` no MCP server but the one of `codeConfig`: without that
 * flag a server's tool that the user's settings allow does run (tried with 2.1.358). The caller checks `sideChat` first.
 */
export function buildSideArgs(spec: SideLaunchSpec): string[] {
  if (!isSessionId(spec.sessionId)) throw new Error('Refusing to launch Claude Code: the session id is not a UUID')
  return [
    '-p',
    '--resume',
    spec.sessionId,
    '--fork-session',
    '--no-session-persistence',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    ...reading(spec.codeConfig),
    '--append-system-prompt-file',
    spec.systemPromptFile,
    ...(spec.model === undefined ? [] : ['--model', mustBeModel(spec.model)]),
    ...(spec.effort === undefined ? [] : ['--effort', mustBeEffort(spec.effort)])
  ]
}

/** Its model and its effort are never left to Claude Code (board/boardModel.ts). */
export interface BoardLaunchSpec extends Required<ModelChoice> {
  systemPromptFile: string
  codeConfig?: string | undefined
  /** The form of the answer, as a JSON schema. */
  schema: object
}

/**
 * A drawing of the service board (src/main/board/): a run of its own that knows nothing of the main session, with the walls of a side
 * conversation. What it is to draw comes through its input: a command line has no room for a change. The caller checks `sideChat` first,
 * as these walls were measured with that version.
 */
export const buildBoardArgs = (spec: BoardLaunchSpec): string[] => withForm(spec, '--append-system-prompt-file')

/**
 * The run of "What people get" (src/main/people/): the same walls, and no tool but those that read. Its rules stand in the place of Claude Code's own system
 * prompt (cli-reference), as they did when they were measured.
 */
export const buildPeopleArgs = (spec: Omit<BoardLaunchSpec, 'codeConfig'>): string[] => withForm(spec, '--system-prompt-file')

function withForm(spec: BoardLaunchSpec, rules: '--append-system-prompt-file' | '--system-prompt-file'): string[] {
  return [
    '-p',
    '--no-session-persistence',
    '--output-format',
    'stream-json',
    '--verbose',
    '--json-schema',
    JSON.stringify(spec.schema),
    ...reading(spec.codeConfig),
    rules,
    spec.systemPromptFile,
    ...ownModel(spec)
  ]
}

/** Its model and its effort are its own too (matches/matchRun.ts). */
export interface MatchLaunchSpec extends Required<ModelChoice> {
  systemPrompt: string
  /** The form of the answer, as a JSON schema. */
  schema: object
}

/**
 * A look for tickets about the same work (src/main/matches/): the tickets come through its input, and it can do nothing but answer. No built-in tool
 * (`--tools ""`), no MCP server, and in the place of Claude Code's own system prompt a short one (cli-reference). The caller checks `sideChat` first.
 */
export function buildMatchArgs(spec: MatchLaunchSpec): string[] {
  return [
    '-p',
    '--no-session-persistence',
    '--output-format',
    'stream-json',
    '--verbose',
    '--json-schema',
    JSON.stringify(spec.schema),
    '--tools',
    '',
    '--permission-mode',
    'dontAsk',
    '--strict-mcp-config',
    '--system-prompt',
    spec.systemPrompt,
    ...ownModel(spec)
  ]
}

/** Claude Code takes it before `--effort`, also from `env` in the user's settings (model-config and env-vars docs). */
const EFFORT_LEVEL = 'CLAUDE_CODE_EFFORT_LEVEL'
/**
 * For a run that has a model and an effort of its own, whatever the user has set for his own sessions: its flags, and with `withEffort()` its environment.
 * Both are needed. A settings file writes its `env` over the environment, so the same stands in `--settings`, which goes before those files, one variable at
 * a time (settings-reference docs). What an organisation has set still holds.
 */
const ownModel = ({ model, effort }: Required<ModelChoice>): string[] => ['--model', mustBeModel(model), '--effort', mustBeEffort(effort), '--settings', JSON.stringify({ env: { [EFFORT_LEVEL]: effort } })]
export const withEffort = (env: NodeJS.ProcessEnv, effort: Effort): NodeJS.ProcessEnv => ({ ...env, [EFFORT_LEVEL]: effort })
/** That of a drawing, and of "What people get". */
export const buildBoardEnv = (base: NodeJS.ProcessEnv, effort: Effort): NodeJS.ProcessEnv => withEffort(buildSideEnv(base), effort)

export interface WatcherLaunchSpec {
  /** The check, as the `-p` prompt. */
  prompt: string
  sessionId: string
  allowedTools: string[]
  /** Tools to take out of the context: each one costs tokens, and a user's connectors can have hundreds. */
  disallowedTools?: string[]
  pluginDir: string
  /** What is added to Claude Code's own system prompt. Both or neither. */
  systemPromptFile?: string
  /** The same text, for Claude Code without `--append-system-prompt-file`. */
  systemPrompt?: string
  /** One `--settings` object, for this run alone: it goes before the user's own settings files. */
  settings?: Record<string, unknown>
  /** Unset: the user's own default model. */
  model?: string
  /** With `withEffort()` around its environment. An older Claude Code has no flag for it, and takes these two before the flag. */
  effort?: Effort
}

/**
 * For a run whose calls the app is asked about: it goes before a `disableAllHooks` of the user's own settings (hooks docs), which
 * would turn the guard off with the rest. It does not go before one of the organisation's: then the run is found out, as nobody
 * asked the guard.
 */
export const HOOKS_ON = { disableAllHooks: false }

/**
 * One headless check (R21). `-p` and its prompt come first, because `--tools` and `--allowedTools` take several values
 * and would swallow a prompt placed after them. `--tools ""` turns every built-in tool off; `--allowedTools` is one
 * comma-joined element, and so is `--disallowedTools`, where a bare name removes the tool from Claude's context (cli-reference). The caller checks that Claude Code has dontAsk and --tools before building these.
 */
export function buildWatcherArgs(spec: WatcherLaunchSpec, caps: Capabilities): string[] {
  // One object: of two flags only the last would count.
  const settings = spec.effort === undefined ? spec.settings : { ...spec.settings, env: { [EFFORT_LEVEL]: mustBeEffort(spec.effort) } }
  const args = [
    '-p',
    spec.prompt,
    '--session-id',
    spec.sessionId,
    '--permission-mode',
    'dontAsk',
    '--tools',
    '',
    ...(spec.allowedTools.length > 0 ? ['--allowedTools', spec.allowedTools.join(',')] : []),
    ...(spec.disallowedTools?.length ? ['--disallowedTools', spec.disallowedTools.join(',')] : []),
    '--plugin-dir',
    spec.pluginDir,
    // After an option with one value: --allowedTools and --disallowedTools take several.
    ...(settings === undefined ? [] : ['--settings', JSON.stringify(settings)]),
    ...(spec.systemPromptFile === undefined || spec.systemPrompt === undefined
      ? []
      : caps.appendSystemPromptFile
        ? ['--append-system-prompt-file', spec.systemPromptFile]
        : ['--append-system-prompt', spec.systemPrompt]),
    '--output-format',
    'stream-json',
    '--verbose'
  ]
  // A check every 20 minutes would otherwise leave about 72 transcripts a day in the user's ~/.claude/projects.
  if (caps.noSessionPersistence) args.push('--no-session-persistence')
  if (spec.model) args.push('--model', spec.model)
  return args
}

/**
 * The window that the app was started from: a session runs in a terminal of the app, not in that one. With TERM_PROGRAM of iTerm,
 * Claude Code 2.1.358 asks for the cursor five times a second for as long as it runs (measured on 27 December 2026).
 */
const OUTER_TERMINAL = /^(?:TERM_PROGRAM|TERM_PROGRAM_VERSION|TERM_FEATURES|TERM_SESSION_ID|LC_TERMINAL|LC_TERMINAL_VERSION|TMUX|TMUX_PANE|STY|(?:ITERM|KITTY|WEZTERM|GHOSTTY)_.*)$/
/** What Claude Code tells the programs that it starts itself. Named one by one: other CLAUDE_CODE_ names are the user's settings. */
const OUTER_SESSION =
  /^(?:CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_CODE_(?:BRIDGE_SESSION_ID|CHILD_NOTES_DIR|CHILD_SESSION|ENTRYPOINT|EXECPATH|MESSAGING_SOCKET|MESSAGING_TOKEN|SESSION_ATTENDED|SESSION_ID|STARTER_READS_FOLDER_SETTINGS))$/

/**
 * The process's own server token (the server knows which session and ticket it belongs to), and a PATH with the usual
 * install folders, so the tools Claude Code runs are found from a Finder launch too (M6). Nothing of what the app was started from.
 * `port`: that of its ticket.
 */
export function buildClaudeEnv(base: NodeJS.ProcessEnv, opts: { token: string; port?: PortVariable }): NodeJS.ProcessEnv {
  const kept = Object.fromEntries(Object.entries(base).filter(([name]) => !OUTER_TERMINAL.test(name) && !OUTER_SESSION.test(name)))
  return { ...withPort(kept, opts.port), PATH: extendedPath(base['PATH'], base['HOME'] ?? homedir()), TD_TOKEN: opts.token }
}

/**
 * Claude Code scrolls its own screen, and xterm tells it of a third of what the fingers do: a swipe of 18 lines moved 7, a fast one of 46
 * moved 16, and with this 19 and 34 (measured with 2.1.358 and xterm 6). One in the user's environment stays, and one that they have set
 * with /scroll-speed or in Claude Code's settings wins over it (measured too).
 */
const SCROLL_SPEED = { CLAUDE_CODE_SCROLL_SPEED: '3' } as const

/** That of a session in one of the app's terminals. */
export const buildSessionEnv = (base: NodeJS.ProcessEnv, opts: { token: string; port?: PortVariable }): NodeJS.ProcessEnv => ({ ...SCROLL_SPEED, ...buildClaudeEnv(base, opts) })

/**
 * For every run that the app starts by itself or for one answer, whatever the user's settings say. The advisor is a tool at Anthropic that no
 * first line names (measured with 2.1.358): a run that may only read ended because of it, and a check would use more of the user's limit.
 */
export const NO_ADVISOR = { CLAUDE_CODE_DISABLE_ADVISOR_TOOL: '1' } as const

/**
 * As a session has it, but without a token: a side conversation, or a drawing of the board, must not be able to say anything to the app, or
 * its events would move the ticket's status. Taken out and not only left unset, as the app may have been started from a session of its own. And nothing of
 * the main session goes on in it: `--resume` brings its scheduled tasks along, which would run and cost whenever nobody asks.
 */
export function buildSideEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = buildClaudeEnv(base, { token: '' })
  delete env['TD_TOKEN']
  delete env['CLAUDE_CODE_RESUME_INTERRUPTED_TURN']
  return { ...env, CLAUDE_CODE_DISABLE_CRON: '1', ...NO_ADVISOR }
}
