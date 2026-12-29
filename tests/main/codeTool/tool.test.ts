// The tool `code` as Claude Code gets it over the wire: who has it, for which folder, and what its words cost in each step.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { CODE_TOOL } from '@shared/codeTool'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HELPER_LINES } from '../../../src/main/claude/prompts'
import { startEventServer, type EventServer } from '../../../src/main/server/eventServer'

const APP = { folder: '/work/app/.claude/worktrees/one', repo: '/work/app' }
const askCode = vi.fn(async () => 'a.ts:1 load()')
const onEvent = vi.fn()
let server: EventServer
const clients: Client[] = []

const start = (tools: object = { askCode }): Promise<EventServer> => startEventServer({ onEvent, tools: { updateSummary: vi.fn(async () => 'saved'), addToInbox: vi.fn(), syncJira: vi.fn(), ...tools } })
const connect = async (token: string): Promise<Client> => {
  const client = new Client({ name: 't', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${server.port}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }))
  clients.push(client)
  return client
}
const namesFor = async (token: string): Promise<string[]> => (await (await connect(token)).listTools()).tools.map((t) => t.name)
const hook = async (token: string, event: string, body: object): Promise<Response> => fetch(`http://127.0.0.1:${server.port}/hook/${event}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) })

beforeEach(async () => {
  vi.clearAllMocks()
  server = await start()
})
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()))
  await server.close()
})

describe('the tool in a session', () => {
  it('is there from the start, only reads, and costs less than 350 tokens in each step', async () => {
    server.registerSession('t', 's', 'T1', APP)
    const tool = (await (await connect('t')).listTools()).tools.find((t) => t.name === 'code')!
    expect(tool._meta).toEqual({ 'anthropic/alwaysLoad': true })
    expect(tool.annotations?.readOnlyHint).toBe(true)
    // All that goes over the wire, at three characters to a token: English words have more, and JSON about three.
    expect(JSON.stringify(tool).length / 3).toBeLessThan(350)
    expect(`mcp__plugin_tallyho_tallyho__${tool.name}`).toBe(CODE_TOOL)
    expect(tool.description).toContain('Code that changes other code while it runs is not seen.')
  })

  it('asks for the folder of its token, whatever the call says, and also after /clear', async () => {
    server.registerSession('t', 's', 'T1', APP)
    server.registerSession('t', 'another-conversation', 'T1')
    const said = await (await connect('t')).callTool({ name: 'code', arguments: { ask: 'find', name: 'load', folder: '/etc', repo: '/etc' } })
    expect(said.content).toEqual([{ type: 'text', text: 'a.ts:1 load()' }])
    expect(said.isError).toBeFalsy()
    expect(askCode).toHaveBeenCalledWith(APP, { ask: 'find', name: 'load' })
  })

  it('is not there for a session without it, for a check of Slack or Jira, and after the process has ended', async () => {
    server.registerSession('t', 's', 'T1')
    server.registerSession('check', 'run')
    expect(await namesFor('t')).not.toContain('code')
    expect(await namesFor('check')).not.toContain('code')
    server.registerSession('t2', 's', 'T1', APP)
    server.revokeSession('t2')
    await expect(connect('t2')).rejects.toThrow()
  })
})

describe('a run beside the sessions', () => {
  it('has this one tool and nothing else of the app: no event, no summary, no plan', async () => {
    server.registerReader('r', APP)
    expect(await namesFor('r')).toEqual(['code'])
    const client = await connect('r')
    expect((await client.callTool({ name: 'code', arguments: { ask: 'outline', name: 'src' } })).content).toEqual([{ type: 'text', text: 'a.ts:1 load()' }])
    await expect(client.callTool({ name: 'update_summary', arguments: {} }).then((r) => (r.isError ? Promise.reject(new Error('refused')) : r))).rejects.toThrow()
    for (const event of ['UserPromptSubmit', 'Stop', 'SubagentStart']) expect((await hook('r', event, { session_id: 's', prompt: 'x', agent_type: 'Explore' })).status).toBe(401)
    for (const path of ['/plan', '/question']) expect((await fetch(`http://127.0.0.1:${server.port}${path}`, { method: 'POST', headers: { authorization: 'Bearer r' }, body: '{}' })).status).toBe(401)
    expect(onEvent).not.toHaveBeenCalled()
    server.revokeSession('r')
    await expect(connect('r')).rejects.toThrow()
  })
})

describe('a helper at its start', () => {
  const body = { session_id: 's', hook_event_name: 'SubagentStart', agent_id: 'h1', agent_type: 'Explore' }
  it('is told of the tool, as facts, in two lines, and the log hears nothing of it', async () => {
    server.registerSession('t', 's', 'T1', APP)
    expect(await (await hook('t', 'SubagentStart', body)).json()).toEqual({ hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: HELPER_LINES } })
    expect(HELPER_LINES.split('\n')).toHaveLength(2)
    expect(HELPER_LINES).toContain(CODE_TOOL)
    expect(onEvent).not.toHaveBeenCalled()
  })
  it('hears nothing where its session has no such tool, and neither do those that Claude Code starts for itself', async () => {
    server.registerSession('t', 's', 'T1')
    expect(await (await hook('t', 'SubagentStart', body)).json()).toEqual({})
    server.registerSession('u', 's', 'T1', APP)
    expect(await (await hook('u', 'SubagentStart', { ...body, agent_type: '' })).json()).toEqual({})
    expect(await (await hook('u', 'SubagentStart', { session_id: 's' })).json()).toEqual({})
  })
})
