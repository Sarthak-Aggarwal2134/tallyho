// The user's own `gh`, GitHub's program, which is signed in already. Started with fixed arguments and without a shell. It is always
// handed over (`ReviewDeps.gh`) and never looked for by itself, so that no test and no preview can reach the real one.
import { execFile } from 'node:child_process'
import { GITHUB } from '@shared/pulls'
import { plainText } from '@shared/sanitize'
import { programEnv } from '../binaries'

export interface GhEnd {
  /** Null when it could not be started, or was stopped. */
  code: number | null
  stdout: string
  stderr: string
  why?: 'missing' | 'timeout' | 'too-long'
}
export interface GhOptions {
  cwd?: string
  /** Written to its standard input: what the user wrote never stands in an argument. */
  input?: string
  timeoutMs?: number
}
export type Gh = (args: readonly string[], o?: GhOptions) => Promise<GhEnd>

const MAX_OUTPUT = 50 * 1024 * 1024
const TIMEOUT_MS = 60_000

/** It asks nothing, colours nothing, and takes no other repo from the environment than the one it is told. */
function ghEnv(): NodeJS.ProcessEnv {
  const env = { ...programEnv(), GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1', GH_PAGER: 'cat' }
  for (const name of ['GH_REPO', 'GH_FORCE_TTY', 'GH_DEBUG', 'CLICOLOR_FORCE']) delete (env as NodeJS.ProcessEnv)[name]
  return env
}

/** `find`: where it is, or null. Asked each time, as the user can install it while the app runs. */
export function createGh(find: () => Promise<string | null>): Gh {
  return async (args, o = {}) => {
    const file = await find()
    if (file === null) return { code: null, stdout: '', stderr: '', why: 'missing' }
    return new Promise((resolve) => {
      const child = execFile(file, [...args], { ...(o.cwd !== undefined && { cwd: o.cwd }), env: ghEnv(), maxBuffer: MAX_OUTPUT, timeout: o.timeoutMs ?? TIMEOUT_MS }, (err, stdout, stderr) => {
        if (!err) return resolve({ code: 0, stdout, stderr })
        const { code, killed } = err as NodeJS.ErrnoException & { code?: number | string; killed?: boolean }
        const why = code === 'ENOENT' || code === 'EACCES' ? 'missing' : code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'too-long' : killed ? 'timeout' : undefined
        resolve({ code: typeof code === 'number' ? code : null, stdout, stderr, ...(why && { why }) })
      })
      // It may stop before it has read everything; its end says why.
      child.stdin?.on('error', () => undefined)
      child.stdin?.end(o.input ?? '')
    })
  }
}

/** What the user has to do for a server of his own. For github.com gh needs no name. */
const loginAt = (host: string): string => (host === GITHUB ? 'gh auth login' : `gh auth login --hostname ${host}`)
export const notSignedIn = (host: string): GhProblem => ({
  why: 'signed-out',
  reason: host === GITHUB ? 'gh is not signed in to GitHub. Run "gh auth login" in a terminal, then try again.' : `gh is not signed in to ${host}. Run ${loginAt(host)} in a terminal, then try again.`
})

export interface GhProblem {
  why: 'no-gh' | 'signed-out' | 'none' | 'other'
  reason: string
}
const SAID: Array<[words: RegExp, why: GhProblem['why'], reason: string | ((host: string) => string)]> = [
  [/no pull requests found/i, 'none', "There is no pull request for this ticket's branch yet. Paste the link of another one."],
  // Before the next ones: it tells of "gh auth login" too, and says nothing of which host.
  [/none of the git remotes/i, 'signed-out', 'gh is not signed in to the server that this ticket\'s repository is on. Run "gh auth login --hostname" with its name in a terminal, or paste the link of the pull request.'],
  [/SAML|single sign-on|\bSSO\b/i, 'signed-out', (host) => `The organisation wants a sign-in of its own for gh. Run "${loginAt(host)}" in a terminal, allow the organisation there, and try again.`],
  [/gh auth login|not logged in|HTTP 401|bad credentials/i, 'signed-out', (host) => notSignedIn(host).reason],
  [/rate limit/i, 'other', 'GitHub takes no more requests from you for now. Try again in some minutes.'],
  [/diff exceeded|too_large|HTTP 406/i, 'other', 'This pull request is larger than what GitHub gives out as lines. Look at it on GitHub.'],
  [/Could not resolve to a|HTTP 404|not found/i, 'other', 'GitHub does not show you this pull request. Look at the link, and at who gh is signed in as ("gh auth status").'],
  [/no default remote repository|not a git repository|no git remotes/i, 'other', "gh cannot tell which repository on GitHub is this ticket's. Paste the link of the pull request."],
  [/error connecting|dial tcp|no such host|connection refused|network is unreachable/i, 'other', 'GitHub cannot be reached. Look at your connection, and try again.']
]
/** Why a call that only reads came to nothing, in plain words. `isKnown`: what gh said is one of those that the app knows. */
export function problemOf({ stderr, why }: GhEnd, host = GITHUB): GhProblem & { isKnown?: true } {
  if (why === 'missing') return { why: 'no-gh', reason: 'The app reads pull requests with gh, the program of GitHub, and it is not on this Mac. Install it with "brew install gh", sign in with "gh auth login", and try again.' }
  if (why === 'timeout') return { why: 'other', reason: 'GitHub did not answer in time. Try again.' }
  if (why === 'too-long') return { why: 'other', reason: 'This pull request is too large to show here. Look at it on GitHub.' }
  const known = SAID.find(([words]) => words.test(stderr))
  if (known) return { why: known[1], reason: typeof known[2] === 'string' ? known[2] : known[2](host), isKnown: true }
  const said = plainText(stderr).slice(0, 300)
  return { why: 'other', reason: said === '' ? 'gh ended without a word.' : `gh says: ${said}` }
}
