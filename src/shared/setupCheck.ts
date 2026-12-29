// What the app needs on this computer before a session can start: git, Claude Code, and to be signed in there. The app looks, says what is
// missing, and has the one command for it ready to copy. It never runs one of them.

export interface SetupCheck {
  /** Whose words help: Apple's tools bring git to a Mac, elsewhere the system's own packages do. */
  isMac: boolean
  git: 'found' | 'missing' | 'unknown'
  claude: { is: 'found'; version: string } | { is: 'missing' } | { is: 'old'; version: string; needs: string } | { is: 'unreadable' }
  /** `later`: nobody was asked, as there is no Claude Code that can be. `unknown` stops nothing: the answer was none that this version knows. */
  signedIn: 'yes' | 'no' | 'unknown' | 'later'
}

/** From https://code.claude.com/docs/en/setup and /cli-reference, read on 28 December 2026. The window shows them, and main copies them. */
export const SETUP_COMMANDS = {
  git: 'xcode-select --install',
  install: 'curl -fsSL https://claude.ai/install.sh | bash',
  update: 'claude update',
  signIn: 'claude auth login'
} as const
export type SetupCommand = keyof typeof SETUP_COMMANDS
export const isSetupCommand = (name: unknown): name is SetupCommand => typeof name === 'string' && Object.hasOwn(SETUP_COMMANDS, name)

/** All of it is there, and that is known. */
export const isSetUp = (s: SetupCheck): boolean => s.git === 'found' && s.claude.is === 'found' && s.signedIn === 'yes'
/** Something is known to be missing, so that it can have come meanwhile. */
export const isMissingSome = (s: SetupCheck): boolean => s.git === 'missing' || s.claude.is !== 'found' || s.signedIn === 'no'
