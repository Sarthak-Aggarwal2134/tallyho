import { chmod, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { WatcherRun } from '@shared/ipc'
import { detectCapabilities, type Capabilities } from '../../src/main/claude/capabilities'
import { buildClaudeEnv } from '../../src/main/claude/args'
import { APP_TOOL } from '../../src/main/claude/prompts'
import { createToolHandlers } from '../../src/main/ipc'
import { startEventServer, type EventServer } from '../../src/main/server/eventServer'
import { LEFT_OUT, NO_MENTION, NO_PERMALINK } from '../../src/main/server/mcpTools'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { createCheckRunner, movesWindow, NOT_ASKED, ranOutside, UPDATE_FOR_SCOPE, UPDATE_FOR_WATCHER, WatcherUnsupportedError, type CheckOptions, type CheckRunner } from '../../src/main/watcher/runner'
import { isReadToolName } from '../../src/main/watcher/toolNames'
import { createWatcherState, type WatcherState } from '../../src/main/watcher/watcherState'
import { writingTools } from '../../src/main/watcher/writingTools'

const FAKE = join(__dirname, '../fake-claude/fake-claude-p.mjs')
const SLACK_SEARCH = 'mcp__claude_ai_Slack__slack_search_public_and_private'

const NOW = 1_800_000_000_000

let dir: string
let bin: string
let server: EventServer
let store: TicketStore
let runner: CheckRunner
let tools: ReturnType<typeof createToolHandlers>
let state: WatcherState
const registered: Array<[string, string]> = []
const revoked: string[] = []

function make(env: Record<string, string> = {}, over: { caps?: Capabilities; binary?: string | null; timeoutMs?: number } = {}): CheckRunner {
  runner = createCheckRunner({
    claudeBinary: async () => (over.binary === undefined ? bin : over.binary),
    caps: async () => over.caps ?? detectCapabilities('2.1.352'),
    server: {
      port: server.port,
      registerSession: (token, sessionId) => {
        registered.push([token, sessionId])
        server.registerSession(token, sessionId)
      },
      registerGuard: server.registerGuard,
      revokeSession: (token) => {
        revoked.push(token)
        server.revokeSession(token)
      }
    },
    pluginDir: join(dir, 'watcher-plugin'),
    promptFile: join(dir, 'prompts', 'watcher.md'),
    cwd: join(dir, 'watcher'),
    now: () => Date.now(),
    state,
    finishReports: (run, take) => tools.finishReports(run, take),
    env: { ...process.env, ...env },
    ...(over.timeoutMs !== undefined && { timeoutMs: over.timeoutMs })
  })
  return runner
}

const AFTER = 1_700_000_000
const check: CheckOptions = {
  scope: 'all',
  prompt: 'Check Slack now.',
  systemPrompt: 'You are a background watcher.',
  allowedTools: [SLACK_SEARCH, APP_TOOL('add_to_inbox'), APP_TOOL('sync_jira')],
  after: AFTER
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function until(what: string, probe: () => boolean | Promise<boolean>, ms = 20_000): Promise<void> {
  const t0 = Date.now()
  while (!(await probe())) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 25))
  }
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-runner-'))
  bin = join(dir, 'claude')
  // A real executable, so the runner's own spawn is what runs; "$@" keeps the empty --tools value.
  await writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`)
  await chmod(bin, 0o755)
  store = createTicketStore(join(dir, 'data'))
  registered.length = 0
  revoked.length = 0
  state = createWatcherState(join(dir, 'watcher-state.json'))
  tools = createToolHandlers({ store, isWatcherSession: (s) => runner.isRunSession(s), now: () => NOW, mentionIds: (s) => runner.mentionIds(s), apps: (s) => runner.apps(s) })
  server = await startEventServer({ onEvent: () => undefined, tools })
})
afterEach(async () => {
  await server.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

describe('one claude -p process per check (R21)', () => {
  it('passes exactly these arguments, with no stdin, in its own folder', async () => {
    const argvFile = join(dir, 'argv.json')
    make({ FAKE_P_ARGV_FILE: argvFile }, { caps: detectCapabilities('2.1.355') })
    const run = await runner.start(check)
    await run.done
    const seen = JSON.parse(await readFile(argvFile, 'utf8')) as { argv: string[]; cwd: string; hasToken: boolean; stdinIsTTY: boolean }
    expect(seen.argv).toEqual([
      '-p',
      'Check Slack now.',
      '--session-id',
      run.id,
      '--permission-mode',
      'dontAsk',
      '--tools',
      '',
      '--allowedTools',
      `${SLACK_SEARCH},${APP_TOOL('add_to_inbox')},${APP_TOOL('sync_jira')}`,
      '--disallowedTools',
      writingTools(check.allowedTools).filter((t) => t !== 'mcp__*__transitionJiraIssue').join(),
      '--plugin-dir',
      join(dir, 'watcher-plugin-guarded'),
      '--settings',
      '{"disableAllHooks":false,"env":{"CLAUDE_CODE_EFFORT_LEVEL":"medium"}}',
      '--append-system-prompt-file',
      join(dir, 'prompts', 'watcher.md'),
      '--output-format',
      'stream-json',
      '--verbose',
      '--no-session-persistence',
      '--model',
      'sonnet'
    ])
    expect(run.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(await realpath(seen.cwd)).toBe(await realpath(join(dir, 'watcher')))
    expect(seen.hasToken).toBe(true)
    expect(seen.stdinIsTTY).toBe(false)
    expect(await readFile(join(dir, 'prompts', 'watcher.md'), 'utf8')).toBe('You are a background watcher.')
  })

  it('its prompt file is for this user alone, also in place of one that an older version left open', async () => {
    make({})
    const umask = process.umask(0o022)
    try {
      const file = join(dir, 'prompts', 'watcher.md')
      const modeOf = async (path: string): Promise<string> => ((await stat(path)).mode & 0o777).toString(8)
      await (await runner.start(check)).done
      expect([await modeOf(file), await modeOf(join(dir, 'prompts'))]).toEqual(['600', '700'])
      await writeFile(file, 'old')
      await chmod(file, 0o644)
      await (await runner.start(check)).done
      expect([await modeOf(file), await readFile(file, 'utf8')]).toEqual(['600', 'You are a background watcher.'])
    } finally {
      process.umask(umask)
    }
  })

  it('waits for its connectors, unlike a ticket session: some were still loading when a check began', async () => {
    const argvFile = join(dir, 'argv.json')
    make({ FAKE_P_ARGV_FILE: argvFile, MCP_CONNECTION_NONBLOCKING: '1' })
    await (await runner.start(check)).done
    expect(JSON.parse(await readFile(argvFile, 'utf8'))).toMatchObject({ mcpWait: ['0', '30000'], noAdvisor: '1' })
    expect(buildClaudeEnv({}, { token: 't' })).not.toHaveProperty('MCP_CONNECT_TIMEOUT_MS')
  })

  // Claude copies in such a check, and a small model is for the calls alone.
  it('runs on Sonnet when Claude copies, whatever the settings name', async () => {
    const argvFile = join(dir, 'argv.json')
    make({ FAKE_P_ARGV_FILE: argvFile })
    await (await runner.start({ ...check, model: 'haiku' })).done
    const { argv } = JSON.parse(await readFile(argvFile, 'utf8')) as { argv: string[] }
    expect(argv.slice(-2)).toEqual(['--model', 'sonnet'])
  })

  it('a finished run: exit 0 and a success result; tool names in order and Slack and Jira counts', async () => {
    make({ FAKE_P_CALL: 'both' })
    const run = await runner.start(check)
    expect(runner.isRunSession(run.id)).toBe(true)
    const done = await run.done
    expect(done).toMatchObject({ id: run.id, outcome: 'success', slackItems: 1, jiraTickets: 2 })
    expect(done.tools).toEqual([SLACK_SEARCH, SLACK_SEARCH, SLACK_SEARCH, APP_TOOL('add_to_inbox'), APP_TOOL('sync_jira')])
    expect(done.result).toContain('Added to the inbox.')
    expect(done.result).toContain('Synced 2 Jira tickets')
    expect(done.error).toBeUndefined()
    expect(done.durationMs).toBeGreaterThanOrEqual(0)
  })

  it.each([
    ['is_error on a success result', { FAKE_P_RESULT: 'is_error' }, /API Error: 529 overloaded/],
    ['an error subtype', { FAKE_P_RESULT: 'error_during_execution' }, /error_during_execution.*tool crashed/],
    ['a non-zero exit with no result line, from the stderr tail', { FAKE_P_RESULT: 'none', FAKE_P_EXIT: '1', FAKE_P_STDERR: 'Not logged in. Run /login' }, /Not logged in/],
    ['a non-zero exit even after a success line', { FAKE_P_EXIT: '3' }, /exited with code 3/],
    ['exit 0 with no result line', { FAKE_P_RESULT: 'none' }, /no result/i]
  ])('fails on %s', async (_name, env, error) => {
    make(env)
    const done = await (await runner.start(check)).done
    expect(done.outcome).toBe('failed')
    expect(done.error).toMatch(error)
  })

  const READ_WORDING = (tool: string): string =>
    `Claude Code tried ${tool}, which isn't in the watcher's allowed tools. If it only reads, you can add it in Settings → Watcher tools.`
  const OTHER_WORDING = (tool: string): string =>
    `Claude Code tried ${tool}, which isn't allowed. Only add tools that read; never tools that send, post, edit or delete.`

  it('a read-shaped tool denied while the check succeeded: ok-with-denials with the allow-it wording, each tool once (I6)', async () => {
    const thread = 'mcp__claude_ai_Slack__slack_read_thread'
    const channel = 'mcp__claude_ai_Slack__slack_read_channel'
    make({ FAKE_P_CALL: 'inbox', FAKE_P_DENY: `${channel},${thread},${channel}` })
    const done = await (await runner.start(check)).done
    expect(done.outcome).toBe('ok-with-denials')
    expect(done.denied).toEqual([channel, thread])
    expect(done.error).toBeUndefined()
    expect(done.warning).toBe(`${READ_WORDING(channel)} ${READ_WORDING(thread)}`)
  })

  it('a read tool under another connector name is the same outcome, whatever its name (I6)', async () => {
    const other = 'mcp__plugin_atlassian_atlassian__searchJiraIssuesUsingJql'
    make({ FAKE_P_DENY: other })
    const done = await (await runner.start(check)).done
    expect(done.outcome).toBe('ok-with-denials')
    expect(done.warning).toBe(READ_WORDING(other))
  })

  it('a write-shaped tool denied while the check succeeded: the same outcome, with the never-send wording (I6)', async () => {
    make({ FAKE_P_CALL: 'inbox', FAKE_P_DENY: 'Bash,mcp__claude_ai_Slack__slack_send_message_draft' })
    const done = await (await runner.start(check)).done
    expect(done.outcome).toBe('ok-with-denials')
    expect(done.denied).toEqual(['Bash', 'mcp__claude_ai_Slack__slack_send_message_draft'])
    expect(done.error).toBeUndefined()
    expect(done.warning).toBe(`${OTHER_WORDING('Bash')} ${OTHER_WORDING('mcp__claude_ai_Slack__slack_send_message_draft')}`)
    expect(done.slackItems).toBe(1)
  })

  it('a read and a write tool denied together while the check succeeded: each gets its own wording (I6)', async () => {
    const channel = 'mcp__claude_ai_Slack__slack_read_channel'
    const edit = 'mcp__claude_ai_Atlassian__editJiraIssue'
    make({ FAKE_P_DENY: `${channel},${edit}` })
    const done = await (await runner.start(check)).done
    expect(done.outcome).toBe('ok-with-denials')
    expect(done.warning).toBe(`${READ_WORDING(channel)} ${OTHER_WORDING(edit)}`)
  })

  it('an allowed tool that is denied still fails the run, even when the report tool succeeded (I6)', async () => {
    make({ FAKE_P_CALL: 'inbox', FAKE_P_DENY: SLACK_SEARCH })
    const done = await (await runner.start(check)).done
    expect(done.outcome).toBe('failed')
    expect(done.warning).toBeUndefined()
    expect(done.error).toContain(SLACK_SEARCH)
  })

  it('a write tool denied while a report tool failed is a failed run (I6)', async () => {
    make({ FAKE_P_CALL: 'inbox', FAKE_P_TOOL_ERROR: '1', FAKE_P_DENY: 'mcp__claude_ai_Slack__slack_send_message' })
    const done = await (await runner.start(check)).done
    expect(done.outcome).toBe('failed')
    expect(done.error).toContain("isn't allowed to use (mcp__claude_ai_Slack__slack_send_message)")
  })

  it('a read tool denied in a run that did not succeed is still a failed run with the allow-it advice (I6)', async () => {
    const thread = 'mcp__claude_ai_Slack__slack_read_thread'
    make({ FAKE_P_CALL: 'inbox', FAKE_P_TOOL_ERROR: '1', FAKE_P_DENY: `${SLACK_SEARCH},${thread}` })
    const done = await (await runner.start(check)).done
    expect(done.outcome).toBe('failed')
    expect(done.denied).toEqual([SLACK_SEARCH, thread])
    expect(done.error).toBe(`Watcher couldn't use ${SLACK_SEARCH}, ${thread}. If they only read, allow them in Settings → Watcher tools`)
  })

  it('a read and a write tool denied in a failed run: the failure message says both (I6)', async () => {
    make({ FAKE_P_CALL: 'inbox', FAKE_P_TOOL_ERROR: '1', FAKE_P_DENY: `${SLACK_SEARCH},mcp__claude_ai_Atlassian__editJiraIssue` })
    const done = await (await runner.start(check)).done
    expect(done.outcome).toBe('failed')
    expect(done.error).toBe(
      `Watcher couldn't use ${SLACK_SEARCH}. If it only reads, allow it in Settings → Watcher tools. It also tried mcp__claude_ai_Atlassian__editJiraIssue, which it isn't allowed to use; nothing was run.`
    )
  })

  it('reads which connectors Claude Code shows from the init line (I6)', async () => {
    make()
    expect((await (await runner.start(check)).done).connectors).toEqual({ slack: true, jira: false })
    make({ FAKE_P_INIT_TOOLS: `${APP_TOOL('add_to_inbox')},${APP_TOOL('sync_jira')}` })
    expect((await (await runner.start(check)).done).connectors).toEqual({ slack: false, jira: false })
    const jira = 'mcp__plugin_atlassian_atlassian__getJiraIssue'
    make({ FAKE_P_INIT_TOOLS: `${jira},${SLACK_SEARCH}` })
    expect((await (await runner.start({ ...check, allowedTools: [...check.allowedTools, jira] })).done).connectors).toEqual({ slack: true, jira: true })
  })

  it('no denials: the record has no denied list', async () => {
    make()
    const done = await (await runner.start(check)).done
    expect(done.outcome).toBe('success')
    expect(done.denied).toBeUndefined()
  })

  it('after 10 minutes (here 2 s) kills the whole process group and fails as a timeout', { timeout: 20_000 }, async () => {
    const pidFile = join(dir, 'grandchild.pid')
    make({ FAKE_P_SLOW: '1', FAKE_P_PIDFILE: pidFile }, { timeoutMs: 2000 })
    const run = await runner.start(check)
    await until('the grandchild to start', () => readFile(pidFile, 'utf8').then((s) => s.length > 0, () => false))
    const grandchild = Number(await readFile(pidFile, 'utf8'))
    expect(alive(grandchild)).toBe(true)
    const done = await run.done
    expect(done.outcome).toBe('timeout')
    expect(done.error).toMatch(/10 minutes/)
    await until('the grandchild to die', () => !alive(grandchild))
    expect(runner.isRunSession(run.id)).toBe(false)
  })

  it('cancel() kills the process group and settles as cancelled', { timeout: 20_000 }, async () => {
    const pidFile = join(dir, 'grandchild.pid')
    make({ FAKE_P_SLOW: '1', FAKE_P_PIDFILE: pidFile })
    const run = await runner.start(check)
    await until('the grandchild to start', () => readFile(pidFile, 'utf8').then((s) => s.length > 0, () => false))
    const grandchild = Number(await readFile(pidFile, 'utf8'))
    run.cancel()
    expect((await run.done).outcome).toBe('cancelled')
    await until('the grandchild to die', () => !alive(grandchild))
  })

  it('refuses to start without dontAsk or --tools support, or below the floor, and spawns nothing', async () => {
    const argvFile = join(dir, 'argv.json')
    for (const caps of [
      { ...detectCapabilities('2.1.352'), permissionModeDontAsk: false },
      { ...detectCapabilities('2.1.352'), toolsFlag: false },
      detectCapabilities('2.1.100')
    ]) {
      make({ FAKE_P_ARGV_FILE: argvFile }, { caps })
      const err = await runner.start(check).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(WatcherUnsupportedError)
    }
    make({}, { caps: { ...detectCapabilities('2.1.352'), permissionModeDontAsk: false } })
    await expect(runner.start(check)).rejects.toThrow(UPDATE_FOR_WATCHER)
    await expect(readFile(argvFile, 'utf8')).rejects.toThrow()
    expect(registered).toEqual([])
  })

  it('says Claude Code is not installed when there is no binary', async () => {
    make({}, { binary: null })
    await expect(runner.start(check)).rejects.toThrow('Claude Code is not installed')
  })
})

/** A `claude` that prints exactly these stream-json lines and exits 0. */
async function runWith(lines: unknown[], over: Partial<CheckOptions> = {}): Promise<WatcherRun> {
  const script = join(dir, 'lines.mjs')
  await writeFile(script, `for (const l of ${JSON.stringify(lines)}) process.stdout.write(JSON.stringify(l) + '\\n')\n`)
  await writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`)
  return (await make().start({ ...check, ...over })).done
}
const init = (over: Record<string, unknown> = {}) => ({ type: 'system', subtype: 'init', tools: [SLACK_SEARCH], ...over })
const call = (id: string, name: string, input: unknown = {}, turn?: string) => ({ type: 'assistant', message: { ...(turn && { id: turn }), content: [{ type: 'tool_use', id, name, input }] } })
const answer = (id: string, isError = false, content: unknown = 'x') => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content }] } })
const result = (denied: string[] = []) => ({ type: 'result', subtype: 'success', is_error: false, result: 'Done.', permission_denials: denied.map((tool_name) => ({ tool_name })) })
const MENTION = { after: String(AFTER), keywords: ['<@U0123ABCD>'] }
const search = (id: string, input: unknown, tool = SLACK_SEARCH) => [call(id, tool, input), answer(id)]
const OTHERS = [...search('s2', { after: String(AFTER), filters: 'to:me' }), ...search('s3', { after: String(AFTER), filters: 'from:me' })]
/** The three searches of a check that read Slack. */
const SEARCHED = [...search('s1', MENTION), ...OTHERS]

describe('whether a check read Slack', () => {
  const OTHER_SEARCH = 'mcp__plugin_slack_slack__slack_search_public'
  const READ_THREAD = 'mcp__claude_ai_Slack__slack_read_thread'
  it.each<[string, unknown[], boolean]>([
    ['the three searches', [...SEARCHED, result()], true],
    ['no tool at all', [result()], false],
    ['one search of three', [...search('s1', MENTION), result()], false],
    ['the same input to other tools', [call('1', 'mcp__claude_ai_Slack__slack_search_users', MENTION), answer('1'), ...OTHERS, result()], false],
    ['a search that never came back', [call('s1', SLACK_SEARCH, MENTION), ...OTHERS, result()], false],
    ['a refused search that an allowed one replaced', [call('0', OTHER_SEARCH, MENTION), answer('0', true, 'not allowed'), ...SEARCHED, result([OTHER_SEARCH])], true],
    ['a refused search that nothing replaced', [call('s1', OTHER_SEARCH, MENTION), answer('s1', true, 'not allowed'), ...OTHERS, result([OTHER_SEARCH])], false],
    ['a thread that could not be read, beside the searches', [...SEARCHED, call('t', READ_THREAD), answer('t', true), result()], true]
  ])('%s', async (_n, lines, read) => {
    expect((await runWith([init(), ...lines])).slackRead).toBe(read)
  })

  it('a failed search says why, and one that was repeated with success does not', async () => {
    const failed = await runWith([init(), call('s1', SLACK_SEARCH, MENTION), answer('s1', true, [{ type: 'text', text: 'ratelimited' }]), ...OTHERS, result()])
    expect(failed).toMatchObject({ outcome: 'success', slackRead: false, slackError: 'ratelimited' })
    const repeated = await runWith([init(), call('s0', SLACK_SEARCH, MENTION), answer('s0', true, 'ratelimited'), ...SEARCHED, result()])
    expect(repeated.slackRead).toBe(true)
    expect(repeated).not.toHaveProperty('slackError')
  })

  it('a check that looks for a group needs a search for it', async () => {
    const group = search('g', { after: String(AFTER), keywords: ['S0123ABCD'] })
    expect((await runWith([init(), ...SEARCHED, result()], { groups: ['S0123ABCD'] })).slackRead).toBe(false)
    expect((await runWith([init(), ...SEARCHED, ...group, result()], { groups: ['S0123ABCD'] })).slackRead).toBe(true)
  })

  it('a refused search is told once, by the warning', async () => {
    const OTHER = 'mcp__plugin_slack_slack__slack_search_public'
    const run = await runWith([init(), call('s1', OTHER, MENTION), answer('s1', true, 'Claude requested permissions'), ...OTHERS, result([OTHER])])
    expect(run).toMatchObject({ outcome: 'ok-with-denials', slackRead: false, warning: expect.stringContaining(OTHER) })
    expect(run).not.toHaveProperty('slackError')
  })

  it('says whether the one look back was made, when it was asked for', async () => {
    const back = search('d', { after: '1699000000', filters: 'from:me', channel_types: 'im' })
    expect(await runWith([init(), ...SEARCHED, ...back, result()], { lookBack: 1_699_000_000 })).toMatchObject({ slackRead: true, lookedBack: true })
    expect(await runWith([init(), ...SEARCHED, result()], { lookBack: 1_699_000_000 })).not.toHaveProperty('lookedBack')
  })

  it('an older day counts only with a search for the answers in each conversation that it reported', async () => {
    const answersAfter = AFTER + 86_400
    const report = (id: string, link: string) => [call(id, APP_TOOL('add_to_inbox'), { permalink: link }), answer(id)]
    const answers = (id: string, channel: string) => search(id, { after: String(answersAfter), filters: `from:me in:<#${channel}>`, channel_types: 'im', sort: 'timestamp', sort_dir: 'asc' })
    const reports = [...report('r1', 'https://x.slack.com/archives/D0123ABCD/p1700000000000100'), ...report('r2', 'D0999WXYZ/1700000000.000100'), ...report('r3', 'https://x.slack.com/archives/C0123ABCD/p1700000000000100')]
    const both = [...answers('a1', 'D0123ABCD'), ...answers('a2', 'D0999WXYZ')]
    expect(await runWith([init(), ...SEARCHED, ...both, ...reports, result()], { answersAfter })).toMatchObject({ outcome: 'success', slackRead: true })
    expect(await runWith([init(), ...SEARCHED, ...answers('a1', 'D0123ABCD'), ...reports, result()], { answersAfter })).toMatchObject({ outcome: 'success', slackRead: false })
    // Whether that is all that is missing.
    expect(await runWith([init(), ...SEARCHED, ...reports, result()], { answersAfter })).toMatchObject({ slackRead: false, lacksAnswers: true })
    expect(await runWith([init(), ...OTHERS, ...reports, result()], { answersAfter })).not.toHaveProperty('lacksAnswers')
    expect(await runWith([init(), ...SEARCHED, ...both, ...reports, result()], { answersAfter })).not.toHaveProperty('lacksAnswers')
    // The last try counts without them, and says so.
    const last = await runWith([init(), ...SEARCHED, ...reports, result()], { answersAfter, mayLackAnswers: true })
    expect(last).toMatchObject({ outcome: 'success', slackRead: true, warning: 'This check did not look for your answers since that day, so a ticket of it may wait although you have answered' })
    expect((await runWith([init(), ...OTHERS, ...reports, result()], { answersAfter, mayLackAnswers: true })).slackRead).toBe(false)
    // No other check needs them.
    expect((await runWith([init(), ...SEARCHED, ...reports, result()])).slackRead).toBe(true)
  })

  it('a report\'s error with a full stop reads well before what was refused', async () => {
    const run = await runWith([init(), ...SEARCHED, call('2', APP_TOOL('add_to_inbox')), answer('2', true, 'The disk is full.'), result(['Bash'])])
    expect(run.error).toMatch(/^The app could not take a report: The disk is full\. Watcher tried/)
  })

  it('is said of every run, a failed one too', async () => {
    make({ FAKE_P_RESULT: 'is_error' })
    expect(await (await runner.start(check)).done).toMatchObject({ outcome: 'failed', slackRead: true })
  })
})

describe('who the user is, from the keyword of the search for mentions', () => {
  const OTHER = { after: String(AFTER), keywords: ['<@U0999WXYZ>'] }
  const saved = async (): Promise<string | undefined> => (await state.read()).user

  it('is kept, also when the check failed later', async () => {
    await runWith([init(), ...SEARCHED, { ...result(), is_error: true }])
    expect(await saved()).toBe('U0123ABCD')
  })

  it('a check that looked for somebody else only has not read Slack, and changes nothing; the second one in a row does', async () => {
    await runWith([init(), ...SEARCHED, result()])
    const other = [init(), ...search('s1', OTHER), ...OTHERS, result()]
    expect(await runWith(other)).toMatchObject({ outcome: 'success', slackRead: false })
    expect(await saved()).toBe('U0123ABCD')
    expect(await runWith(other)).toMatchObject({ outcome: 'success', slackRead: true })
    expect(await saved()).toBe('U0999WXYZ')
  })

  it('a check that searched for two people says nothing of it: a message may have asked for one of them', async () => {
    await runWith([init(), ...SEARCHED, result()])
    await runWith([init(), ...search('s0', OTHER), ...SEARCHED, result()])
    expect(await saved()).toBe('U0123ABCD')
  })

  it('serves the ids of a run while it runs: the saved one beside those it searched for, and the groups it was given', async () => {
    make({ FAKE_P_SLOW: '1', FAKE_P_NO_SEARCH: '1' })
    const run = await runner.start({ ...check, groups: ['S0123ABCD'] })
    expect(runner.mentionIds(run.id)).toEqual({ users: [], groups: ['S0123ABCD'] })
    run.cancel()
    await run.done
    await state.saw({ tools: [], users: ['U0777AAAA'] })
    const next = await runner.start(check)
    expect(runner.mentionIds(next.id)).toEqual({ users: ['U0777AAAA'], groups: [] })
    next.cancel()
    await next.done
    expect(runner.mentionIds(next.id)).toEqual({ users: [], groups: [] })
  })

  it('a mention of the user is one also in a check that looked for somebody else', async () => {
    await state.saw({ tools: [], users: ['U0777AAAA'] })
    const text = 'look <@U0777AAAA|jane.doe>'
    const report = { channel: 'x', author: 'maya', permalink: 'https://example.slack.com/archives/C0123ABCD/p1700000001000100', text, messages: [{ ts: '1700000001.000100', author: 'maya', text }] }
    make({ FAKE_P_REPORTS: JSON.stringify([report]) })
    expect(await (await runner.start(check)).done).toMatchObject({ slackItems: 1, slackRead: false })
    expect((await store.list())[0]?.slack?.messages?.[0]).toMatchObject({ mentionsMe: true })
  })
})

describe('a thread that does not mention the user', () => {
  const item = (n: number, text: string, over: Record<string, unknown> = {}) => ({
    channel: 'payments',
    author: 'maya',
    permalink: `https://example.slack.com/archives/C0123ABCD/p170000000${n}000100`,
    text,
    messages: [{ ts: `170000000${n}.000100`, author: 'maya', text, ...over }]
  })
  async function reported(...reports: unknown[]): Promise<WatcherRun> {
    make({ FAKE_P_REPORTS: JSON.stringify(reports) })
    return (await runner.start(check)).done
  }

  it('is sent back once and then left out, counted on the run, and no failure: the mention searched for in the same run decides', async () => {
    const similar = item(1, 'who is on call today?')
    const run = await reported(similar, similar, item(2, 'nothing for you'), item(3, 'please look <@U0123ABCD|jane.doe>'))
    expect(run).toMatchObject({ outcome: 'success', slackRead: true, slackItems: 1, leftOut: 2 })
    expect(run).not.toHaveProperty('error')
    expect(run.result).toContain(NO_MENTION)
    expect((await store.list()).map((t) => t.description)).toEqual(['please look <@U0123ABCD|jane.doe>'])
  })

  it('nor is one with nothing but thanks counted among what was brought, as no ticket comes of it', async () => {
    const run = await reported(item(1, 'Thank you <@U0123ABCD|jane.doe>!'), item(3, 'please look <@U0123ABCD|jane.doe>'))
    expect(run).toMatchObject({ outcome: 'success', slackRead: true, slackItems: 1 })
    expect(run).not.toHaveProperty('leftOut')
    expect((await store.list()).map((t) => t.description)).toEqual(['please look <@U0123ABCD|jane.doe>'])
  })

  it('one that comes again with its mention is taken, and not counted', async () => {
    const run = await reported(item(1, 'look'), item(1, 'look', { mentionsMe: true }))
    expect(run).toMatchObject({ outcome: 'success', slackItems: 1 })
    expect(run).not.toHaveProperty('leftOut')
  })
})

describe('the connectors of a check: there, still loading, signed out, or not there', () => {
  const servers = (...list: [string, string][]) => list.map(([name, status]) => ({ name, status }))
  const JIRA = 'mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql'
  it.each<[string, Record<string, unknown>, WatcherRun['connectors']]>([
    ['its search is there', { mcp_servers: servers(['claude.ai Slack', 'connected']) }, { slack: true, jira: false }],
    // Claude Code can take the tools from its cache and connect later.
    ['its search is there while it connects', { mcp_servers: servers(['claude.ai Slack', 'pending']) }, { slack: true, jira: false }],
    ['tools, but no search', { tools: ['mcp__claude_ai_Slack__slack_read_thread', JIRA] }, { slack: false, jira: true }],
    ['both still loading', { tools: [], mcp_servers: servers(['claude.ai Slack', 'pending'], ['plugin:atlassian:atlassian', 'pending']) }, { slack: false, jira: false, loading: ['slack', 'jira'] }],
    ['one of two still loading', { tools: [], mcp_servers: servers(['plugin:slack:slack', 'failed'], ['claude.ai Slack', 'pending']) }, { slack: false, jira: false, loading: ['slack'] }],
    ['signed out', { tools: [], mcp_servers: servers(['claude.ai Slack', 'needs-auth'], ['Jira', 'needs-auth']) }, { slack: false, jira: false, signedOut: ['slack', 'jira'] }],
    ['one of two signed out', { mcp_servers: servers(['plugin:slack:slack', 'needs-auth'], ['claude.ai Slack', 'connected']) }, { slack: true, jira: false }],
    ['failed or turned off', { tools: [], mcp_servers: servers(['Jira', 'failed'], ['slack 2', 'disabled']) }, { slack: false, jira: false }],
    ['another server still loading', { tools: [], mcp_servers: servers(['plugin:tallyho:tallyho', 'pending'], ['github', 'pending']) }, { slack: false, jira: false }],
    ['a server list that is no list', { tools: [], mcp_servers: 'none' }, { slack: false, jira: false }],
    ['an odd entry among good ones', { tools: [], mcp_servers: [null, { name: 5 }, 'x', ...servers(['claude.ai Slack', 'pending'])] }, { slack: false, jira: false, loading: ['slack'] }]
  ])('%s', async (_n, over, connectors) => {
    expect((await runWith([init(over), result()], { allowedTools: [...check.allowedTools, JIRA] })).connectors).toEqual(connectors)
  })

  it('a Slack search under another name is named, also in the next check, which does not load it any more', async () => {
    const other = 'mcp__plugin_slack_slack__slack_search_public_and_private'
    const connected = { mcp_servers: servers(['plugin:slack:slack', 'connected']) }
    // Not the first one: that sees no direct messages.
    const tools = ['mcp__plugin_slack_slack__slack_search_public', other, 'mcp__plugin_slack_slack__slack_send_message']
    const seen = await runWith([init({ tools, ...connected }), result()])
    expect(seen.connectors).toEqual({ slack: false, jira: false, notAllowed: other })
    expect((await runWith([init({ tools: [], ...connected }), result()])).connectors).toEqual({ slack: false, jira: false, notAllowed: other })
    // With the tool that reads its threads, which the user has to allow too.
    const thread = 'mcp__plugin_slack_slack__slack_read_thread'
    const both = await runWith([init({ tools: [...tools, thread, 'mcp__claude_ai_Slack__slack_read_thread'], ...connected }), result()])
    expect(both.connectors).toEqual({ slack: false, jira: false, notAllowed: other, notAllowedThread: thread })
    expect((await runWith([init({ tools: [], ...connected }), result()])).connectors).toEqual({ slack: false, jira: false, notAllowed: other, notAllowedThread: thread })
    // Gone, and not only out of the context.
    expect((await runWith([init({ tools: [] }), result()])).connectors).toEqual({ slack: false, jira: false })
  })
})

describe('which Slack search is named when the allowed one is not there', () => {
  const NEW = 'mcp__plugin_slack_slack__slack_search_public_and_private'
  const PUBLIC = 'mcp__claude_ai_Slack__slack_search_public'
  const connected = (name: string) => ({ mcp_servers: [{ name, status: 'connected' }] })
  const connectorsOf = async (over: Record<string, unknown>, allowedTools = check.allowedTools) => (await runWith([init(over), result()], { allowedTools })).connectors

  it('one of a server that is connected now: after a renamed connector the old names are still known', async () => {
    const gone = 'mcp__claude_ai_Slack_old__slack_search_public_and_private'
    await runWith([init({ tools: [gone] }), result()])
    await runWith([init({ tools: [NEW] }), result()])
    expect(await connectorsOf({ tools: [], ...connected('plugin:slack:slack') })).toMatchObject({ slack: false, notAllowed: NEW })
    expect(await connectorsOf({ tools: [], ...connected('claude.ai Slack old') })).toMatchObject({ slack: false, notAllowed: gone })
    expect(await connectorsOf({ tools: [], ...connected('slack of a friend') })).toEqual({ slack: false, jira: false })
  })

  it('with only a public search allowed Slack is not there: the better one is named, or what is missing', async () => {
    const allowed = [PUBLIC, APP_TOOL('add_to_inbox')]
    expect(await connectorsOf({ tools: [PUBLIC], ...connected('claude.ai Slack') }, allowed)).toEqual({ slack: false, jira: false, publicOnly: PUBLIC })
    expect(await connectorsOf({ tools: [PUBLIC, SLACK_SEARCH], ...connected('claude.ai Slack') }, allowed)).toEqual({ slack: false, jira: false, notAllowed: SLACK_SEARCH })
  })

  it('a public search that is not allowed is never recommended', async () => {
    expect(await connectorsOf({ tools: [PUBLIC], ...connected('claude.ai Slack') })).toEqual({ slack: false, jira: false })
  })
})

describe('a check loads only the tools it needs', () => {
  const THREAD = 'mcp__claude_ai_Slack__slack_read_thread'
  const DRIVE = 'mcp__claude_ai_Drive__search_files'
  const SEND = 'mcp__claude_ai_Mail__send_message'
  const UPDATE = APP_TOOL('update_summary')
  /** What the next check may not use, as Claude Code is told, but for the writing tools that each check names. */
  async function disallowed(over: Partial<CheckOptions> = {}): Promise<string[]> {
    const argvFile = join(dir, 'argv.json')
    await writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`)
    make({ FAKE_P_ARGV_FILE: argvFile }, { caps: detectCapabilities('2.1.355') })
    await (await runner.start({ ...check, ...over })).done
    const { argv } = JSON.parse(await readFile(argvFile, 'utf8')) as { argv: string[] }
    expect(argv[argv.indexOf('--tools') + 1]).toBe('')
    const always = writingTools(check.allowedTools)
    return argv[argv.indexOf('--disallowedTools') + 1]!.split(',').filter((t) => !always.includes(t))
  }

  it('the first one ever cannot know them; the next ones leave out every other tool that Claude Code showed', async () => {
    expect(await disallowed()).toEqual([])
    await runWith([init({ tools: ['Bash', SLACK_SEARCH, THREAD, DRIVE, SEND, UPDATE, APP_TOOL('add_to_inbox')] }), result()])
    expect(await disallowed()).toEqual([THREAD, DRIVE, SEND])
    // They are not in that check's init line, and are not forgotten for it. Another app start reads them from the file.
    state = createWatcherState(join(dir, 'watcher-state.json'))
    expect(await disallowed()).toEqual([THREAD, DRIVE, SEND])
  })

  it('a tool that was allowed since is not refused any more: a refusal wins over an allowance', async () => {
    await runWith([init({ tools: [THREAD, DRIVE] }), result()])
    expect(await disallowed({ allowedTools: [...check.allowedTools, THREAD] })).toEqual([DRIVE])
    expect((await disallowed()).sort()).toEqual([DRIVE, THREAD])
  })

  it('keeps the names also of a check that failed, and passes nothing that is no name of an MCP tool', async () => {
    const odd = ['mcp__x__a b', 'mcp__x__a,b', '--dangerously-skip-permissions', 'mcp__x', `mcp__x__${'y'.repeat(300)}`]
    await runWith([init({ tools: [DRIVE, ...odd] }), { ...result(), is_error: true }])
    expect(await disallowed()).toEqual([DRIVE])
    await writeFile(join(dir, 'watcher-state.json'), JSON.stringify({ tools: [SEND, ...odd, 5] }))
    state = createWatcherState(join(dir, 'watcher-state.json'))
    expect(await disallowed()).toEqual([SEND])
  })

  it('a damaged file means that none is known', async () => {
    await writeFile(join(dir, 'watcher-state.json'), '{"tools":[')
    expect(await disallowed()).toEqual([])
  })
})

describe('a report that did not reach the app (audit B1)', () => {
  const INBOX = APP_TOOL('add_to_inbox')
  const SYNC = APP_TOOL('sync_jira')
  const BAD_INPUT = 'MCP error -32602: Input validation error: Invalid arguments for tool add_to_inbox'

  it.each([
    ['as text', 'tickets/slack-x/ticket.json is damaged'],
    ['as blocks', [{ type: 'text', text: 'tickets/slack-x/ticket.json is damaged' }]]
  ])('add_to_inbox came back as an error (%s): the check failed, whatever follows, and says why', async (_n, content) => {
    const run = await runWith([init(), ...SEARCHED, call('2', INBOX), answer('2', true, content), call('3', INBOX), answer('3'), result()])
    expect(run).toMatchObject({ outcome: 'failed', error: 'The app could not take a report: tickets/slack-x/ticket.json is damaged', slackRead: true, reportFailed: true })
    expect(run.denied).toBeUndefined()
  })

  const LINK = 'https://example.slack.com/archives/C0123ABCD/p1700000001000100'
  const TS = '1700000001.000100'
  /** An input that has something wrong with it, and names its thread in one way or another. */
  const bad = (id: string, input: unknown) => [call(id, INBOX, input), answer(id, true, BAD_INPUT)]
  const taken = (id: string, input: unknown) => [call(id, INBOX, input), answer(id)]
  it.each<[string, unknown[], string]>([
    ['the same link', [...bad('2', { permalink: LINK }), ...taken('3', { permalink: LINK })], 'success'],
    ['a message with the time that the link has', [...bad('2', { permalink: LINK }), ...taken('3', { permalink: 'x', messages: [{ ts: TS }] })], 'success'],
    ['the messages, which were a text the first time', [...bad('2', { messages: `[{"ts":"${TS}"}]` }), ...taken('3', { messages: [{ ts: TS }] })], 'success'],
    ['the second try', [...bad('2', { permalink: LINK }), ...bad('3', { permalink: LINK }), ...taken('4', { permalink: LINK })], 'success'],
    ['Claude Code itself refused it', [call('2', INBOX, { permalink: LINK }), answer('2', true, `<tool_use_error>InputValidationError: ${INBOX} failed`), ...taken('3', { permalink: LINK })], 'success'],
    ['it was never corrected', bad('2', { permalink: LINK }), 'failed'],
    ['only another thread came later', [...bad('2', { permalink: LINK }), ...taken('3', { permalink: LINK.replace('1000100', '2000100') })], 'failed'],
    // The app has read this one too, and only made no ticket of it.
    ['it came again without a mention', [...bad('2', { permalink: LINK }), call('3', INBOX, { permalink: LINK }), answer('3', true, NO_MENTION)], 'success'],
    ['it was left out', [...bad('2', { permalink: LINK }), call('3', INBOX, { permalink: LINK }), answer('3', false, LEFT_OUT)], 'success'],
    ['it came again without a link', [...bad('2', { messages: [{ ts: TS }] }), call('3', INBOX, { messages: [{ ts: TS }] }), answer('3', true, NO_PERMALINK)], 'failed'],
    ['one of two was corrected', [...bad('2', { permalink: LINK }), ...bad('3', { messages: [{ ts: '1700000009.000100' }] }), ...taken('4', { permalink: LINK })], 'failed'],
    ['it was taken before, and more of it was not', [...taken('2', { permalink: LINK }), ...bad('3', { permalink: LINK })], 'failed'],
    ['nothing says which thread it was', [...bad('2', { channel: 'x' }), ...taken('3', { permalink: LINK })], 'failed']
  ])('an input that add_to_inbox does not take is good again once its thread is taken: %s', async (_n, lines, outcome) => {
    const run = await runWith([init(), ...SEARCHED, ...lines, result()])
    expect(run.outcome).toBe(outcome)
    if (outcome === 'failed') expect(run.error).toMatch(/^The app could not take a report: .*[Ii]nput ?[Vv]alidation/)
  })

  it('the words of such an error are those of the app\'s own server', async () => {
    make({ FAKE_P_REPORTS: JSON.stringify([{ permalink: LINK }]) })
    const run = await (await runner.start(check)).done
    expect(run).toMatchObject({ outcome: 'failed', error: expect.stringMatching(/Input validation error/) })
    make({ FAKE_P_REPORTS: JSON.stringify([{ permalink: LINK }, { channel: 'payments', author: 'maya', text: '<@U0123ABCD> refunds fail', permalink: LINK }]) })
    expect(await (await runner.start(check)).done).toMatchObject({ outcome: 'success' })
  })

  it.each<[string, unknown[], string, boolean]>([
    ['failed', [call('2', SYNC), answer('2', true, 'EACCES')], 'failed', false],
    ['worked at the second try', [call('2', SYNC), answer('2', true, 'EACCES'), call('3', SYNC), answer('3')], 'success', true],
    ['failed at the second try', [call('2', SYNC), answer('2'), call('3', SYNC), answer('3', true, 'EACCES')], 'failed', false],
    ['never ran', [], 'success', false]
  ])('sync_jira: the last call decides, here one that %s', async (_n, lines, outcome, synced) => {
    const run = await runWith([init(), ...SEARCHED, ...lines, result()])
    expect(run.outcome).toBe(outcome)
    expect(run.jiraSynced === true).toBe(synced)
    if (outcome === 'failed') expect(run.error).toBe('The app could not take a report: EACCES')
  })

  it('a refused tool that does no harm never hides it: the report\'s error comes first', async () => {
    const run = await runWith([init(), ...SEARCHED, call('2', INBOX), answer('2', true, 'disk full'), result(['mcp__claude_ai_Slack__slack_send_message'])])
    expect(run).toMatchObject({ outcome: 'failed', reportFailed: true })
    expect(run.error).toMatch(/^The app could not take a report: disk full\. Watcher tried a tool it isn't allowed to use/)
  })

  it('a tool of the app that this check was not given is a refused tool, not a failed report', async () => {
    const run = await runWith([init(), ...SEARCHED, call('2', SYNC), answer('2', true), result([SYNC])], { allowedTools: [SLACK_SEARCH, INBOX] })
    expect(run).toMatchObject({ outcome: 'ok-with-denials', denied: [SYNC] })
    expect(run).not.toHaveProperty('reportFailed')
  })

  describe('one without a usable link is sent back once per run', () => {
    const tsOf = (n: number): string => `170000000${n}.000100`
    const link = (n: number): string => `https://example.slack.com/archives/C0123ABCD/p170000000${n}000100`
    const item = (n: number, permalink = link(n)) => ({
      channel: 'payments',
      author: 'maya',
      permalink,
      threadTs: tsOf(n),
      text: `refund ${n} fails`,
      messages: [{ ts: tsOf(n), author: 'maya', text: `refund ${n} fails`, mentionsMe: true }]
    })
    const asked = async (): Promise<Array<string | undefined>> => (await store.list()).map((t) => t.description).sort()
    async function reported(env: Record<string, string>, ...reports: unknown[]): Promise<WatcherRun> {
      make({ FAKE_P_REPORTS: JSON.stringify(reports), ...env })
      return (await runner.start(check)).done
    }

    it('corrected: the check is a success with one report', async () => {
      const run = await reported({}, item(1, ''), item(1))
      expect(run).toMatchObject({ outcome: 'success', slackItems: 1 })
      expect(run.result).toContain('This report has no usable permalink. Copy the Permalink of the search result and report it again.')
      expect((await store.list()).map((t) => t.slack?.permalink)).toEqual([link(1)])
    })

    it('repeated without a link: it is taken as it is, once', async () => {
      expect(await reported({}, item(1, ''), item(1, 'https://example.slack.com/p1'))).toMatchObject({ outcome: 'success', slackItems: 1 })
      expect(await asked()).toEqual(['refund 1 fails'])
    })

    it('given up: the app puts it in itself, whatever else was reported after it, and the check is a success', async () => {
      const run = await reported({}, item(1, ''), item(2))
      expect(run).toMatchObject({ outcome: 'success', slackItems: 2, slackRead: true })
      expect(await asked()).toEqual(['refund 1 fails', 'refund 2 fails'])
      expect((await store.list()).find((t) => t.description === 'refund 1 fails')?.slack?.messages).toHaveLength(1)
    })

    it.each([
      ['failed', { FAKE_P_RESULT: 'is_error' }],
      ['did not make its searches', { FAKE_P_NO_SEARCH: '1' }]
    ])('a check that %s leaves it out: the next one finds the message again, with its link', async (_n, env) => {
      expect(await reported(env, item(1, ''), item(2))).toMatchObject({ slackItems: 1 })
      expect(await asked()).toEqual(['refund 2 fails'])
    })

    it('one that cannot be put in fails the check, so that its window is read again', async () => {
      const listAll = store.listAll
      store.listAll = async () => {
        if (!runner.isRunSession(registered.at(-1)![1])) throw new Error('EACCES: tickets')
        return listAll()
      }
      const run = await reported({}, item(1, ''))
      expect(run).toMatchObject({ outcome: 'failed', reportFailed: true, error: 'The app could not take a report: EACCES: tickets' })
    })

    it('the next run has its own one time', async () => {
      await reported({}, item(1, ''), item(1))
      expect((await reported({}, item(2, ''), item(2))).result).toContain('This report has no usable permalink')
    })
  })
})

describe('a check that may not read all of Slack', () => {
  const PUBLIC = 'mcp__claude_ai_Slack__slack_search_public'
  const THREAD = 'mcp__claude_ai_Slack__slack_read_thread'
  const CHANNEL_READ = 'mcp__claude_ai_Slack__slack_read_channel'
  const JIRA = 'mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql'
  const scoped = (scope: 'public' | 'off', over: Partial<CheckOptions> = {}): CheckOptions => ({
    ...check,
    scope,
    allowedTools: scope === 'public' ? [PUBLIC, THREAD, JIRA, APP_TOOL('add_to_inbox')] : [JIRA, APP_TOOL('sync_jira')],
    refusedTools: [SLACK_SEARCH],
    ...over
  })
  const NEW = { caps: detectCapabilities('2.1.355') }
  interface Step {
    name: string
    input?: unknown
    /** What it returns when it is let through. */
    gives?: string
    /** Claude Code does not ask the hook, as with hooks turned off. */
    isUnasked?: boolean
    /** It asks, and makes the call whatever the answer, as when another hook of the user's overrules it. */
    isOverruled?: boolean
    /** Claude Code denies it by its own rules, and does not ask. */
    isDenied?: boolean
    /** It asks, and denies the call by its own rules although the app let it through. */
    isDeniedLater?: boolean
    /** The app did not answer in time: the call is blocked. `late`: the app heard the question, but its answer came too late. */
    isBlocked?: true | 'late'
    /** It is made, and fails with this. */
    fails?: string
  }
  /** Stands in for Claude Code: asks the hook of the plugin before each call, as the docs say, and makes only those that it lets through. */
  async function runSteps(steps: Step[], options: CheckOptions, over: { init?: Record<string, unknown>; after?: string; caps?: Capabilities; /** A denial by a hook is not in the last line's list. */ isListless?: boolean } = {}): Promise<WatcherRun> {
    const script = join(dir, 'guarded.mjs')
    await writeFile(
      script,
      `import { readFileSync, appendFileSync } from 'node:fs'
       const dir = process.argv[process.argv.indexOf('--plugin-dir') + 1]
       const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
       // The words of the hooks docs.
       const BLOCKED = (name) => 'PreToolUse:' + name + ' hook error: [http://127.0.0.1/jira-guard]: timed out; blocking because onFailure is "block"'
       let hook
       try { hook = JSON.parse(readFileSync(dir + '/hooks/hooks.json', 'utf8')).hooks.PreToolUse[0].hooks[0] } catch {}
       out(${JSON.stringify(init(over.init ?? { tools: [PUBLIC, THREAD, JIRA] }))})
       const denied = []
       let n = 0
       for (const s of ${JSON.stringify(steps)}) {
         const id = 'c' + ++n
         out({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: s.name, input: s.input ?? {} }] } })
         let refused = s.isDenied === true
         if (hook && !s.isUnasked && !s.isDenied && s.isBlocked !== true) {
           const answer = await fetch(hook.url, { method: 'POST', headers: { 'content-type': 'application/json', Authorization: hook.headers.Authorization.replace('$TD_TOKEN', process.env.TD_TOKEN) }, body: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: s.name, tool_input: s.input ?? {}, tool_use_id: id }) })
           refused = (await answer.json()).hookSpecificOutput?.permissionDecision === 'deny'
         }
         if (s.isOverruled) refused = false
         refused ||= s.isDeniedLater === true || s.isBlocked !== undefined
         if (refused) { if (!${over.isListless === true}) denied.push({ tool_name: s.name, tool_use_id: id }) }
         else appendFileSync(${JSON.stringify(join(dir, 'made.txt'))}, s.name + ' ' + JSON.stringify(s.input ?? {}) + '\\n')
         out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: refused || s.fails !== undefined, content: [{ type: 'text', text: s.isBlocked ? BLOCKED(s.name) : refused ? 'refused' : s.fails ?? s.gives ?? 'ok' }] }] } })
         await new Promise((r) => setTimeout(r, 60))
       }
       ${over.after ?? ''}
       out({ type: 'result', subtype: 'success', is_error: false, result: 'Done.', permission_denials: denied })`
    )
    await writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`)
    return (await make({}, over.caps ? { caps: over.caps } : NEW).start(options)).done
  }
  const made = async (): Promise<string[]> => (await readFile(join(dir, 'made.txt'), 'utf8').catch(() => '')).split('\n').filter(Boolean)
  const searchFor = (input: object): Step => ({ name: PUBLIC, input: { after: String(AFTER), content_types: 'messages', include_context: false, ...input } })
  const hit = (id: string, text = 'hello'): string => JSON.stringify({ results: `### Result 1 of 1\nChannel: #some-channel (ID: ${id})\nFrom: Jane Doe (ID: U0999WXYZ)\nMessage_ts: 1700000000.000100\nText: \n> ${text}\n\n---` })
  const SEARCHES: Step[] = [{ ...searchFor({ keywords: ['<@U0123ABCD>'] }), gives: hit('C0123ABCD', 'see <#C0PRIVATE1|secret>') }, searchFor({ filters: 'from:me' })]
  const thread = (channel_id: string): Step => ({ name: THREAD, input: { channel_id, message_ts: '1700000000.000100' } })

  it('goes with a plugin of its own that asks the app, with hooks on, and with the private search refused by name', async () => {
    const argvFile = join(dir, 'argv.json')
    make({ FAKE_P_ARGV_FILE: argvFile }, NEW)
    await (await runner.start(scoped('public'))).done
    const { argv } = JSON.parse(await readFile(argvFile, 'utf8')) as { argv: string[] }
    const after = (name: string): string => argv[argv.indexOf(name) + 1]!
    expect(after('--disallowedTools').split(',')).toContain(SLACK_SEARCH)
    expect(after('--allowedTools')).not.toContain(SLACK_SEARCH)
    expect(JSON.parse(after('--settings'))).toEqual({ disableAllHooks: false, env: { CLAUDE_CODE_EFFORT_LEVEL: 'medium' } })
    const plugin = after('--plugin-dir')
    expect(plugin).toBe(join(dir, 'watcher-plugin-guarded'))
    expect(JSON.parse(await readFile(join(plugin, 'hooks', 'hooks.json'), 'utf8'))).toMatchObject({ hooks: { PreToolUse: [{ hooks: [{ type: 'http', onFailure: 'block' }] }] } })
    // The app's own tools have the same names in both.
    expect(JSON.parse(await readFile(join(plugin, '.claude-plugin', 'plugin.json'), 'utf8'))).toMatchObject({ name: 'tallyho' })
  })

  it('public: it has read Slack without a search for direct messages, and knows the user from it', async () => {
    const run = await runSteps([...SEARCHES, thread('C0123ABCD')], scoped('public'))
    expect(run).toMatchObject({ outcome: 'success', slackRead: true, connectors: { slack: true, jira: true } })
    for (const field of ['denied', 'warning', 'error', 'unguarded']) expect(run).not.toHaveProperty(field)
    // The channel of a hit, and not the one that a message names.
    expect(await state.read()).toMatchObject({ user: 'U0123ABCD', publicChannels: ['C0123ABCD'] })
    expect(await made()).toHaveLength(3)
  })

  describe('what an app wrote, by the searches of a check that reads everything', () => {
    const every = (steps: Step[], over: Parameters<typeof runSteps>[2] = {}): Promise<WatcherRun> => runSteps(steps, check, { init: { tools: [SLACK_SEARCH, THREAD] }, ...over })
    const found = (from: string, id = 'D0EXAMPLE7'): string => JSON.stringify({ results: `### Result 1 of 1\nChannel: DM (ID: ${id})\nFrom: ${from}\nMessage_ts: 1700000009.000100\nPermalink: [link](https://example.slack.com/archives/${id}/p1700000009000100)\nText: \n> Standup begins\n\n---` })
    const searches = (gives: string, over: object = {}): Step[] => [
      { name: SLACK_SEARCH, input: { after: String(AFTER), keywords: ['<@U0123ABCD>'] } },
      { name: SLACK_SEARCH, input: { after: String(AFTER), filters: 'to:me', channel_types: 'im', ...over }, gives },
      { name: SLACK_SEARCH, input: { after: String(AFTER), filters: 'from:me' } }
    ]
    const APP = 'Calendar App (ID: U0EXAMPLE7)  [BOT]'

    it.each([['with the guard', NEW.caps], ['without one', detectCapabilities('2.1.352')]])('is read from the stream, and told when the run is over: %s', async (_n, caps) => {
      const run = await every(searches(found(APP)), { caps })
      expect(run).toMatchObject({ outcome: 'success', slackRead: true, fromApps: { messages: 1, names: ['Calendar App'] } })
      expect(await state.read()).toMatchObject({ marked: ['D0EXAMPLE7/1700000009.000100/U0EXAMPLE7'] })
      expect((await state.read()).people).toBeUndefined()
    })

    it('is not told of a person, who is remembered as one', async () => {
      expect(await every(searches(found('Jane Doe (ID: U0EXAMPLE2)')))).not.toHaveProperty('fromApps')
      expect((await state.read()).people).toEqual(['U0EXAMPLE2'])
      // Through an app he writes with the mark, and is still a person.
      expect(await every(searches(found('Jane Doe (ID: U0EXAMPLE2)  [BOT]')))).not.toHaveProperty('fromApps')
    })

    it('the answer of any other tool says nothing of it', async () => {
      const run = await runSteps([...searches('nothing'), { name: THREAD, input: { channel_id: 'D0EXAMPLE7' }, gives: found(APP) }], { ...check, allowedTools: [...check.allowedTools, THREAD] }, { init: { tools: [SLACK_SEARCH, THREAD] } })
      expect(run).toMatchObject({ outcome: 'success', slackRead: true })
      expect(run).not.toHaveProperty('fromApps')
    })

    it('a search that asks for messages of apps is refused; made again as it should be the check counts, and when none is it says why', async () => {
      const wrong = searches(found(APP), { include_bots: true })
      expect(await every([wrong[1]!, ...searches('nothing')])).toMatchObject({ outcome: 'success', slackRead: true })
      const run = await every(wrong.map((s) => ({ ...s, input: { ...(s.input as object), include_bots: true } })))
      expect(run).toMatchObject({ outcome: 'failed', slackRead: false, noSearchPassed: true, error: 'The app let no Slack search through, because Claude Code did not set include_bots to false' })
    })
  })

  it('public: a thread of any other place is refused, even one that a public message quotes; the window moves on, and the log says it', async () => {
    const run = await runSteps([...SEARCHES, thread('C0PRIVATE1'), thread('D0123ABCD'), thread('C0123ABCD')], scoped('public'))
    expect((await made()).filter((l) => l.startsWith(THREAD))).toEqual([expect.stringContaining('C0123ABCD')])
    expect(run).toMatchObject({ outcome: 'success', slackRead: true, warning: 'The app refused 2 calls, as it could not see that you allow them' })
    expect(run).not.toHaveProperty('denied')
    expect(movesWindow(run)).toBe(true)
  })

  it('public: the private search is refused although the user\'s own rules allow it, and so is what reads a channel', async () => {
    const run = await runSteps([{ name: SLACK_SEARCH, input: { after: String(AFTER), filters: 'to:me' } }, { name: CHANNEL_READ, input: { channel_id: 'D0123ABCD' } }, ...SEARCHES], scoped('public'))
    expect((await made()).every((l) => l.startsWith(PUBLIC))).toBe(true)
    expect(run).toMatchObject({ outcome: 'success', slackRead: true, warning: expect.stringMatching(/^The app refused 2 calls/) })
  })

  it('public: a search for files is refused, and made again as it should be it is nothing to tell', async () => {
    const run = await runSteps([{ ...SEARCHES[0]!, input: { ...(SEARCHES[0]!.input as object), content_types: 'messages,files' } }, ...SEARCHES], scoped('public'))
    expect(run).toMatchObject({ outcome: 'success', slackRead: true })
    expect(run).not.toHaveProperty('warning')
  })

  it('public: when no search went through the check has failed, and says why; Jira counts all the same', async () => {
    const without = SEARCHES.map((s) => ({ ...s, input: { ...(s.input as object), include_context: true } }))
    const run = await runSteps([...without, ...without, { name: APP_TOOL('sync_jira'), input: { tickets: [], complete: true } }], scoped('public', { allowedTools: [PUBLIC, THREAD, JIRA, APP_TOOL('sync_jira')] }))
    expect(run).toMatchObject({ outcome: 'failed', slackRead: false, noSearchPassed: true, jiraSynced: true, error: 'The app let no public search through, because Claude Code did not set include_context to false' })
    expect(run).not.toHaveProperty('slackError')
    expect(movesWindow(run)).toBe(false)
    // One of the two alone is not that: the next check makes both again.
    const half = await runSteps([SEARCHES[0]!, without[1]!], scoped('public'))
    expect(half).toMatchObject({ outcome: 'success', slackRead: false })
    expect(half).not.toHaveProperty('noSearchPassed')
  })

  it.each<[string, string, RegExp]>([
    ['one that the watcher must never have', 'Bash', /^Watcher tried a tool it isn't allowed to use \(Bash\)/],
    ['one that it was given', JIRA, /^Watcher couldn't use mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql\. If it only reads/]
  ])('public: the setting that was missing comes first, also when Claude Code denied another tool: %s', async (_n, name, then) => {
    const without = SEARCHES.map((s) => ({ ...s, input: { ...(s.input as object), include_context: true } }))
    // A tool of the list is asked about before Claude Code's own rules are.
    const step: Step = name === JIRA ? { name, input: { jql: 'x', fields: ['summary'] }, isDeniedLater: true } : { name, isDenied: true }
    const run = await runSteps([...without, step], scoped('public'))
    const missing = 'The app let no public search through, because Claude Code did not set include_context to false. '
    expect(run).toMatchObject({ outcome: 'failed', noSearchPassed: true, denied: [name] })
    expect(run.error!.startsWith(missing), run.error).toBe(true)
    expect(run.error!.slice(missing.length)).toMatch(then)
    // Without that the denial speaks for itself, as before.
    expect(await runSteps([...SEARCHES, step], scoped('public'))).not.toHaveProperty('noSearchPassed')
  })

  it('public: a report that did not reach the app goes before it: what it found would be lost', async () => {
    const without = SEARCHES.map((s) => ({ ...s, input: { ...(s.input as object), include_context: true } }))
    const run = await runSteps([...without, { name: APP_TOOL('add_to_inbox'), fails: 'EACCES' }, { name: 'Bash', isDenied: true }], scoped('public'))
    expect(run).toMatchObject({ outcome: 'failed', reportFailed: true })
    expect(run.error).toMatch(/^The app could not take a report: EACCES\. Watcher tried a tool it isn't allowed to use \(Bash\)/)
    expect(run).not.toHaveProperty('noSearchPassed')
  })

  it('off: nothing of Slack goes through, and Jira does', async () => {
    const run = await runSteps([SEARCHES[0]!, thread('C0123ABCD'), { name: JIRA, input: { jql: 'x', fields: ['summary'] } }], scoped('off'))
    expect(await made()).toEqual([expect.stringContaining(JIRA)])
    expect(run).toMatchObject({ outcome: 'success', slackRead: false, connectors: { slack: false, jira: true } })
  })

  it('a call that nobody asked the app about stops the run at once: what it would read next nobody knows', async () => {
    const run = await runSteps([{ ...SEARCHES[0]!, isUnasked: true }], scoped('public'), { after: `await new Promise((r) => setTimeout(r, 20_000))` })
    expect(run).toMatchObject({ outcome: 'failed', unguarded: true, error: NOT_ASKED, slackRead: false })
    expect(run.durationMs).toBeLessThan(10_000)
  })

  it('a call that the app refused and that ran all the same stops the run too, and what it found opens no thread', async () => {
    const files: Step = { name: PUBLIC, input: { after: String(AFTER), content_types: 'files' }, gives: hit('C0PRIVATE1'), isOverruled: true }
    const run = await runSteps([files, thread('C0PRIVATE1')], scoped('public'), { after: `await new Promise((r) => setTimeout(r, 20_000))` })
    expect(run).toMatchObject({ outcome: 'failed', unguarded: true, error: NOT_ASKED })
    expect((await made()).filter((l) => l.startsWith(THREAD))).toEqual([])
  })

  it('the guard ends with its run', async () => {
    await runSteps(SEARCHES, scoped('public'))
    const [token] = registered.at(-1)!
    const answer = await fetch(`http://127.0.0.1:${server.port}/jira-guard`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: PUBLIC, tool_input: { content_types: 'messages' }, tool_use_id: 'x' }) })
    expect(((await answer.json()) as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput.permissionDecision).toBe('deny')
  })

  it.each(['public', 'off'] as const)('%s with a Claude Code that is too old for the guard: nothing is started, and it says what to do', async (scope) => {
    make({ FAKE_P_ARGV_FILE: join(dir, 'argv.json') }, { caps: detectCapabilities('2.1.352') })
    await expect(runner.start(scoped(scope))).rejects.toThrow(new WatcherUnsupportedError(UPDATE_FOR_SCOPE))
    await expect(readFile(join(dir, 'argv.json'))).rejects.toThrow('ENOENT')
    expect(registered).toHaveLength(0)
  })

  it.each<[string, 'public' | 'off', Record<string, unknown>, object]>([
    ['the public search is there', 'public', { tools: [PUBLIC, JIRA] }, { slack: true, jira: true }],
    ['a connector with the private one alone', 'public', { tools: [JIRA], mcp_servers: [{ name: 'claude.ai Slack', status: 'connected' }] }, { slack: false, jira: true, noPublicSearch: SLACK_SEARCH }],
    ['one that only says it is public', 'public', { tools: ['mcp__claude_ai_Slack__search_public_messages', JIRA] }, { slack: false, jira: true, noPublicSearch: 'mcp__claude_ai_Slack__search_public_messages' }],
    ['still loading', 'public', { tools: [JIRA], mcp_servers: [{ name: 'claude.ai Slack', status: 'pending' }] }, { slack: false, jira: true, loading: ['slack'] }],
    ['no Slack at all', 'public', { tools: [JIRA] }, { slack: false, jira: true }],
    ['without Slack nobody looks for it', 'off', { tools: [JIRA], mcp_servers: [{ name: 'claude.ai Slack', status: 'needs-auth' }] }, { slack: false, jira: true }]
  ])('the connectors: %s', async (_n, scope, line, connectors) => {
    // An earlier check has seen it.
    await state.saw({ tools: [SLACK_SEARCH], users: [] })
    expect((await runSteps([], scoped(scope), { init: line })).connectors).toEqual(connectors)
  })

  describe('a check that may read everything', () => {
    const ALLOWED = [SLACK_SEARCH, THREAD, JIRA, APP_TOOL('add_to_inbox')]
    const all: CheckOptions = { ...check, allowedTools: ALLOWED }
    const search = (input: object): Step => ({ name: SLACK_SEARCH, input: { after: String(AFTER), ...input } })
    const THREE: Step[] = [search({ keywords: ['<@U0123ABCD>'] }), search({ filters: 'to:me', channel_types: 'im' }), search({ filters: 'from:me' })]
    const SEND = 'mcp__claude_ai_Slack__slack_send_message'
    const OLD = detectCapabilities('2.1.352')
    const argsOf = async (caps: Capabilities, options: CheckOptions = all): Promise<string[]> => {
      const argvFile = join(dir, 'argv.json')
      make({ FAKE_P_ARGV_FILE: argvFile }, { caps })
      await (await runner.start(options)).done
      return (JSON.parse(await readFile(argvFile, 'utf8')) as { argv: string[] }).argv
    }
    const after = (argv: string[], name: string): string | undefined => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined)

    it('has the hook, and the names all the same, as an organisation can turn hooks off: but for the change of a Jira status', async () => {
      const argv = await argsOf(NEW.caps)
      expect(after(argv, '--plugin-dir')).toBe(join(dir, 'watcher-plugin-guarded'))
      expect(JSON.parse(after(argv, '--settings')!)).toEqual({ disableAllHooks: false, env: { CLAUDE_CODE_EFFORT_LEVEL: 'medium' } })
      expect(after(argv, '--allowedTools')).toBe(ALLOWED.join())
      const names = (args: string[]): string[] => after(args, '--disallowedTools')?.split(',') ?? []
      const old = await argsOf(OLD)
      // The way to a Jira status through Claude Code is known by the tools that a check was shown (waysOf in claudeMoves.ts), and
      // what is named is not shown: neither on the connector's server nor on any other.
      const changes = ['mcp__claude_ai_Atlassian__transitionJiraIssue', 'mcp__*__transitionJiraIssue']
      expect(names(argv)).toEqual(names(old).filter((t) => !changes.includes(t)))
      expect(names(old)).toEqual(expect.arrayContaining(changes))
      expect(names(argv)).toEqual(expect.arrayContaining([SEND, 'mcp__*__slack_send_message', 'mcp__claude_ai_Atlassian__addCommentToJiraIssue', 'mcp__*__editJiraIssue']))
      const rest = (args: string[]): string[] => args.filter((a, i) => !['--settings', '--disallowedTools'].some((o) => a === o || args[i - 1] === o)).map((a) => a.replace('watcher-plugin-guarded', 'watcher-plugin').replace(/^[0-9a-f-]{36}$/, 'id'))
      expect(rest(argv)).toEqual(rest(old))
      // A minute, for an app that is only busy: a call that nobody answers for is not made.
      expect(JSON.parse(await readFile(join(dir, 'watcher-plugin-guarded', 'hooks', 'hooks.json'), 'utf8'))).toMatchObject({ hooks: { PreToolUse: [{ hooks: [{ type: 'http', timeout: 60, onFailure: 'block' }] }] } })
    })

    it('with a Claude Code that cannot ask: the known writing tools are named as refused from the first check on, on any server', async () => {
      const argv = await argsOf(OLD)
      expect(after(argv, '--plugin-dir')).toBe(join(dir, 'watcher-plugin'))
      await expect(readFile(join(dir, 'watcher-plugin', 'hooks', 'hooks.json'))).rejects.toThrow('ENOENT')
      expect(argv).not.toContain('--settings')
      const refused = after(argv, '--disallowedTools')!.split(',')
      for (const tool of [SEND, 'mcp__*__slack_send_message', 'mcp__*__slack_schedule_message', 'mcp__claude_ai_Atlassian__transitionJiraIssue', 'mcp__claude_ai_Atlassian__addCommentToJiraIssue', 'mcp__*__addOrEditJiraIssueComment', 'mcp__*__createConfluencePage']) expect(refused).toContain(tool)
      expect(refused.filter((t) => ALLOWED.includes(t) || /\*__(slack_search|slack_read|searchJira|getAccessible)/.test(t))).toEqual([])
      expect(new Set(refused).size).toBe(refused.length)
    })

    it.each([['that cannot ask', OLD], ['with the guard', NEW.caps]])('a tool of the user\'s own list is never among them, by name or by pattern (Claude Code %s)', async (_n, caps) => {
      const refused = after(await argsOf(caps, { ...all, allowedTools: [...ALLOWED, 'mcp__my_slack__slack_add_reaction'] }), '--disallowedTools')!.split(',')
      expect(refused.filter((t) => t.endsWith('__slack_add_reaction'))).toEqual(['mcp__claude_ai_Slack__slack_add_reaction'])
    })

    it('the tool with the moves of the new Jira connector is never named before a check was shown it, or nobody would know that connector', async () => {
      const READ = 'mcp__claude_ai_Atlassian__executeRead'
      const named = async (): Promise<string[]> => after(await argsOf(NEW.caps), '--disallowedTools')!.split(',').filter((t) => t.endsWith('__executeRead'))
      expect(await named()).toEqual([])
      await state.saw({ tools: [READ], users: [] })
      expect(await named()).toEqual([READ])
    })

    it('the change of a Jira status is named once a check was shown it', async () => {
      const MOVE = 'mcp__claude_ai_Atlassian__transitionJiraIssue'
      await state.saw({ tools: [MOVE], users: [] })
      expect(after(await argsOf(NEW.caps), '--disallowedTools')!.split(',').filter((t) => t.endsWith('__transitionJiraIssue'))).toEqual([MOVE])
    })

    it.each(['public', 'off'] as const)('with %s too the names are there', async (scope) => {
      const refused = after(await argsOf(NEW.caps, scoped(scope)), '--disallowedTools')!.split(',')
      expect(refused).toEqual(expect.arrayContaining(['mcp__*__slack_send_message', 'mcp__claude_ai_Atlassian__editJiraIssue']))
      expect(refused.filter((t) => scoped(scope).allowedTools.includes(t) || t.endsWith('__transitionJiraIssue'))).toEqual([])
    })

    it('reads as before: every tool of its list goes through, whatever its input', async () => {
      const run = await runSteps([...THREE, thread('D0123ABCD'), thread('C0PRIVATE1'), { name: JIRA, input: { jql: 'x', fields: ['summary'] } }], all)
      expect(run).toMatchObject({ outcome: 'success', slackRead: true })
      for (const field of ['denied', 'warning', 'error', 'unguarded']) expect(run).not.toHaveProperty(field)
      expect(await made()).toHaveLength(6)
    })

    it('takes of a Jira list only the tickets that its own search has brought', async () => {
      const page = (key: string, more: object): object[] => [{ type: 'text', text: JSON.stringify({ issues: [{ key, fields: { summary: 'One' } }], ...more }) }]
      const script = join(dir, 'waits.mjs')
      const lines = [init({ tools: [SLACK_SEARCH, JIRA] }), call('j1', JIRA, { jql: 'x', fields: ['summary'] }), answer('j1', false, page('SHOP-1', { nextPageToken: 'p2' })), call('j2', JIRA, { jql: 'y' }), answer('j2', true, 'refused'), call('j3', JIRA, { jql: 'x', fields: ['summary'], nextPageToken: 'p2' }), answer('j3', false, page('SHOP-2', { isLast: true }))]
      await writeFile(script, `for (const l of ${JSON.stringify(lines)}) process.stdout.write(JSON.stringify(l) + '\\n')\nsetTimeout(() => {}, 20_000)\n`)
      await writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`)
      const run = await make({}, { caps: OLD }).start(all)
      const url = 'https://team.atlassian.net/browse/SHOP-1'
      const ticket = { key: 'SHOP-1', title: 'One', status: 'To Do', url, updated: 'now' }
      const both = [ticket, { ...ticket, key: 'SHOP-2' }]
      const only = (...more: string[]) => runner.found(run.id)!.only({ tickets: [...both, ...more.map((key) => ({ ...ticket, key }))] })
      await until('both pages to be read', () => only().input.tickets.length === 2)
      expect(only('EVIL-1')).toEqual({ input: { tickets: both, complete: false }, left: ['EVIL-1'] })
      // The second page was asked for with the cursor of the first, so nothing is missing.
      expect(only()).toEqual({ input: { tickets: both }, left: [] })
      run.cancel()
      await run.done
      expect(runner.found(run.id)).toBeUndefined()
    })

    const wide: Step = { name: JIRA, input: { jql: 'x' } }
    const NO_JIRA = 'The app let no Jira search through, because Claude Code did not set fields to summary, status, priority, created, updated and parent'
    it('a Jira search for more than it needs is refused: Slack counts, and the log says what was not set', async () => {
      const run = await runSteps([...THREE, wide], all)
      expect(run).toMatchObject({ outcome: 'success', slackRead: true, warning: NO_JIRA })
      for (const field of ['denied', 'error', 'noSearchPassed', 'jiraSynced']) expect(run).not.toHaveProperty(field)
      // Made again as it should be it is nothing to tell.
      const again = await runSteps([...THREE, wide, { name: JIRA, input: { jql: 'x', fields: ['summary'] } }], all)
      expect(again).toMatchObject({ outcome: 'success', slackRead: true })
      expect(again).not.toHaveProperty('warning')
    })

    it('of a check for Jira alone nothing is left then: it has failed, as one whose Slack searches were all refused', async () => {
      expect(await runSteps([wide], scoped('off'))).toMatchObject({ outcome: 'failed', noSearchPassed: true, error: NO_JIRA })
    })

    it.each([true, false])('a tool that the user\'s own rules allow is refused, and said in the words of before (in the last line\'s list: %s)', async (isListed) => {
      const run = await runSteps([...THREE, { name: SEND, input: { channel_id: 'C0123ABCD', text: 'hi' } }, { name: CHANNEL_READ }], all, { isListless: !isListed })
      expect((await made()).every((l) => l.startsWith(SLACK_SEARCH))).toBe(true)
      expect(run).toMatchObject({
        outcome: 'ok-with-denials',
        slackRead: true,
        denied: [SEND, CHANNEL_READ],
        warning: `Claude Code tried ${SEND}, which isn't allowed. Only add tools that read; never tools that send, post, edit or delete. Claude Code tried ${CHANNEL_READ}, which isn't in the watcher's allowed tools. If it only reads, you can add it in Settings → Watcher tools.`
      })
      expect(movesWindow(run)).toBe(true)
    })

    it.each<[string, Partial<Step>, Capabilities]>([
      ['against the word of the app', { isOverruled: true }, NEW.caps],
      ['without asking', { isUnasked: true }, NEW.caps],
      ['with a Claude Code that cannot ask', {}, OLD]
    ])('a tool outside the list that ran all the same, %s: the check stops, has failed, and names it', async (_n, how, caps) => {
      const run = await runSteps([...THREE, { name: SEND, ...how }], all, { caps, after: `await new Promise((r) => setTimeout(r, 20_000))` })
      expect(run).toMatchObject({ outcome: 'failed', unguarded: true, error: ranOutside(SEND) })
      expect(run.durationMs).toBeLessThan(10_000)
      expect(movesWindow(run)).toBe(false)
    })

    it('hooks that an organisation has turned off make no check fail that used only its own tools', async () => {
      const run = await runSteps([...THREE, thread('C0123ABCD')].map((s) => ({ ...s, isUnasked: true })), all)
      expect(run).toMatchObject({ outcome: 'success', slackRead: true })
      expect(run).not.toHaveProperty('unguarded')
    })

    describe.each<[string, true | 'late']>([
      ['the app never heard of it', true],
      ['its answer came too late', 'late']
    ])('an app that did not answer in time (%s)', (_n, isBlocked) => {
      const NOT_IN_TIME = 'the app did not answer Claude Code in time'

      it('a search that was not made is no denial and no failure: the check does not count, and says why', async () => {
        const run = await runSteps([THREE[0]!, { ...THREE[1]!, isBlocked }, THREE[2]!], all)
        expect(run).toMatchObject({ outcome: 'success', slackRead: false, slackError: NOT_IN_TIME })
        for (const field of ['denied', 'error', 'unguarded', 'warning']) expect(run).not.toHaveProperty(field)
      })

      it('made again it is nothing to tell', async () => {
        const run = await runSteps([{ ...THREE[0]!, isBlocked }, ...THREE, { ...thread('C0123ABCD'), isBlocked }, thread('C0123ABCD')], all)
        expect(run).toMatchObject({ outcome: 'success', slackRead: true })
        for (const field of ['denied', 'warning', 'slackError']) expect(run).not.toHaveProperty(field)
      })

      it('a thread that was not read, or a report that did not come: the next check reads it all again', async () => {
        for (const lost of [thread('C0123ABCD'), { name: APP_TOOL('add_to_inbox'), input: { permalink: 'https://x.slack.com/archives/C0123ABCD/p1700000000000100' } }]) {
          const run = await runSteps([...THREE, { ...lost, isBlocked }], all)
          expect(run).toMatchObject({ outcome: 'success', slackRead: false, warning: 'The app did not answer Claude Code in time, so one call was not made' })
          for (const field of ['denied', 'error', 'reportFailed']) expect(run).not.toHaveProperty(field)
          expect(movesWindow(run)).toBe(false)
        }
      })

      it('a Jira list that was not read or not sent waits for the next check, and Slack counts', async () => {
        const run = await runSteps([...THREE, { name: JIRA, input: { jql: 'x', fields: ['summary'] }, isBlocked }, { name: APP_TOOL('sync_jira'), input: { tickets: [] }, isBlocked }], { ...all, allowedTools: [...ALLOWED, APP_TOOL('sync_jira')] })
        expect(run).toMatchObject({ outcome: 'success', slackRead: true, warning: 'The app did not answer Claude Code in time, so 2 calls were not made' })
        for (const field of ['denied', 'error', 'reportFailed', 'jiraSynced']) expect(run).not.toHaveProperty(field)
      })

      it('the same for a check of public channels', async () => {
        const run = await runSteps([SEARCHES[0]!, { ...SEARCHES[1]!, isBlocked }], scoped('public'))
        expect(run).toMatchObject({ outcome: 'success', slackRead: false, slackError: NOT_IN_TIME })
        for (const field of ['denied', 'error', 'unguarded', 'noSearchPassed']) expect(run).not.toHaveProperty(field)
      })
    })
  })
})

describe('identity (R21)', () => {
  const item = { channel: 'payments', author: 'maya', permalink: 'https://example.slack.com/p1', threadTs: '1.1', text: 'refunds fail' }

  it("a run's own token can call add_to_inbox and sync_jira, and is revoked when the run ends", async () => {
    make({ FAKE_P_CALL: 'both' })
    const run = await runner.start(check)
    await run.done
    expect(registered.map(([, s]) => s)).toEqual([run.id])
    const [token] = registered[0] ?? []
    expect(revoked).toEqual([token])
    const keys = (await store.list()).map((t) => t.key).sort()
    expect(keys).toEqual(['SHOP-1', 'SHOP-2', 'SLACK-1'])
    const res = await fetch(`http://127.0.0.1:${server.port}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: '{}' })
    expect(res.status).toBe(401)
  })

  it("a ticket session's token cannot call add_to_inbox", async () => {
    make()
    server.registerSession('ticket-token', 'ticket-session', 'tk1')
    const client = new Client({ name: 't', version: '0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${server.port}/mcp`), { requestInit: { headers: { authorization: 'Bearer ticket-token' } } }))
    const r = await client.callTool({ name: 'add_to_inbox', arguments: item })
    expect(r.isError).toBe(true)
    expect(JSON.stringify(r.content)).toContain('Only the watcher')
    await client.close()
    expect(await store.list()).toEqual([])
  })
})

describe('isReadToolName (I6): by name shape, not by the default list', () => {
  it.each([
    'mcp__claude_ai_Slack__slack_search_public_and_private',
    'mcp__claude_ai_Slack__slack_read_thread',
    'mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql',
    'mcp__plugin_atlassian_atlassian__getJiraIssue',
    'mcp__claude_ai_Slack__slack_list_channel_members',
    'mcp__x__fetchPage',
    'mcp__x__findUser',
    'mcp__x__query_logs'
  ])('%s reads', (name) => {
    expect(isReadToolName(name)).toBe(true)
  })
  it.each([
    'Bash',
    'mcp__claude_ai_Slack__slack_send_message',
    'mcp__claude_ai_Slack__slack_send_message_draft',
    'mcp__claude_ai_Atlassian__editJiraIssue',
    'mcp__claude_ai_Atlassian__addCommentToJiraIssue',
    'mcp__claude_ai_Atlassian__transitionJiraIssue',
    'mcp__x__getAndDeleteItem',
    // It runs whatever operation it is given: no advice to add it to the list.
    'mcp__claude_ai_Atlassian__executeRead',
    'mcp__x__post_update'
  ])('%s does not', (name) => {
    expect(isReadToolName(name)).toBe(false)
  })
})
