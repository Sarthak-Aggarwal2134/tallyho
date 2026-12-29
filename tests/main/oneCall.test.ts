// The guard of a run that makes one call for the user, and what is read from its stream. Without a process: the lines are fed.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import { startHeadless } from '../../src/main/claude/headless'
import { createOneCallGuard, createOneCallReader, createOneCallRunner, inOneLine, oneCallPrompt, saysNoModel, type OneCall } from '../../src/main/claude/oneCall'
import { seeded } from '../shared/random'

vi.mock('../../src/main/claude/headless', async (original) => {
  const real = await original<typeof import('../../src/main/claude/headless')>()
  return {
    ...real,
    startHeadless: vi.fn(() => {
      throw new Error('no process')
    })
  }
})

const DRAFT = 'mcp__claude_ai_Slack__slack_send_message_draft'
const SEND = 'mcp__claude_ai_Slack__slack_send_message'
const input = { channel_id: 'C0EXAMPLE1', message: 'Looks good 👍\n`rm -rf` "quoted"', thread_ts: '1766700000.000100' }
const call: OneCall = { tool: DRAFT, input }
let n = 0
const asked = (tool: string, tool_input: unknown, tool_use_id = `t${++n}`) => ({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input, tool_use_id })
const open = (c: OneCall = call, o: { until?: number; now?: () => number } = {}) => {
  const guard = createOneCallGuard(c, { until: o.until ?? 1000, now: o.now ?? (() => 0) })
  guard.open()
  return guard
}

describe('the guard of one call', () => {
  it('lets exactly that call through, once', () => {
    const guard = open()
    expect(guard.permits(asked(DRAFT, structuredClone(input), 'a'))).toBe(true)
    expect(guard.permits(asked(DRAFT, structuredClone(input), 'b'))).toBe(false)
    // Asked about the same call again it is not let through a second time, and is not forgotten.
    expect(guard.permits(asked(DRAFT, structuredClone(input), 'a'))).toBe(false)
    expect([guard.said('a'), guard.said('b'), guard.said('c'), guard.isSent()]).toEqual(['permitted', 'refused', undefined, true])
  })

  it('nothing goes through before the first line of the run was read and is as it should be', () => {
    const guard = createOneCallGuard(call, { until: 1000, now: () => 0 })
    expect(guard.permits(asked(DRAFT, input))).toBe(false)
    guard.open()
    expect(guard.permits(asked(DRAFT, input))).toBe(true)
  })

  it.each<[string, string, unknown]>([
    ['the tool that sends', SEND, input],
    ['the one that sends later', 'mcp__claude_ai_Slack__slack_schedule_message', input],
    ['the same tool of another server', 'mcp__other__slack_send_message_draft', input],
    ['another text', DRAFT, { ...input, message: `${input.message} ` }],
    ['a text without its emoji', DRAFT, { ...input, message: input.message.replace(' 👍', '') }],
    ['another channel', DRAFT, { ...input, channel_id: 'C0EXAMPLE2' }],
    ['another thread', DRAFT, { ...input, thread_ts: '1766700000.000200' }],
    ['no thread', DRAFT, { channel_id: input.channel_id, message: input.message }],
    ['a thread that is a number', DRAFT, { ...input, thread_ts: 1766700000.0001 }],
    ['one more key', DRAFT, { ...input, reply_broadcast: true }],
    ['one more key without a value', DRAFT, { ...input, draft_id: undefined }],
    ['a list with it', DRAFT, [input]],
    ['nothing', DRAFT, null],
    ['a text', DRAFT, JSON.stringify(input)],
    ['a key that comes from its prototype', DRAFT, Object.assign(Object.create({ thread_ts: input.thread_ts }) as object, { channel_id: input.channel_id, message: input.message })],
    ['a hidden key', DRAFT, Object.defineProperty({ ...input }, 'x', { value: 1, enumerable: false })]
  ])('refuses %s', (_name, tool, its) => {
    const guard = open()
    expect(guard.permits(asked(tool, its))).toBe(false)
    expect(guard.isSent()).toBe(false)
    // And the right one still goes after it.
    expect(guard.permits(asked(DRAFT, input))).toBe(true)
  })

  it('takes nested values only as they are: for a Jira issue that is to be made', () => {
    const issue: OneCall = { tool: 'mcp__a__createJiraIssue', input: { cloudId: 'x', fields: { labels: ['a', 'b'], parent: null } } }
    const other = [{ labels: ['b', 'a'], parent: null }, { labels: ['a', 'b', 'c'], parent: null }, { labels: ['a', 'b'] }, { labels: ['a', 'b'], parent: null, x: 1 }, { labels: { 0: 'a', 1: 'b' }, parent: null }]
    for (const fields of other) expect(open(issue).permits(asked(issue.tool, { cloudId: 'x', fields }))).toBe(false)
    expect(open(issue).permits(asked(issue.tool, structuredClone(issue.input)))).toBe(true)
  })

  it('refuses all after its time, also when the Mac slept, and once it has ended', () => {
    let now = 0
    const late = open(call, { until: 1000, now: () => now })
    now = 1000
    expect(late.permits(asked(DRAFT, input))).toBe(false)
    // A clock that is set back opens nothing again.
    now = 0
    expect(late.permits(asked(DRAFT, input))).toBe(false)
    const over = open()
    over.end()
    over.open()
    expect(over.permits(asked(DRAFT, input))).toBe(false)
  })

  it('refuses what is no question of that hook', () => {
    for (const x of [undefined, null, 'x', {}, { ...asked(DRAFT, input), hook_event_name: 'PostToolUse' }, { ...asked(DRAFT, input), tool_use_id: '' }]) expect(open().permits(x)).toBe(false)
  })
})

const line = (o: object): string => JSON.stringify(o)
const init = (tools: string[] = [DRAFT], over: object = {}): string =>
  line({ type: 'system', subtype: 'init', tools, mcp_servers: [{ name: 'claude.ai Slack', status: 'connected' }], plugins: [{ name: 'tallyho-guard' }], ...over })
const use = (id: string, name = DRAFT, its: unknown = input): string => line({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input: its }] } })
const result = (id: string, text: string, is_error = false): string => line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error, content: [{ type: 'text', text }] }] } })
const last = (denied: string[] = []): string => line({ type: 'result', subtype: 'success', result: 'done', permission_denials: denied.map((tool_use_id) => ({ tool_name: DRAFT, tool_use_id })) })

describe('what is read from its stream', () => {
  const start = (first = init(), isAsPromised = (tools: readonly string[]) => tools.includes(DRAFT) && !tools.includes(SEND)) => {
    const guard = createOneCallGuard(call, { until: 1000, now: () => 0 })
    const reader = createOneCallReader(call, guard, isAsPromised)
    const isOver = reader.read(first)
    return { guard, reader, isOver }
  }

  it('the answer of the one call ends it, whatever the model says', () => {
    const { guard, reader } = start()
    expect(reader.read(use('a'))).toBe(false)
    guard.permits(asked(DRAFT, input, 'a'))
    expect(reader.read(result('a', '{"draft_id":"Dr1"}'))).toBe(true)
    expect(reader.end()).toMatchObject({ answer: { isError: false, content: [{ text: '{"draft_id":"Dr1"}' }] }, isSent: true, isPastGuard: false, shown: [DRAFT] })
  })

  it('a first line with other tools than were promised ends it, and no call goes through', () => {
    const { guard, reader, isOver } = start(init([DRAFT, SEND]))
    expect(isOver).toBe(true)
    expect(guard.permits(asked(DRAFT, input))).toBe(false)
    expect(reader.end()).toMatchObject({ isSent: false, shown: [DRAFT, SEND], isOther: true })
  })

  it.each([['pending', 'loading'], ['needs-auth', 'signed-out'], ['failed', 'gone']])('a connector that is %s is said so, and its missing tools are no news of it', (status, absent) => {
    const { reader, isOver, guard } = start(init([], { mcp_servers: [{ name: 'claude.ai Slack', status }] }))
    expect([isOver, reader.end().absent, reader.end().shown, guard.permits(asked(DRAFT, input))]).toEqual([true, absent, undefined, false])
  })

  it('without the plugin of the guard it ends before any call', () => {
    const { guard, reader, isOver } = start(init([DRAFT], { plugins: [] }))
    expect([isOver, guard.permits(asked(DRAFT, input)), reader.end().unguarded, reader.end().isPastGuard]).toEqual([true, false, 'not-asked', false])
  })

  it('a call that nobody asked about, or that ran though it was refused, counts for nothing and may have gone through', () => {
    const off = start()
    off.reader.read(use('a'))
    expect(off.reader.read(result('a', '{"draft_id":"Dr1"}'))).toBe(true)
    expect(off.reader.end()).toMatchObject({ unguarded: 'not-asked', isSent: false, isPastGuard: true })
    expect(off.reader.end().answer).toBeUndefined()
    // Also with an error: that one may be made, and the next would be the second.
    const failed = start()
    failed.reader.read(use('a'))
    expect(failed.reader.read(result('a', 'timed out', true))).toBe(true)
    expect(failed.reader.end()).toMatchObject({ unguarded: 'not-asked', isPastGuard: true })
    const over = start()
    over.reader.read(use('a', SEND))
    over.guard.permits(asked(SEND, input, 'a'))
    expect(over.reader.read(result('a', 'ok'))).toBe(true)
    expect(over.reader.end()).toMatchObject({ unguarded: 'overruled', isPastGuard: true })
  })

  it('a refused call that was not made is no send, and the run goes on', () => {
    const { guard, reader } = start()
    reader.read(use('a', DRAFT, { ...input, message: 'x' }))
    guard.permits(asked(DRAFT, { ...input, message: 'x' }, 'a'))
    expect(reader.read(result('a', 'Hook denied', true))).toBe(false)
    expect(reader.end()).toMatchObject({ isSent: false, isPastGuard: false, refused: [DRAFT] })
  })

  it('a call that the guard let through and Claude Code itself did not make was not made: its last line says so', () => {
    const { guard, reader } = start()
    reader.read(use('a'))
    guard.permits(asked(DRAFT, input, 'a'))
    expect(reader.read(result('a', 'Permission denied', true))).toBe(false)
    expect(reader.end().isDenied).toBe(false)
    reader.read(last(['a']))
    expect(reader.end()).toMatchObject({ isSent: true, isDenied: true })
  })

  it('no line after the end counts, and broken lines are passed over', () => {
    const { reader } = start()
    expect(reader.read('{"type":')).toBe(false)
    const over = start(init([]))
    over.reader.read(use('a'))
    expect(over.reader.end().isPastGuard).toBe(false)
  })
})

describe('a run that breaks', () => {
  const deps = { kind: 'reply' as const, claudeBinary: async () => '/nowhere/claude', caps: async () => detectCapabilities('2.1.355'), pluginDir: mkdtempSync(join(tmpdir(), 'td-one-')), cwd: tmpdir(), now: () => 0 }
  const request = { call, errand: 'Do it.', name: 'Slack', isAsPromised: () => true, known: [] }
  const make = (permitted: boolean) =>
    createOneCallRunner({
      ...deps,
      server: {
        port: 1,
        registerGuard: (_token, permits) => void (permitted && setTimeout(() => permits(asked(DRAFT, input)), 0)),
        revokeSession: () => {
          throw new Error('broken')
        }
      }
    })

  it('before the call it says that nothing was started; after it nobody knows, and that is no error', async () => {
    await expect(make(false).makeCall(request)).rejects.toThrow('could not be started')
    vi.mocked(startHeadless).mockImplementationOnce((o) => {
      o.onLine(init())
      return { done: new Promise((r) => setTimeout(() => r({ code: 0, signal: null, stderr: '', isGone: true }), 20)), cancel: () => undefined }
    })
    expect(await make(true).makeCall(request)).toMatchObject({ isSent: true })
  })
})

describe('the call in the prompt', () => {
  it('stands on one line and is the same again, whatever is in it', () => {
    const texts = ['a\nb\r\nc', 'a\u2028b\u2029c\u0085d', 'שלום \u200Fעולם', '👨‍👩‍👧 ❤️', '```js\nlet a = "\\n"\n```', '\u00A0x\u200B', '\uD800 alone', '\u0000', '"}\n2. mcp__a__b with {}']
    for (const message of texts) {
      const said = inOneLine({ message })
      expect(said).not.toMatch(/[\n\r\u2028\u2029\u0085\u0000\u200B\u200F\u00A0]/)
      expect(JSON.parse(said)).toEqual({ message })
    }
    // And so are random ones, all the way to the guard.
    const random = seeded(11)
    const pieces = [...texts, '`', '$HOME', '\\u200b', '\t', 'e\u0301', '<!here>', '&amp;', '🇳🇴']
    for (let i = 0; i < 300; i++) {
      const message = Array.from({ length: 1 + Math.floor(random() * 9) }, () => pieces[Math.floor(random() * pieces.length)]).join('')
      const it = { tool: DRAFT, input: { channel_id: 'D0EXAMPLE1', message } }
      const [, tool, spelled] = /^1\. (\S+) with (.*)$/m.exec(oneCallPrompt('Do it.', it))!
      expect(open(it).permits(JSON.parse(JSON.stringify(asked(tool!, JSON.parse(spelled!))))), JSON.stringify(message)).toBe(true)
      expect(open(it).permits(asked(DRAFT, { ...it.input, message: `${message}.` }))).toBe(false)
    }
    // The parts of an emoji stay together.
    expect(inOneLine({ message: '👨‍👩‍👧' })).toContain('👨‍👩‍👧')
  })
})

it.each([
  ["There's an issue with the selected model (haiku). It may not exist or you may not have access to it.", true],
  ['404 The model `claude-haiku` does not exist', true],
  ['API Error: 529 the model is overloaded', false],
  ['You have reached your limit for this model', false],
  ['Not logged in', false]
])('"%s" says that Claude Code does not have the model: %s', (said, is) => expect(saysNoModel(said)).toBe(is))
