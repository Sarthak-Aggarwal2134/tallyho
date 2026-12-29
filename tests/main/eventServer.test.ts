import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { parseHookEvent, type TdEvent } from '@shared/events'
import { slackLinks } from '@shared/slackConversation'
import { HOOK_WAIT_MS, startEventServer, type Caller, type EventServer, type ToolHandlers } from '../../src/main/server/eventServer'
import { applyInboxItem } from '../../src/main/watcher/inbox'

const fixtures = readFileSync(join(__dirname, '../fixtures/hooks/spike-2026-12-21.jsonl'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l) as { t: number; event: string; body: unknown })
  .filter((f) => !f.event.startsWith('mcp:'))

const summaryInput = {
  why: { short: 'why' },
  what: { short: 'what' },
  sideEffects: { short: 'side' },
  architecture: { short: 'arch' },
  impact: { short: 'impact' }
}

let events: TdEvent[]
let eventTickets: string[]
let tools: {
  updateSummary: Mock<ToolHandlers['updateSummary']>
  addToInbox: Mock<ToolHandlers['addToInbox']>
  syncJira: Mock<ToolHandlers['syncJira']>
}
let server: EventServer
const url = (p: string) => `http://127.0.0.1:${server.port}${p}`
let tokens: Record<string, string> = {}
/** A fresh per-process token for `sessionId`, bound to a ticket like the session manager's (none: a watcher run's). */
const tokenFor = (sessionId: string, ticketId: string | undefined): string => {
  const t = `tok-${sessionId}-${Math.random().toString(16).slice(2)}`
  server.registerSession(t, sessionId, ticketId)
  tokens[sessionId] = t
  return t
}
const auth = (sessionId = 'sess-default', ticketId: string | undefined = `ticket-of-${sessionId}`) => ({
  authorization: `Bearer ${tokens[sessionId] ?? tokenFor(sessionId, ticketId)}`
})
const runAuth = (sessionId: string) => ({ authorization: `Bearer ${tokens[sessionId] ?? tokenFor(sessionId, undefined)}` })

beforeEach(async () => {
  events = []
  eventTickets = []
  tokens = {}
  tools = {
    updateSummary: vi.fn<ToolHandlers['updateSummary']>(async () => 'saved'),
    addToInbox: vi.fn<ToolHandlers['addToInbox']>(async () => 'added'),
    syncJira: vi.fn<ToolHandlers['syncJira']>(async () => 'synced')
  }
  server = await startEventServer({
    onEvent: (e, ticketId) => {
      events.push(e)
      eventTickets.push(ticketId)
    },
    tools
  })
})
afterEach(async () => {
  await server.close()
})

async function connect(headers: Record<string, string>): Promise<Client> {
  const client = new Client({ name: 'test', version: '0.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(url('/mcp')), { requestInit: { headers } }))
  return client
}

describe('hooks', () => {
  it('turns every fixture line into the same events as parseHookEvent', async () => {
    const expected: TdEvent[] = []
    for (const f of fixtures) {
      const sid = (f.body as { session_id: string }).session_id
      const res = await fetch(url(`/hook/${f.event}`), { method: 'POST', headers: { ...auth(sid), 'content-type': 'application/json' }, body: JSON.stringify(f.body) })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({})
      const e = parseHookEvent(f.event, f.body, 0)
      if (e) expected.push(e)
    }
    expect(expected.length).toBeGreaterThan(0)
    const strip = (list: TdEvent[]) => list.map((e) => ({ ...e, at: 0 }))
    expect(strip(events)).toEqual(strip(expected))
  })

  it('a PostToolUseFailure hook ends the call as failed', async () => {
    const body = { session_id: 's', tool_name: 'Bash', tool_use_id: 'u', error: 'Exit code 1\nboom' }
    const res = await fetch(url('/hook/PostToolUseFailure'), { method: 'POST', headers: { ...auth(), 'content-type': 'application/json' }, body: JSON.stringify(body) })
    expect(res.status).toBe(200)
    expect(events).toMatchObject([{ kind: 'tool-end', toolUseId: 'u', ok: false, error: 'Exit code 1' }])
  })

  it('gives Claude what it is to know with a prompt, asked after the prompt was written down, and with no other event', async () => {
    await server.close()
    const asked: string[] = []
    server = await startEventServer({
      onEvent: (e) => void events.push(e),
      contextFor: (e, ticketId) => {
        asked.push(`${ticketId} ${e.kind} after ${events.length}`)
        return asked.length === 1 ? 'The folder "was" made again.' : undefined
      },
      tools
    })
    const post = async (event: string, body: object, token = auth('s', 'T1')): Promise<unknown> =>
      (await fetch(url(`/hook/${event}`), { method: 'POST', headers: { ...token, 'content-type': 'application/json' }, body: JSON.stringify({ session_id: 's', ...body }) })).json()
    expect(await post('Stop', {})).toEqual({})
    expect(await post('UserPromptSubmit', { prompt: 'go on' })).toEqual({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: 'The folder "was" made again.' } })
    expect(await post('UserPromptSubmit', { prompt: 'and on' })).toEqual({})
    expect(asked).toEqual(['T1 prompt after 2', 'T1 prompt after 3'])
  })

  it.each([
    ['that ends', () => new Promise<void>((r) => setTimeout(r, 200)), 180, 900],
    ['that never ends', () => new Promise<void>(() => undefined), HOOK_WAIT_MS - 100, HOOK_WAIT_MS + 1500],
    ['that fails', () => Promise.reject(new Error('no')), 0, 900]
  ])('waits HOOK_WAIT_MS at most for work %s, and answers 200 {} all the same', async (_name, work, least, most) => {
    const other = await startEventServer({ onEvent: work, tools })
    try {
      other.registerSession('tok-wait', 's', 'T')
      const at = performance.now()
      const res = await fetch(`http://127.0.0.1:${other.port}/hook/PreToolUse`, { method: 'POST', headers: { authorization: 'Bearer tok-wait' }, body: JSON.stringify({ session_id: 's', tool_name: 'Bash', tool_use_id: 'u', tool_input: { command: 'npm test' } }) })
      expect([res.status, await res.json()]).toEqual([200, {}])
      expect(performance.now() - at).toBeGreaterThanOrEqual(least)
      expect(performance.now() - at).toBeLessThan(most)
    } finally {
      await other.close()
    }
  })

  it('answers 200 {} for invalid JSON and emits nothing', async () => {
    const res = await fetch(url('/hook/Stop'), { method: 'POST', headers: auth(), body: '{not json' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({})
    expect(events).toEqual([])
  })
})

describe('per-process tokens bound to a ticket (R18, I3)', () => {
  const post = (path: string, headers: Record<string, string>, body: unknown) =>
    fetch(url(path), { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) })

  it("a ticket's token speaks for its ticket whatever session id the hook carries (/clear starts a new one)", async () => {
    const res = await post('/hook/Stop', auth('A', 'T1'), { session_id: 'after-clear', hook_event_name: 'Stop' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({})
    expect(events).toMatchObject([{ kind: 'turn-stop', sessionId: 'after-clear' }])
    expect(eventTickets).toEqual(['T1'])
  })

  it('a change of the model comes through as any hook does', async () => {
    const res = await post('/hook/PostModelSwitch', auth('A', 'T1'), { session_id: 'A', hook_event_name: 'PostModelSwitch', from_model: 'claude-opus-5-6', to_model: 'claude-sonnet-5-6', source: 'command' })
    expect([res.status, await res.json()]).toEqual([200, {}])
    expect(events).toMatchObject([{ kind: 'model-switched', sessionId: 'A', model: 'claude-sonnet-5-6' }])
  })

  it("a ticket's token never speaks for another ticket, even naming that ticket's session", async () => {
    auth('B', 'T2')
    await post('/hook/Stop', auth('A', 'T1'), { session_id: 'B', hook_event_name: 'Stop' })
    expect(eventTickets).toEqual(['T1'])
  })

  it("a watcher run's token posts no hooks: 200 {} and the event is dropped", async () => {
    const res = await post('/hook/Stop', runAuth('run-1'), { session_id: 'run-1', hook_event_name: 'Stop' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({})
    expect(events).toEqual([])
  })

  it("a ticket's token calls add_to_inbox as its ticket, never as a watcher run", async () => {
    const client = await connect(auth('A', 'T1'))
    await client.callTool({ name: 'add_to_inbox', arguments: { channel: 'c', author: 'a', permalink: 'p', threadTs: '1', text: 't' } })
    expect(tools.addToInbox).toHaveBeenCalledWith(expect.anything(), { sessionId: 'A', ticketId: 'T1' })
    await client.close()
  })

  it('registering the same token again records the conversation the process is in now', async () => {
    const headers = auth('A', 'T1')
    server.registerSession(tokens['A'] as string, 'after-clear', 'T1')
    const client = await connect(headers)
    await client.callTool({ name: 'update_summary', arguments: summaryInput })
    expect(tools.updateSummary).toHaveBeenCalledWith({ sessionId: 'after-clear', ticketId: 'T1' }, summaryInput)
    await client.close()
  })

  it('a revoked token gets 401 on both routes', async () => {
    const headers = auth('A')
    server.revokeSession(tokens['A'] as string)
    expect((await post('/hook/Stop', headers, { session_id: 'A' })).status).toBe(401)
    expect((await post('/mcp', headers, {})).status).toBe(401)
  })

  it('an unknown token gets 401', async () => {
    expect((await post('/hook/Stop', { authorization: 'Bearer nope' }, { session_id: 'A' })).status).toBe(401)
  })
})

describe("the guard's route fails closed", () => {
  const DENIED = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: expect.any(String) as string } }
  const asked = { hook_event_name: 'PreToolUse', tool_name: 't', tool_input: {}, tool_use_id: 'u' }
  const ask = async (headers: Record<string, string>, body: string | undefined = JSON.stringify(asked), init: RequestInit = {}): Promise<unknown> => {
    const res = await fetch(url('/jira-guard'), { method: 'POST', headers, body, ...init })
    // Claude Code takes any other status for a failure of the hook, and any other body for no answer.
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/json')
    return res.json()
  }
  const permits = vi.fn<(body: unknown) => boolean>()
  const guarded = { authorization: 'Bearer guard-token' }

  beforeEach(() => {
    permits.mockReset().mockReturnValue(true)
    server.registerGuard('guard-token', permits)
  })

  it('a call that the guard permits goes on to the usual permission check: {} and never "allow"', async () => {
    expect(await ask(guarded)).toEqual({})
    expect(permits).toHaveBeenCalledWith(asked)
  })

  it('one of a tool that no rule allows is allowed by the guard itself, and only when the guard permits it', async () => {
    server.registerGuard('guard-token', permits, ['t'])
    expect(await ask(guarded)).toEqual({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: expect.any(String) as string } })
    expect(await ask(guarded, JSON.stringify({ ...asked, tool_name: 'other' }))).toEqual({})
    for (const no of [false, 'allow', undefined]) {
      permits.mockReturnValue(no as unknown as boolean)
      expect(await ask(guarded)).toEqual(DENIED)
    }
  })

  it.each<[string, () => boolean]>([
    ['says no', () => false],
    ['fails', () => { throw new Error('boom') }],
    ['says something else', () => 'yes' as unknown as boolean],
    ['says nothing', () => undefined as unknown as boolean],
    ['answers later', () => Promise.resolve(true) as unknown as boolean]
  ])('denies when the guard %s', async (_name, answer) => {
    permits.mockImplementation(answer)
    expect(await ask(guarded)).toEqual(DENIED)
  })

  it.each([
    ['bad JSON', '{not json'],
    ['no body', ''],
    ['half a body', '{"tool_name":'],
    ['a body over the limit', JSON.stringify({ ...asked, tool_input: { x: 'x'.repeat(2 * 1024 * 1024) } })]
  ])('denies %s, and does not ask the guard', async (_name, body) => {
    expect(await ask(guarded, body)).toEqual(DENIED)
    expect(permits).not.toHaveBeenCalled()
  })

  it.each<[string, () => Record<string, string>]>([
    ['no token', () => ({})],
    ['an unknown one', () => ({ authorization: 'Bearer nope' })],
    ['an empty one, as when the variable is not set', () => ({ authorization: 'Bearer ' })],
    ["a ticket's", () => auth('A', 'T1')],
    ["a watcher run's", () => runAuth('run-1')]
  ])('denies with %s', async (_name, headers) => {
    expect(await ask(headers())).toEqual(DENIED)
    expect(permits).not.toHaveBeenCalled()
  })

  it('denies another method, and a token that was given back', async () => {
    expect(await ask(guarded, undefined, { method: 'GET', body: undefined })).toEqual(DENIED)
    server.revokeSession('guard-token')
    expect(await ask(guarded)).toEqual(DENIED)
  })

  it('denies when the run ends while its question is still on the way', async () => {
    const { request } = await import('node:http')
    const text = JSON.stringify(asked)
    const answer = new Promise<unknown>((resolve, reject) => {
      const req = request(url('/jira-guard'), { method: 'POST', headers: { ...guarded, 'content-length': text.length } }, (res) => {
        let said = ''
        res.on('data', (c: Buffer) => (said += c.toString())).on('end', () => resolve(JSON.parse(said)))
      })
      req.on('error', reject)
      req.write(text.slice(0, 10))
      setTimeout(() => {
        server.revokeSession('guard-token')
        req.end(text.slice(10))
      }, 50)
    })
    expect(await answer).toEqual(DENIED)
    expect(permits).not.toHaveBeenCalled()
  })

  it("the guard's token opens nothing else: no hook, and no tool of the app", async () => {
    const post = (path: string) => fetch(url(path), { method: 'POST', headers: { ...guarded, 'content-type': 'application/json' }, body: JSON.stringify({ session_id: 's', hook_event_name: 'Stop' }) })
    expect((await post('/hook/Stop')).status).toBe(401)
    expect((await post('/mcp')).status).toBe(401)
    expect(events).toEqual([])
    await expect(connect(guarded)).rejects.toThrow()
    for (const tool of Object.values(tools)) expect(tool).not.toHaveBeenCalled()
  })

  it('each run has its own guard', async () => {
    const other = vi.fn(() => false)
    server.registerGuard('other-token', other)
    expect(await ask({ authorization: 'Bearer other-token' })).toEqual(DENIED)
    expect(await ask(guarded)).toEqual({})
    expect([permits, other].map((g) => g.mock.calls.length)).toEqual([1, 1])
  })
})

describe('the tool of a check of Microsoft Teams', () => {
  const report = { kind: 'group', place: 'Release crew', chatId: '19:0123456789abcdef0123456789abcdef@thread.v2', messageId: '1700000060227', author: 'Jane Doe', text: 'hello' }
  const addTeamsMessage = vi.fn<NonNullable<ToolHandlers['addTeamsMessage']>>(async () => 'added')
  beforeEach(() => {
    addTeamsMessage.mockClear()
    Object.assign(tools, { addTeamsMessage, isTeamsCheck: ({ sessionId, ticketId }: Caller) => sessionId === 'teams-run' && ticketId === undefined })
  })

  it('is offered to that check alone, and nothing else is offered to it', async () => {
    const namesFor = async (headers: Record<string, string>): Promise<string[]> => (await (await connect(headers)).listTools()).tools.map((t) => t.name)
    expect(await namesFor(runAuth('teams-run'))).toEqual(['add_teams_message'])
    for (const headers of [runAuth('slack-run'), auth('s', 'ABC-1')]) expect(await namesFor(headers)).toEqual(['update_summary', 'add_to_inbox', 'sync_jira'])
    const slack = await connect(runAuth('slack-run'))
    expect((await slack.callTool({ name: 'add_teams_message', arguments: report }).catch(() => ({ isError: true }))).isError).toBe(true)
    const teams = await connect(runAuth('teams-run'))
    expect((await teams.callTool({ name: 'add_to_inbox', arguments: { channel: 'c', author: 'a', permalink: 'p', threadTs: '1', text: 't' } }).catch(() => ({ isError: true }))).isError).toBe(true)
    expect([addTeamsMessage, tools.addToInbox].map((f) => f.mock.calls.length)).toEqual([0, 0])
  })

  it('takes a report without messages, cuts what is too long, and leaves out a message that it cannot read', async () => {
    const client = await connect(runAuth('teams-run'))
    expect((await client.callTool({ name: 'add_teams_message', arguments: report })).isError).toBeFalsy()
    expect(addTeamsMessage).toHaveBeenLastCalledWith({ ...report, messages: [] }, { sessionId: 'teams-run' })
    const messages = [{ id: '1700000060227', author: 'Jane Doe', text: 'x'.repeat(9000), cut: true, mentionsMe: 'yes' }, { author: 'nobody' }, 5, { id: '1700000120227' }]
    expect((await client.callTool({ name: 'add_teams_message', arguments: { ...report, messages } })).isError).toBeFalsy()
    const [taken] = addTeamsMessage.mock.lastCall!
    expect(taken.messages).toEqual([{ id: '1700000060227', author: 'Jane Doe', text: `${'x'.repeat(1999)}…`, cut: true }, { id: '1700000120227', author: '', text: '' }])
  })

  it('says why a report was not taken', async () => {
    addTeamsMessage.mockRejectedValueOnce(new Error('no such chat'))
    const client = await connect(runAuth('teams-run'))
    expect(await client.callTool({ name: 'add_teams_message', arguments: report })).toMatchObject({ isError: true, content: [{ text: 'no such chat' }] })
    expect((await client.callTool({ name: 'add_teams_message', arguments: { ...report, kind: 'meeting' } })).isError).toBe(true)
  })
})

describe('auth and routing', () => {
  it('rejects a missing token with 401', async () => {
    const res = await fetch(url('/hook/Stop'), { method: 'POST', body: '{}' })
    expect(res.status).toBe(401)
    expect(events).toEqual([])
  })

  it('rejects a wrong token with 401', async () => {
    const res = await fetch(url('/mcp'), { method: 'POST', headers: { authorization: 'Bearer nope' }, body: '{}' })
    expect(res.status).toBe(401)
  })

  it('answers 404 for unknown routes', async () => {
    expect((await fetch(url('/nope'), { headers: auth() })).status).toBe(404)
  })

  it('rejects a 2 MB body with 413 on both routes', async () => {
    const big = 'x'.repeat(2 * 1024 * 1024)
    for (const p of ['/hook/Stop', '/mcp']) {
      const res = await fetch(url(p), { method: 'POST', headers: auth(), body: big })
      expect(res.status).toBe(413)
    }
    expect(events).toEqual([])
  })

  it('listens on loopback only', async () => {
    const { createConnection } = await import('node:net')
    const addr = await new Promise<string>((resolve, reject) => {
      const s = createConnection({ port: server.port, host: '127.0.0.1' }, () => {
        resolve(s.remoteAddress ?? '')
        s.destroy()
      })
      s.on('error', reject)
    })
    expect(addr).toBe('127.0.0.1')
    const { networkInterfaces } = await import('node:os')
    const external = Object.values(networkInterfaces())
      .flat()
      .find((i) => i && !i.internal && i.family === 'IPv4')
    if (external) {
      const reachable = await new Promise<boolean>((resolve) => {
        const s = createConnection({ port: server.port, host: external.address, timeout: 500 }, () => {
          s.destroy()
          resolve(true)
        })
        s.on('timeout', () => {
          s.destroy()
          resolve(false)
        })
        s.on('error', () => resolve(false))
      })
      expect(reachable).toBe(false)
    }
  })
})

describe('mcp', () => {
  it('lists the three tools', async () => {
    const client = await connect(auth())
    const { tools: listed } = await client.listTools()
    expect(listed.map((t) => t.name).sort()).toEqual(['add_to_inbox', 'sync_jira', 'update_summary'])
    await client.close()
  })

  it('update_summary gets the ticket and session its token belongs to', async () => {
    const client = await connect(auth('s1', 'T1'))
    const result = await client.callTool({ name: 'update_summary', arguments: summaryInput })
    expect(result.isError).toBeFalsy()
    expect(tools.updateSummary).toHaveBeenCalledWith({ sessionId: 's1', ticketId: 'T1' }, summaryInput)
    await client.close()
  })

  it("add_to_inbox and sync_jira get a watcher run's identity from its token", async () => {
    const client = await connect(runAuth('sess-w'))
    const inbox = { channel: 'c', author: 'a', permalink: 'p', threadTs: '1', text: 't' }
    const jira = { tickets: [{ key: 'A-1', title: 't', status: 's', url: 'u', updated: 'now' }] }
    expect((await client.callTool({ name: 'add_to_inbox', arguments: inbox })).isError).toBeFalsy()
    expect((await client.callTool({ name: 'sync_jira', arguments: jira })).isError).toBeFalsy()
    expect(tools.addToInbox).toHaveBeenCalledWith(inbox, { sessionId: 'sess-w' })
    expect(tools.syncJira).toHaveBeenCalledWith(jira, { sessionId: 'sess-w' })
    await client.close()
  })

  it('add_to_inbox takes the messages of a thread: long texts and lists are cut, never refused', async () => {
    const client = await connect(runAuth('sess-w'))
    const listed = (await client.listTools()).tools.find((t) => t.name === 'add_to_inbox')
    const schema = JSON.stringify(listed?.inputSchema)
    for (const said of ['"messages"', 'oldest first', '"mine"', '"mentionsMe"', 'team handle', 'reply inside a thread, also in a direct message']) expect(schema).toContain(said)
    const message = (n: number, over = {}) => ({ ts: `17000${String(n).padStart(5, '0')}.000100`, author: 'maya', text: `message ${n}`, ...over })
    const base = { channel: 'c', author: 'a', permalink: 'p', threadTs: '1', text: 't' }
    const messages = [message(0, { mine: 'yes', mentionsMe: true, text: 'x'.repeat(9000) }), ...Array.from({ length: 249 }, (_, i) => message(i + 1))]
    const r = await client.callTool({ name: 'add_to_inbox', arguments: { ...base, text: 'y'.repeat(90_000), author: 'z'.repeat(5000), messages } })
    expect(r.isError).toBeFalsy()
    const [input] = tools.addToInbox.mock.calls[0]!
    expect(input.text).toHaveLength(4000)
    expect(input.author).toHaveLength(200)
    expect(input.messages).toHaveLength(200)
    expect(input.messages![0]).toMatchObject({ ts: message(0).ts, mentionsMe: true })
    expect(input.messages![0]!.mine).toBeUndefined()
    expect(input.messages![0]!.text).toHaveLength(2000)
    expect(input.messages!.slice(1)).toEqual(messages.slice(-199))
    await client.close()
  })

  it('a text that is cut says so, so an address at its end is no link once the inbox has cleaned it; a permalink gets no such mark', async () => {
    const client = await connect(runAuth('sess-w'))
    const [address, link] = ['https://a.test/a-long-address/that-goes-on', 'https://x.slack.com/archives/C0123ABCD/p1700000000000100']
    const message = `a\r\nb ${'word '.repeat(394)}${address}`
    const alone = `a\n\n${'word '.repeat(794)}${address}`
    const base = { channel: 'c', author: 'a', threadTs: '1' }
    const arg = [
      { ...base, permalink: link, text: message, messages: [{ ts: '1700000000.000100', author: 'a', text: message, mentionsMe: true }] },
      { ...base, permalink: '', text: alone },
      { ...base, permalink: `${link}?${'x'.repeat(3000)}`, text: 'short' }
    ]
    for (const item of arg) await client.callTool({ name: 'add_to_inbox', arguments: item })
    const [thread, text, long] = tools.addToInbox.mock.calls.map(([input]) => input)
    for (const item of [thread!, text!]) {
      const { ticket } = applyInboxItem([], item, 1_700_000_100_000)
      expect(ticket.slack?.messages?.[0]?.text ?? ticket.description).toMatch(/https:\/\/a\.test\/a-long[^ ]*\u2026$/)
      expect(slackLinks(ticket)).toEqual([])
    }
    expect(long!.permalink).toHaveLength(2000)
    expect(long!.permalink).toMatch(/x$/)
    await client.close()
  })

  it("add_to_inbox asks for a name as the channel, the other person's for a direct message, and still takes an id", async () => {
    const client = await connect(runAuth('sess-w'))
    const listed = (await client.listTools()).tools.find((t) => t.name === 'add_to_inbox')
    const { channel } = listed?.inputSchema.properties as Record<string, { description?: string }>
    expect(channel?.description).toMatch(/direct message.*other person's name.*group conversation.*names.*[Nn]ever an id/)
    const item = { channel: 'D0123ABCD', author: 'a', permalink: 'p', threadTs: '1', text: 't' }
    expect((await client.callTool({ name: 'add_to_inbox', arguments: item })).isError).toBeFalsy()
    expect(tools.addToInbox).toHaveBeenCalledWith(item, { sessionId: 'sess-w' })
    await client.close()
  })

  it('add_to_inbox does not ask for a threadTs beside the link: a report without one is taken, and Claude Code is told so', async () => {
    const client = await connect(runAuth('sess-w'))
    const listed = (await client.listTools()).tools.find((t) => t.name === 'add_to_inbox')
    expect(listed?.inputSchema.required).toEqual(['channel', 'author', 'permalink', 'text'])
    const item = { channel: 'c', author: 'a', permalink: 'p', text: 't' }
    for (const threadTs of [{}, { threadTs: null }, { threadTs: 5 }]) {
      expect((await client.callTool({ name: 'add_to_inbox', arguments: { ...item, ...threadTs } })).isError).toBeFalsy()
      expect(tools.addToInbox).toHaveBeenLastCalledWith({ ...item, threadTs: '' }, { sessionId: 'sess-w' })
    }
    await client.close()
  })

  it('add_to_inbox leaves out a message without a usable ts, and keeps one without text: its marks still count', async () => {
    const client = await connect(runAuth('sess-w'))
    const good = { ts: '1700000001.000100', author: 'maya', text: 'can you look?', mentionsMe: true }
    const file = { ts: '1700000002.000100', author: 'me', mine: true, threadTs: '1700000001.000100' }
    const messages = [good, null, 'odd', { ...good, ts: 1700000003.0001 }, { text: 'no ts' }, file, { ts: '1700000004.000100', text: 5, author: null, threadTs: 'general' }]
    const r = await client.callTool({ name: 'add_to_inbox', arguments: { channel: 'c', author: 'a', permalink: 'p', threadTs: '1', text: 't', messages } })
    expect(r.isError).toBeFalsy()
    const [input] = tools.addToInbox.mock.calls[0]!
    expect(input.messages).toEqual([good, { ...file, text: '' }, { ts: '1700000004.000100', author: '', text: '' }])
    await client.close()
  })

  it('sync_jira takes when a ticket was created; an assigned time from a model goes no further, and an odd value costs only itself', async () => {
    const client = await connect(runAuth('sess-w'))
    const base = { key: 'A-1', title: 't', status: 's', url: 'u', updated: 'now' }
    const listed = (await client.listTools()).tools.find((t) => t.name === 'sync_jira')
    expect(JSON.stringify(listed?.inputSchema)).toContain('"created"')
    expect(JSON.stringify(listed?.inputSchema)).not.toContain('"assigned"')
    const created = '2026-12-01T09:30:00.000+0530'
    const tickets = [{ ...base, created, assigned: '2026-12-02T00:00:00Z' }, { ...base, key: 'A-2', created: 5 }]
    expect((await client.callTool({ name: 'sync_jira', arguments: { tickets } })).isError).toBeFalsy()
    const [input] = tools.syncJira.mock.calls[0]!
    expect(input.tickets[0]).toEqual({ ...base, created })
    expect(input.tickets[0]).not.toHaveProperty('assigned')
    expect(input.tickets[1]?.created).toBeUndefined()
    await client.close()
  })

  it('sync_jira takes a ticket without an address, as the new Jira connector gives none: the app finds the link itself', async () => {
    const client = await connect(runAuth('sess-w'))
    const base = { key: 'SHOP-214', title: 't', status: 's', updated: 'now' }
    const tickets = [base, { ...base, key: 'SHOP-215', url: null }, { ...base, key: 'SHOP-216', url: 'https://example.atlassian.net/browse/SHOP-216' }]
    expect((await client.callTool({ name: 'sync_jira', arguments: { tickets } })).isError).toBeFalsy()
    expect(tools.syncJira.mock.calls[0]![0].tickets.map((t) => t.url)).toEqual(['', '', 'https://example.atlassian.net/browse/SHOP-216'])
    await client.close()
  })

  it('a forged x-td-session header changes nothing: identity comes from the token (R18)', async () => {
    const client = await connect({ ...auth('ticket-session', 'T1'), 'x-td-session': 'watcher-session' })
    const inbox = { channel: 'c', author: 'a', permalink: 'p', threadTs: '1', text: 't' }
    await client.callTool({ name: 'add_to_inbox', arguments: inbox })
    await client.callTool({ name: 'update_summary', arguments: summaryInput })
    expect(tools.addToInbox).toHaveBeenCalledWith(inbox, { sessionId: 'ticket-session', ticketId: 'T1' })
    expect(tools.updateSummary).toHaveBeenCalledWith({ sessionId: 'ticket-session', ticketId: 'T1' }, summaryInput)
    await client.close()
  })

  it('turns a throwing handler into a tool error and keeps serving', async () => {
    tools.syncJira.mockRejectedValueOnce(new Error('boom'))
    const client = await connect(auth())
    const result = await client.callTool({ name: 'sync_jira', arguments: { tickets: [] } })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain('boom')
    expect((await client.listTools()).tools).toHaveLength(3)
    await client.close()
  })
})
