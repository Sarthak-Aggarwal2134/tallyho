import type { BranchFound } from '@shared/branchForm'
// Main's settings:read and settings:patch for renderer tests: a patch is merged with the same function main uses, and the
// answer is what main would have saved. One fake, so a change to the patch rules reaches every test.
import type { SessionPluginsView } from '@shared/sessionLoads'
import { vi } from 'vitest'
import type { Capabilities, ClaudeInfo, TdApi } from '@shared/ipc'
import type { JiraStatus } from '@shared/jira'
import { defaultSettings, type Settings } from '@shared/settings'
import { applySettingsPatch, type SettingsPatch } from '@shared/settingsPatch'
import type { SetupCheck } from '@shared/setupCheck'
import { builtinThemeInfos } from '@shared/themes/themeInfo'
import type { TicketSource } from '@shared/ticket'
import { previewPrompt } from '../../src/main/claude/prompts'
import { setApi } from '../../src/renderer/src/api'

export function fakeSettings(initial: Settings = defaultSettings) {
  let saved = initial
  return {
    read: vi.fn(async () => saved),
    sessionPlugins: vi.fn(async (): Promise<SessionPluginsView> => ({ plugins: [] })),
    patch: vi.fn(async (p: SettingsPatch) => (saved = applySettingsPatch(saved, p))),
    /** What main holds now. */
    saved: () => saved,
    /** Replaces what main holds, as a change made elsewhere would. */
    set: (s: Settings): void => void (saved = s)
  }
}

/** The patches sent so far, oldest first. */
export const patchesOf = (fake: { patch: { mock: { calls: Array<[SettingsPatch]> } } }): SettingsPatch[] => fake.patch.mock.calls.map(([p]) => p)

export const caps: Capabilities = {
  version: '2.1.352',
  supported: true,
  verified: true,
  floor: '2.1.259',
  sessionIdFlag: true,
  appendSystemPromptFile: true,
  pluginDir: true,
  permissionModeFlag: true,
  permissionModeDontAsk: true,
  httpHooks: true,
  toolsFlag: true,
  permissionRequestHook: true,
  extendedHookEvents: true,
  noSessionPersistence: true,
  outputStyleSetting: false,
  attributionSetting: false, loadSettings: false,
  planHook: false,
  sideChat: false,
  sessionList: false,
  memoryHooks: false
}
/** All of it is there. */
export const fakeSetup = () => ({ look: vi.fn(async (): Promise<SetupCheck> => ({ isMac: true, git: 'found', claude: { is: 'found', version: '2.1.352' }, signedIn: 'yes' })), copy: vi.fn() })
const goodInfo: ClaudeInfo = { binary: '/usr/local/bin/claude', version: '2.1.352', caps }

/** The whole of what the Settings page asks for. */
export function fakePage(initial: JiraStatus = { configured: false }, o: { settings?: Partial<Settings>; info?: ClaudeInfo; notices?: string[]; branches?: Record<string, BranchFound> } = {}) {
  let status = initial
  const jira = {
    status: vi.fn(async () => status),
    save: vi.fn(async (c: { site: string; email: string }) => void (status = { configured: true, site: c.site, email: c.email })),
    clear: vi.fn(async () => void (status = { configured: false })),
    test: vi.fn(async () => ({ ok: true, message: 'Connected as Sam Doe' })),
    syncNow: vi.fn(async () => ({ ok: true, message: 'Synced 3 Jira tickets' })),
    onStatus: vi.fn(() => () => undefined)
  }
  const settings = {
    ...fakeSettings({ ...defaultSettings, repos: [{ path: '/work/app', jiraProjectKeys: ['SHOP'], branchTemplate: '{key}-{title}' }], ...o.settings }),
    pickRepo: vi.fn(async () => '/work/other'),
    notices: vi.fn(async () => o.notices ?? []),
    jira
  }
  const watcher = { setEnabled: vi.fn(async () => ({ ok: true })) }
  // Settings → About reads the network list on every visit (tests/renderer/AboutSection.test.tsx covers it).
  const system = { claudeInfo: vi.fn(async () => o.info ?? goodInfo), networkList: vi.fn(async () => []) }
  // And it looks for git, Claude Code and the sign-in (tests/renderer/setupCheck.test.tsx covers it).
  const setup = fakeSetup()
  // Settings → Appearance lists the themes on every visit (tests/renderer/AppearanceSection.test.tsx covers it).
  const themes = { list: vi.fn(async () => builtinThemeInfos()), import: vi.fn(), openFolder: vi.fn() }
  // Settings → Prompts asks for its text on every visit (tests/renderer/PromptsSection.test.tsx covers it).
  const prompts = { preview: vi.fn(async (type: TicketSource) => previewPrompt(type, { perSession: false })), listPacks: vi.fn(async () => []), importPack: vi.fn() }
  const branches = { forms: vi.fn(async () => o.branches ?? {}), onChanged: vi.fn(() => () => undefined) }
  setApi({ branches, settings, watcher, system, setup, themes, prompts } as unknown as TdApi)
  return { jira, settings, watcher, system, setup }
}
