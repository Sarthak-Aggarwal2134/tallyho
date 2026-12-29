// How the set-up check fares on the preview page (`?setup=claude`). Nothing is looked for there, and nothing is copied.
import type { ClaudeInfo } from '@shared/ipc'
import type { SetupCheck } from '@shared/setupCheck'
import { DEMO_CLAUDE_VERSION, demoClaudeInfo } from './demoData'

const ALL: SetupCheck = { isMac: true, git: 'found', claude: { is: 'found', version: DEMO_CLAUDE_VERSION }, signedIn: 'yes' }
const SETUPS = {
  all: ALL,
  nothing: { ...ALL, git: 'missing', claude: { is: 'missing' }, signedIn: 'later' },
  git: { ...ALL, git: 'missing' },
  claude: { ...ALL, claude: { is: 'missing' }, signedIn: 'later' },
  old: { ...ALL, claude: { is: 'old', version: '2.1.100', needs: '2.1.259' }, signedIn: 'later' },
  mute: { ...ALL, claude: { is: 'unreadable' }, signedIn: 'later' },
  signin: { ...ALL, signedIn: 'no' },
  unknown: { ...ALL, signedIn: 'unknown' },
  linux: { ...ALL, isMac: false, git: 'missing', claude: { is: 'missing' }, signedIn: 'later' }
} satisfies Record<string, SetupCheck>

export type DemoSetup = keyof typeof SETUPS
export const isDemoSetup = (name: string | null): name is DemoSetup => name !== null && Object.hasOwn(SETUPS, name)
export const demoSetup = (name: DemoSetup = 'all'): SetupCheck => SETUPS[name]

/** What main says of Claude Code then (claude/info.ts). */
export function demoInfo(name: DemoSetup = 'all'): ClaudeInfo {
  const { claude } = demoSetup(name)
  if (claude.is === 'found') return demoClaudeInfo
  const [binary, version] = [claude.is === 'missing' ? null : '/demo/claude', claude.is === 'old' ? claude.version : null]
  return { binary, version, caps: null, problem: claude.is === 'missing' ? 'Claude Code is not installed' : claude.is === 'old' ? `Update Claude Code to ${claude.needs} or newer` : "Couldn't read the Claude Code version" }
}
