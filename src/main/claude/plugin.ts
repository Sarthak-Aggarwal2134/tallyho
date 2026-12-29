import { randomBytes } from 'node:crypto'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { APP_TOOL_PREFIX } from '@shared/watcherTools'
import { READABLE_STYLE_FILE, READABLE_STYLE_MD } from './outputStyle'
import { SESSION_SKILLS } from './sessionSkills'

/** SubagentStart is answered with two lines for the helper (eventServer.ts); the version that has it first was not checked. SessionStart is not here: Claude Code runs only command and mcp_tool hooks for it, never http ones (M2). */
const HOOK_EVENTS = [
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'PermissionRequest',
  'Notification',
  'SessionEnd'
] as const

/**
 * Only registered when the CLI is known to have them (Elicitation, StopFailure from 2.1.78, Interrupt from 2.1.335;
 * PostToolUseFailure, the end of a call that failed, is registered with them; its first version was not checked). PostModelSwitch
 * is from 2.1.251 by the hooks docs, which also say that it can be an http hook; no real run has shown one yet.
 */
const EXTENDED_HOOK_EVENTS = ['Elicitation', 'StopFailure', 'Interrupt', 'PostToolUseFailure', 'PostModelSwitch'] as const

/**
 * Around each shortening of Claude's memory (main/memory/). In the way of the log's hooks and never with `onFailure`: Claude Code asks
 * PreCompact whether it may, and the app never says no.
 */
const MEMORY_HOOK_EVENTS = ['PreCompact', 'PostCompact'] as const

export const PLAN_PATH = '/plan'
export const QUESTION_PATH = '/question'
/** On the log's PermissionRequest hook of a plugin that has the hook of `QUESTION_PATH` too: what the app answers itself is no question then. */
export const ASKS_APP = 'asks-app'
/**
 * Whether Claude Code asks about the one call that nobody has to be asked about: `update_summary` of the app, which changes only the app's
 * own page and which the session allowed at its start. In plan mode Claude Code asks all the same, as the tool is no reading one. By the
 * whole name alone.
 */
export const asksNobody = (body: unknown): boolean => typeof body === 'object' && body !== null && 'tool_name' in body && body.tool_name === `${APP_TOOL_PREFIX}update_summary`
/** In seconds. A plan or a question can wait over night: the terminal asks the same all the while, so nothing hangs on this. */
const HELD_TIMEOUT = 12 * 60 * 60

const MANIFEST = JSON.stringify({ name: 'tallyho', version: '0.1.0' }, null, 2)

/**
 * The plugin is rewritten on every launch while other sessions may be starting and reading it, so each file is written
 * whole to a temporary name and renamed over the old one (T5): a reader sees the old file or the new one, never half.
 */
async function writeAtomic(path: string, data: string): Promise<void> {
  const tmp = `${path}.tmp-${randomBytes(6).toString('hex')}`
  await writeFile(tmp, data)
  await rename(tmp, path)
}

function mcpConfig(base: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        tallyho: {
          type: 'http',
          url: `${base}/mcp`,
          headers: { Authorization: 'Bearer ${TD_TOKEN}' }
        }
      }
    },
    null,
    2
  )
}

/** Rewritten on every launch so resumed sessions post to the current port, and carry the current output style and skills. */
export async function writePlugin(dir: string, opts: { port: number; extendedHooks?: boolean; planHook?: boolean; questionHook?: boolean; memoryHooks?: boolean }): Promise<void> {
  const base = `http://127.0.0.1:${opts.port}`
  const hooks: Record<string, unknown[]> = Object.fromEntries(
    [...HOOK_EVENTS, ...(opts.extendedHooks ? EXTENDED_HOOK_EVENTS : []), ...(opts.memoryHooks ? MEMORY_HOOK_EVENTS : [])].map((event) => [
      event,
      [
        {
          hooks: [
            {
              type: 'http',
              url: `${base}/hook/${event}${event === 'PermissionRequest' && opts.questionHook ? `?${ASKS_APP}` : ''}`,
              headers: { Authorization: 'Bearer $TD_TOKEN' },
              allowedEnvVars: ['TD_TOKEN'],
              timeout: 5
            }
          ]
        }
      ]
    ])
  )
  // Beside the entry of all requests, which gives the log its event. Never with `onFailure`: "block" would deny a plan or a call when the app is gone.
  const held = (path: string): object => ({ type: 'http', url: `${base}${path}`, headers: { Authorization: 'Bearer $TD_TOKEN' }, allowedEnvVars: ['TD_TOKEN'], timeout: HELD_TIMEOUT })
  if (opts.planHook) hooks['PermissionRequest']!.push({ matcher: 'ExitPlanMode', hooks: [held(PLAN_PATH)] })
  // Without a matcher it hears of plans too, and the desk for questions lets go of those at once.
  if (opts.questionHook) hooks['PermissionRequest']!.push({ hooks: [held(QUESTION_PATH)] })
  await mkdir(join(dir, '.claude-plugin'), { recursive: true })
  await mkdir(join(dir, 'hooks'), { recursive: true })
  await mkdir(join(dir, 'output-styles'), { recursive: true })
  await writeAtomic(join(dir, '.claude-plugin', 'plugin.json'), MANIFEST)
  await writeAtomic(join(dir, 'hooks', 'hooks.json'), JSON.stringify({ hooks }, null, 2))
  await writeAtomic(join(dir, '.mcp.json'), mcpConfig(base))
  // Always there, so /output-style can pick it even where a session cannot be started with it (spec §5.9 item 1).
  await writeAtomic(join(dir, 'output-styles', READABLE_STYLE_FILE), READABLE_STYLE_MD)
  for (const skill of SESSION_SKILLS) {
    await mkdir(join(dir, 'skills', skill.name), { recursive: true })
    await writeAtomic(join(dir, 'skills', skill.name, 'SKILL.md'), skill.text)
  }
}

/**
 * The watcher's own plugin (R21): the app's MCP server and nothing else, so no hooks fire for a check. The manifest
 * stays: without it Claude Code names a --plugin-dir plugin after its folder, and the app's tool names would not match.
 * `isGuarded`: with the guard too, where Claude Code can ask it. It needs a folder of its own: in this one a check without a guard
 * would have every call refused.
 */
export async function writeWatcherPlugin(dir: string, opts: { port: number; isGuarded?: boolean }): Promise<void> {
  await mkdir(join(dir, '.claude-plugin'), { recursive: true })
  await writeAtomic(join(dir, '.claude-plugin', 'plugin.json'), MANIFEST)
  await writeAtomic(join(dir, '.mcp.json'), mcpConfig(`http://127.0.0.1:${opts.port}`))
  // A check may wait for an app that is only busy: a call that nobody answers for is not made, and the check is for nothing then.
  if (opts.isGuarded) await writeGuardHook(dir, opts.port, 60)
}

export const GUARD_PLUGIN = 'tallyho-guard'
export const GUARD_PATH = '/jira-guard'

/**
 * The plugin of a run that reads or changes a Jira status: the guard and nothing else, so the run has none of the app's tools.
 * Without a matcher Claude Code asks before every call, as the user's own allow rules count in this run too. `onFailure` blocks
 * the call when the app does not answer, or not with a 2xx (hooks docs, from Claude Code 2.1.295; tried with 2.1.355).
 */
export async function writeGuardPlugin(dir: string, opts: { port: number }): Promise<void> {
  await mkdir(join(dir, '.claude-plugin'), { recursive: true })
  await writeAtomic(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: GUARD_PLUGIN, version: '0.1.0' }, null, 2))
  await writeGuardHook(dir, opts.port, 10)
}

async function writeGuardHook(dir: string, port: number, timeout: number): Promise<void> {
  const guard = {
    type: 'http',
    url: `http://127.0.0.1:${port}${GUARD_PATH}`,
    headers: { Authorization: 'Bearer $TD_TOKEN' },
    allowedEnvVars: ['TD_TOKEN'],
    timeout,
    onFailure: 'block'
  }
  await mkdir(join(dir, 'hooks'), { recursive: true })
  await writeAtomic(join(dir, 'hooks', 'hooks.json'), JSON.stringify({ hooks: { PreToolUse: [{ hooks: [guard] }] } }, null, 2))
}
