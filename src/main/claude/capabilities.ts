import type { Capabilities } from '@shared/ipc'

export type { Capabilities }

/** '2.1.352 (Claude Code)' → '2.1.352'; 'claude 2.1.330.1781' → '2.1.330.1781'. */
export function parseClaudeVersion(output: string): string | null {
  return /\d+\.\d+\.\d+(?:\.\d+)*/.exec(output)?.[0] ?? null
}

const FLOOR = '2.1.259'

const ALL_ON = {
  sessionIdFlag: true,
  appendSystemPromptFile: true,
  pluginDir: true,
  permissionModeFlag: true,
  permissionModeDontAsk: true,
  httpHooks: true,
  toolsFlag: true,
  permissionRequestHook: true,
  extendedHookEvents: false,
  noSessionPersistence: false,
  outputStyleSetting: false,
  attributionSetting: false,
  planHook: false,
  sideChat: false,
  sessionList: false
}

/** The first version in which `--settings` was seen to work for one run (see the table). */
export const RUN_SETTINGS_SINCE = '2.1.353'

/** The version with which `claude agents --json` was measured (docs/specs/2026-12-28-port-and-taking-over-design.md). */
export const SESSION_LIST_SINCE = '2.1.358'

/**
 * Ascending by `since`. 2.1.259 is assumed (LearnHarness's floor); 2.1.352 was proven in the spike. 2.1.353: one real run
 * (Task 15) with `--settings` and the app's own `outputStyle` reported that style in its system/init line.
 * `attributionSetting` rides on that same proven `--settings` path; the `attribution` object it sends is checked against
 * Claude Code's settings docs (code.claude.com/docs/en/settings-reference), not a run.
 */
export const CAPABILITY_TABLE: ReadonlyArray<{ since: string; features: Partial<Capabilities> }> = [
  { since: '2.1.259', features: { ...ALL_ON, extendedHookEvents: false, verified: false } },
  // From here on the bodies of the hooks have `context_window` (hooks docs). It is not in ALL_ON, or the next row would take it away.
  { since: '2.1.345', features: { memoryHooks: true } },
  { since: '2.1.352', features: { ...ALL_ON, extendedHookEvents: true, noSessionPersistence: true, verified: true } },
  { since: RUN_SETTINGS_SINCE, features: { outputStyleSetting: true, attributionSetting: true, loadSettings: true } },
  // A held request of PermissionRequest for ExitPlanMode was measured with 2.1.356 (docs/specs/2026-12-25-plan-annotator-design.md).
  { since: '2.1.356', features: { planHook: true } },
  // Only there it was tried that a branch with three tools and no MCP server writes nothing (docs/specs/2026-12-27-why-sub-session-design.md).
  { since: '2.1.358', features: { sideChat: true } },
  { since: SESSION_LIST_SINCE, features: { sessionList: true } }
]

/** Negative when `a` is older than `b`, 0 when equal, positive when newer (numeric parts, so 2.1.100 > 2.1.99). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

export function detectCapabilities(version: string): Capabilities {
  const caps: Capabilities = {
    version,
    supported: compareVersions(version, FLOOR) >= 0,
    verified: false,
    floor: FLOOR,
    sessionIdFlag: false,
    appendSystemPromptFile: false,
    pluginDir: false,
    permissionModeFlag: false,
    permissionModeDontAsk: false,
    httpHooks: false,
    toolsFlag: false,
    permissionRequestHook: false,
    extendedHookEvents: false,
    noSessionPersistence: false,
    outputStyleSetting: false,
    attributionSetting: false,
    loadSettings: false,
    planHook: false,
    sideChat: false,
    sessionList: false,
    memoryHooks: false
  }
  if (!caps.supported) return caps
  for (const row of CAPABILITY_TABLE) {
    if (compareVersions(version, row.since) >= 0) Object.assign(caps, row.features)
  }
  return caps
}
