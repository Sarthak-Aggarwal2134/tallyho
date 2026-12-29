// The request that Claude Code's hook holds open for a question, over the real local server, with the log's own hook beside it.
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TdEvent } from '@shared/events'
import { IPC } from '@shared/ipc'
import { MAX_WHY_CHARS, type HeldQuestion, type QuestionResult } from '@shared/questions'
import { writePlugin } from '../../src/main/claude/plugin'
import { registerQuestionIpc } from '../../src/main/questions/questionIpc'
import { startEventServer, type EventServer } from '../../src/main/server/eventServer'
import { ALLOWED, questionWorld, SESSION, settled } from './questionWorld'

let server: EventServer
let world: ReturnType<typeof questionWorld>
let events: TdEvent[]
let plans: number
const noTool = async (): Promise<string> => ''

beforeEach(async () => {
  world = questionWorld()
  events = []
  plans = 0
  server = await startEventServer({
    onEvent: (e, id) => {
      events.push(e)
      world.desk.onEvent(id, e)
    },
    onPlan: () => void plans++,
    onQuestion: world.desk.hold,
    tools: { updateSummary: noTool, addToInbox: noTool, syncJira: noTool }
  })
  server.registerSession('tok', SESSION, 'T1')
})
afterEach(async () => server.close().catch(() => undefined))

const body = (over: Record<string, unknown> = {}): string => JSON.stringify({ session_id: SESSION, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm test' }, ...over })
const post = (path: string, text: string, o: { token?: string; signal?: AbortSignal } = {}): Promise<Response> =>
  fetch(`http://127.0.0.1:${server.port}${path}`, { method: 'POST', headers: { authorization: `Bearer ${o.token ?? 'tok'}`, 'content-type': 'application/json' }, body: text, ...(o.signal && { signal: o.signal }) })
/** The answer when there is one by now. */
async function soon(asked: Promise<Response>): Promise<unknown> {
  const waits = Symbol()
  const first = await Promise.race([asked, settled(150).then(() => waits)])
  return first === waits ? 'waits' : [(first as Response).status, await (first as Response).text()]
}
/** The two hooks of a question, at the same moment as Claude Code runs them. */
const ask = (text = body(), o: { signal?: AbortSignal } = {}): Promise<Response> => {
  void post('/hook/PermissionRequest', text)
  return post('/question', text, o)
}
const held = (): HeldQuestion[] => world.held()

describe('the tool `update_summary` of the app', () => {
  const own = body({ tool_name: 'mcp__plugin_tallyho_tallyho__update_summary', tool_input: { what: 'x' } })
  /** Where the plugin that was written sends a PermissionRequest of this tool: the log's hook first, then the held ones. */
  async function hooksOf(questionHook: boolean): Promise<string[]> {
    const dir = await mkdtemp(join(tmpdir(), 'td-hooks-'))
    await writePlugin(dir, { port: server.port, planHook: questionHook, questionHook })
    const { hooks } = JSON.parse(await readFile(join(dir, 'hooks', 'hooks.json'), 'utf8')) as { hooks: { PermissionRequest: Array<{ matcher?: string; hooks: Array<{ url: string }> }> } }
    return hooks.PermissionRequest.filter((h) => h.matcher === undefined).map((h) => h.hooks[0]!.url.slice(`http://127.0.0.1:${server.port}`.length))
  }

  it.each(['the log first', 'the desk first'])('is allowed at once and is in no list, %s', async (order) => {
    const [log, desk] = await hooksOf(true)
    const call = world.call('mcp__plugin_tallyho_tallyho__update_summary', { what: 'x' })
    const asked = order === 'the log first' ? [await post(log!, own), await post(desk!, own)] : [await post(desk!, own), await post(log!, own)].reverse()
    expect([await asked[0]!.text(), await asked[1]!.text()]).toEqual(['{}', ALLOWED])
    await settled()
    expect([call.tool.endsWith('update_summary'), events, world.held(), world.logged]).toEqual([true, [], [], []])
  })

  it('leaves every other tool of the app in the log', async () => {
    const [log] = await hooksOf(true)
    await post(log!, body({ tool_name: 'mcp__plugin_tallyho_tallyho__add_to_inbox', tool_input: {} }))
    expect(events.map((e) => e.kind)).toEqual(['permission-request'])
  })

  it('is as any other where no hook of the app can answer', async () => {
    const hooks = await hooksOf(false)
    expect(hooks).toHaveLength(1)
    await post(hooks[0]!, own)
    expect(events.map((e) => e.kind)).toEqual(['permission-request'])
  })
})

describe('the question of a session', () => {
  it('waits, adds no event of its own, and is answered by the click', async () => {
    const asked = ask()
    expect(await soon(asked)).toBe('waits')
    expect(events.map((e) => e.kind)).toEqual(['permission-request'])
    expect(world.desk.allowOnce('T1', held()[0]!.id)).toEqual({ ok: true })
    expect(await soon(asked)).toEqual([200, ALLOWED])
    // Once more, and when the process ends: nothing.
    server.revokeSession('tok')
    expect(world.logged).toHaveLength(1)
  })

  it('several wait at the same time, and each gets its own answer', async () => {
    const one = ask(body({ tool_input: { command: 'one' } }))
    const two = ask(body({ tool_input: { command: 'two' } }))
    expect([await soon(one), await soon(two)]).toEqual(['waits', 'waits'])
    const idOf = (command: string): string => held().find((h) => h.json!.includes(command))!.id
    expect(world.desk.sayNo('T1', idOf('two'), 'not now').ok).toBe(true)
    expect([await soon(one), await soon(two)]).toEqual(['waits', [200, expect.stringContaining('"behavior":"deny","message":') as string]])
    server.revokeSession('tok')
    expect(await soon(one)).toEqual([200, '{}'])
  })

  it.each([
    ['broken', '{ "tool_name": '],
    ['empty', ''],
    ['no object', '5'],
    ['larger than the server takes', body({ tool_input: { command: 'x'.repeat(1_100_000) } })],
    ['of a helper', body({ agent_id: 'a1' })],
    ['a plan', body({ tool_name: 'ExitPlanMode' })]
  ])('a body that is %s is left to the terminal at once', async (_name, text) => {
    expect(await soon(post('/question', text))).toEqual([200, '{}'])
    expect(plans).toBe(0)
  })

  it('is taken from the process of a ticket only', async () => {
    server.registerSession('run', 'r')
    expect(await soon(post('/question', body(), { token: 'run' }))).toEqual([200, '{}'])
    expect((await post('/question', body(), { token: 'other' })).status).toBe(401)
  })

  it('is let go when the token of its process ends: at its end, Mark done and a quit', async () => {
    const asked = ask()
    await soon(asked)
    server.revokeSession('tok')
    expect([await soon(asked), held()]).toEqual([[200, '{}'], []])
  })

  it('is closed when Claude Code closes the request, as at Esc: a click after it is refused, and nothing is logged', async () => {
    const stop = new AbortController()
    const asked = ask(body(), { signal: stop.signal }).catch(() => undefined)
    await settled(100)
    const { id } = held()[0]!
    stop.abort()
    await asked
    await settled(100)
    expect([held(), world.desk.allowOnce('T1', id).ok, world.logged]).toEqual([[], false, []])
  })

  it('does not hold up the end of the server', async () => {
    const asked = ask().catch(() => 'gone')
    await settled(100)
    const before = Date.now()
    await server.close()
    expect(Date.now() - before).toBeLessThan(1000)
    expect(await asked).toBe('gone')
  })
})

describe('the hook in the plugin', () => {
  const requests = async (o: { planHook?: boolean; questionHook?: boolean }): Promise<unknown[]> => {
    const dir = await mkdtemp(join(tmpdir(), 'td-plug-'))
    await writePlugin(dir, { port: 4321, ...o })
    return (JSON.parse(await readFile(join(dir, 'hooks/hooks.json'), 'utf8')) as { hooks: Record<string, []> }).hooks['PermissionRequest']!
  }

  it('stands behind the two others, which stay as they are, and never blocks when the app is gone', async () => {
    const before = await requests({ planHook: true })
    const now = await requests({ planHook: true, questionHook: true })
    // The log's own says that the app hears the question too, for what it answers itself.
    expect(JSON.stringify(now.slice(0, -1))).toBe(JSON.stringify(before).replace('/hook/PermissionRequest', '/hook/PermissionRequest?asks-app'))
    expect(now.at(-1)).toEqual({ hooks: [{ type: 'http', url: 'http://127.0.0.1:4321/question', headers: { Authorization: 'Bearer $TD_TOKEN' }, allowedEnvVars: ['TD_TOKEN'], timeout: 43_200 }] })
    expect(await requests({})).toHaveLength(1)
  })
})

describe("the window's calls", () => {
  type Handler = (event: unknown, ...args: unknown[]) => QuestionResult
  const handlers = new Map<string, Handler>()
  beforeEach(() => registerQuestionIpc({ ipcMain: { handle: (c, fn) => void handlers.set(c, fn as Handler), on: () => undefined }, desk: world.desk }))
  const call = (channel: string, ...args: unknown[]): QuestionResult => handlers.get(channel)!({}, ...args)

  it('allow only with a ticket and a request of the desk, and nothing beside them', async () => {
    const asked = ask()
    await soon(asked)
    const { id } = held()[0]!
    for (const args of [['T1'], [id], ['T1', id, 'more'], ['../T1', id], ['T2', id], ['T1', 'one'], ['T1', null], ['T1', randomUUID()], []]) expect(call(IPC.questionsAllow, ...args), JSON.stringify(args)).toMatchObject({ ok: false, reason: expect.any(String) as string })
    for (const args of [['T1', id], ['T1', id, 5], ['T1', id, 'w'.repeat(MAX_WHY_CHARS + 1)]]) expect(call(IPC.questionsSayNo, ...args).ok).toBe(false)
    expect(await soon(asked)).toBe('waits')
    expect(handlers.get(IPC.questionsList)!({})).toEqual({ T1: held() })
    expect(call(IPC.questionsAllow, 'T1', id)).toEqual({ ok: true })
    expect(await soon(asked)).toEqual([200, ALLOWED])
  })
})
