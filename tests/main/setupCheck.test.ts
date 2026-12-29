// What the first screen says of git, Claude Code and the sign-in. Every program is a stand-in here: git itself is never asked, as on a Mac
// without Apple's tools that opens an installer, and of the answer about the sign-in one word alone is read.
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '@shared/ipc'
import { isMissingSome, isSetUp, SETUP_COMMANDS, type SetupCheck } from '@shared/setupCheck'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import { createClaudeInfo } from '../../src/main/claude/info'
import { createSetupCheck, registerSetupIpc, type Ran } from '../../src/main/setupCheck'
import { whyRefused } from '../../src/main/windows/gate'

const TOOLS = '/Library/Developer/CommandLineTools'
const BINARY = '/Users/jane/.local/bin/claude'
/** As the command answers, with an invented person: more than the app may know. */
const ANSWER = { loggedIn: true, authMethod: 'claude.ai', email: 'jane.doe@example.com', orgName: 'Example Works', configDirectory: '/Users/jane/.claude' }

let files: Set<string>
let links: Map<string, string>
let version: string | null
let found: string | null
let tools: Ran
let auth: Ran
let calls: Array<{ file: string; args: string[]; env: NodeJS.ProcessEnv; cwd: string | undefined }>
let logs: string[]

const make = (over: { platform?: string; path?: string; isHeld?: boolean } = {}) => {
  const claude = createClaudeInfo({ findBinary: async () => found, getVersion: async () => version, detect: detectCapabilities, now: () => 0 })
  return createSetupCheck({
    claude,
    platform: over.platform ?? 'darwin',
    env: { PATH: over.path ?? '/usr/bin:/bin:/usr/sbin:/sbin', HOME: '/Users/jane', TD_PORT: '41990', CLAUDE_CODE_SESSION_ID: 'x', TERM_PROGRAM: 'iTerm.app' },
    home: '/Users/jane',
    cwd: '/data/session-list',
    isHeld: over.isHeld ?? false,
    isFile: async (p) => files.has(p),
    realPath: async (p) => links.get(p) ?? p,
    run: async (file, args, o) => {
      calls.push({ file, args, env: o.env, cwd: o.cwd })
      if (file === '/usr/bin/xcode-select' && args.join(' ') === '-p') return tools
      if (file === found && args.join(' ') === 'auth status') return auth
      throw new Error(`nobody may run ${file} ${args.join(' ')}`)
    }
  })
}

beforeEach(() => {
  files = new Set(['/usr/bin/git', join(TOOLS, 'usr/bin/git')])
  links = new Map()
  ;[found, version] = [BINARY, '2.1.358']
  tools = { code: 0, out: `${TOOLS}\n` }
  auth = { code: 0, out: JSON.stringify(ANSWER, null, 2) }
  calls = []
  logs = []
  for (const how of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, how).mockImplementation((...said) => void logs.push(JSON.stringify(said)))
})
afterEach(() => {
  vi.restoreAllMocks()
  expect(logs).toEqual([])
  // Whatever a test is about: the only two calls there are.
  for (const { file, args } of calls) expect([['/usr/bin/xcode-select', '-p'].join(' '), `${found} auth status`]).toContain([file, ...args].join(' '))
})

describe('git on a Mac', () => {
  it('is there with the tools of Apple, whose folder says so', async () => {
    expect((await make()()).git).toBe('found')
    expect(calls.filter((c) => c.file.includes('xcode'))).toHaveLength(1)
  })

  it.each<[string, Ran]>([
    ['no folder was ever chosen', { code: 2, out: '' }],
    ['a folder that has none', { code: 0, out: '/Library/Developer/Old\n' }],
    ['an empty answer', { code: 0, out: '\n' }]
  ])('is missing without them, though /usr/bin/git is on every Mac: %s', async (_n, answer) => {
    tools = answer
    expect((await make()()).git).toBe('missing')
  })

  it('could not be looked for when nobody answers', async () => {
    tools = { code: null, out: '' }
    expect((await make()()).git).toBe('unknown')
  })

  it.each([
    ['of Homebrew, before that of Apple', '/opt/homebrew/bin:/usr/bin:/bin', '/opt/homebrew/bin/git'],
    ['in another folder', '/opt/other/bin:/usr/bin', '/opt/other/bin/git']
  ])('is there without them when another one comes first on the PATH: %s', async (_n, path, git) => {
    files = new Set(['/usr/bin/git', git])
    tools = { code: 2, out: '' }
    expect((await make({ path })()).git).toBe('found')
    expect(calls.filter((c) => c.file.includes('xcode'))).toEqual([])
  })

  it('is missing when that of Apple comes first and has nothing behind it: the app and Claude Code would run that one, and it opens the installer', async () => {
    files = new Set(['/usr/bin/git', '/opt/homebrew/bin/git'])
    tools = { code: 2, out: '' }
    expect((await make()()).git).toBe('missing')
  })

  it('a link to that of Apple is no other one', async () => {
    files = new Set(['/usr/bin/git', '/Users/jane/bin/git'])
    links.set('/Users/jane/bin/git', '/usr/bin/git')
    tools = { code: 2, out: '' }
    expect((await make({ path: '/Users/jane/bin:/usr/bin' })()).git).toBe('missing')
  })
})

describe('git on Linux', () => {
  it.each([['there', ['/usr/bin/git'], 'found'], ['in a folder that a start from the desktop does not have', ['/usr/local/bin/git'], 'found'], ['missing', [], 'missing']])('goes by the PATH alone: %s', async (_n, there, git) => {
    files = new Set(there)
    const check = await make({ platform: 'linux' })()
    expect([check.isMac, check.git]).toEqual([false, git])
    expect(calls.map((c) => c.args)).toEqual([['auth', 'status']])
  })
})

describe('Claude Code', () => {
  it('is found with its version', async () => {
    expect((await make()()).claude).toEqual({ is: 'found', version: '2.1.358' })
  })

  it.each<[string, () => void, SetupCheck['claude']]>([
    ['missing', () => (found = null), { is: 'missing' }],
    ['too old, with what is needed', () => (version = '2.1.100'), { is: 'old', version: '2.1.100', needs: '2.1.259' }],
    ['there, and does not say its version', () => (version = null), { is: 'unreadable' }]
  ])('is %s: then nobody asks it about the sign-in', async (_n, given, claude) => {
    given()
    const check = await make()()
    expect([check.claude, check.signedIn]).toEqual([claude, 'later'])
    expect(calls.some((c) => c.args[0] === 'auth')).toBe(false)
  })

  it('is looked for anew only when that is asked for', async () => {
    found = null
    const look = make()
    expect((await look()).claude).toEqual({ is: 'missing' })
    found = BINARY
    expect((await look()).claude).toEqual({ is: 'missing' })
    expect((await look(true)).claude).toEqual({ is: 'found', version: '2.1.358' })
    // One that is too old has a version, and is looked at anew too.
    version = '2.1.100'
    expect((await look(true)).claude).toMatchObject({ is: 'old' })
    version = '2.1.358'
    expect((await look(true)).claude).toMatchObject({ is: 'found' })
  })
})

describe('the sign-in', () => {
  it('is the one word of the answer, and nothing else of it leaves', async () => {
    const check = await make()()
    expect(check).toEqual({ isMac: true, git: 'found', claude: { is: 'found', version: '2.1.358' }, signedIn: 'yes' })
    for (const secret of ['jane.doe', 'example.com', 'Example Works', 'claude.ai', '.claude']) expect(JSON.stringify(check)).not.toContain(secret)
  })

  it('that is missing makes the command end with 1, which is an answer', async () => {
    auth = { code: 1, out: JSON.stringify({ ...ANSWER, loggedIn: false }) }
    expect((await make()()).signedIn).toBe('no')
  })

  it.each<[string, Ran]>([
    ['no answer in time', { code: null, out: '' }],
    ['part of one in that time', { code: null, out: JSON.stringify(ANSWER) }],
    ['words', { code: 0, out: 'Logged in as jane.doe@example.com' }],
    ['another form', { code: 0, out: JSON.stringify({ ...ANSWER, loggedIn: 'yes' }) }],
    ['without the word', { code: 1, out: '{"error":"unknown command"}' }],
    ['no object', { code: 0, out: 'true' }]
  ])('could not be checked: %s', async (_n, answer) => {
    auth = answer
    expect((await make()()).signedIn).toBe('unknown')
  })

  it('is asked for in the environment of a session, without what belongs to another one, in a folder of the app', async () => {
    await make()()
    const { env, cwd } = calls.find((c) => c.args[0] === 'auth')!
    expect(cwd).toBe('/data/session-list')
    expect(env['PATH']!.split(':')).toEqual(expect.arrayContaining(['/usr/bin', '/Users/jane/.local/bin', '/opt/homebrew/bin']))
    for (const name of ['TD_TOKEN', 'TD_PORT', 'CLAUDE_CODE_SESSION_ID', 'TERM_PROGRAM']) expect(env).not.toHaveProperty(name)
  })
})

describe('a test run of the app', () => {
  it('starts neither of the two programs, as they would be the real ones of this Mac, and says that it could not check', async () => {
    expect(await make({ isHeld: true })()).toEqual({ isMac: true, git: 'unknown', claude: { is: 'found', version: '2.1.358' }, signedIn: 'unknown' })
    expect(calls).toEqual([])
  })
})

describe('what counts as all of it', () => {
  const all: SetupCheck = { isMac: true, git: 'found', claude: { is: 'found', version: '2.1.358' }, signedIn: 'yes' }
  it.each<[string, Partial<SetupCheck>, boolean, boolean]>([
    ['everything', {}, true, false],
    ['no git', { git: 'missing' }, false, true],
    ['no Claude Code', { claude: { is: 'missing' }, signedIn: 'later' }, false, true],
    ['not signed in', { signedIn: 'no' }, false, true],
    ['a sign-in that nobody could check: it is not known to be missing', { signedIn: 'unknown' }, false, false]
  ])('%s', (_n, over, isAll, isSomeMissing) => expect([isSetUp({ ...all, ...over }), isMissingSome({ ...all, ...over })]).toEqual([isAll, isSomeMissing]))

  it('the commands are those of the documents, each in one line', () => {
    expect(SETUP_COMMANDS).toEqual({ git: 'xcode-select --install', install: 'curl -fsSL https://claude.ai/install.sh | bash', update: 'claude update', signIn: 'claude auth login' })
  })
})

describe('what the window can ask for', () => {
  const setUp = () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const look = vi.fn<(again?: boolean) => Promise<SetupCheck>>(async () => ({}) as SetupCheck)
    const copy = vi.fn<(text: string) => Promise<void>>(async () => undefined)
    registerSetupIpc({ ipcMain: { handle: (channel, fn) => void handlers.set(channel, fn), on: () => undefined }, look, copy })
    return { look, copy, call: (channel: string, ...args: unknown[]) => Promise.resolve().then(() => handlers.get(channel)!(undefined, ...args)) }
  }

  it('a look, a new one, and one of the four commands on the clipboard, which it only names', async () => {
    const { look, copy, call } = setUp()
    await call(IPC.setupLook)
    await call(IPC.setupLook, true)
    expect(look.mock.calls).toEqual([[undefined], [true]])
    for (const name of ['git', 'install', 'update', 'signIn'] as const) await call(IPC.setupCopy, name)
    expect(copy.mock.calls.map(([text]) => text)).toEqual(Object.values(SETUP_COMMANDS))
    // Nothing was run for it.
    expect(calls).toEqual([])
  })

  it('and no words of its own', async () => {
    const { look, copy, call } = setUp()
    for (const bad of ['rm -rf ~', 'toString', '', undefined, { git: 1 }]) await expect(call(IPC.setupCopy, bad)).rejects.toThrow()
    await expect(call(IPC.setupLook, 'yes')).rejects.toThrow()
    expect([look.mock.calls, copy.mock.calls]).toEqual([[], []])
  })

  it('only in the app: a window of one ticket has no place for it', () => {
    const windows = { rowOf: (id: string) => id, holderOf: () => undefined, isResting: () => false, cameByItself: () => false, leavingFrom: () => undefined }
    for (const channel of [IPC.setupLook, IPC.setupCopy]) {
      expect(whyRefused({ ...windows, whose: () => ({ is: 'app' }) }, channel, 1, undefined)).toBeUndefined()
      expect(whyRefused({ ...windows, whose: () => ({ is: 'small', ticketId: 'A', face: 'ticket' }) }, channel, 2, undefined)).toBe('This is done in the main window.')
    }
  })
})
