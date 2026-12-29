// The walls of a run that may only read, with and without the tool that asks the code index.
import { describe, expect, it } from 'vitest'
import { CODE_TOOL } from '@shared/codeTool'
import { createToolWatch, doingOf } from '../../src/main/claude/toolWatch'

const TOOLS = ['Read', 'Grep', 'Glob', CODE_TOOL]
const SERVER = { name: 'plugin_tallyho_tallyho', status: 'connected' }
const call = (name: string, id = 'c') => ({ type: 'tool_use', id, name, input: {} })

describe('a run with the tool of the code index', () => {
  const watch = createToolWatch('drawing', { answers: 'StructuredOutput', hasCode: true })
  it.each<[string, object]>([
    ['with it', { tools: [...TOOLS, 'StructuredOutput'], mcp_servers: [SERVER] }],
    ['with its server that did not come up', { tools: ['Read', 'Grep', 'Glob'], mcp_servers: [{ ...SERVER, status: 'failed' }] }],
    ['without it', { tools: ['Read'], mcp_servers: [] }]
  ])('is fine %s', (_, init) => expect(watch.tooMuch(init as Record<string, unknown>)).toBeUndefined())
  it.each<[string, object]>([
    ['another tool of the same server', { tools: [...TOOLS, 'mcp__plugin_tallyho_tallyho__update_summary'], mcp_servers: [SERVER] }],
    ['another server beside it', { tools: TOOLS, mcp_servers: [SERVER, { name: 'notes' }] }],
    ['another server alone', { tools: TOOLS, mcp_servers: [{ name: 'notes' }] }],
    ['a server without a name', { tools: TOOLS, mcp_servers: [SERVER, 'x'] }],
    ['a tool that writes', { tools: [...TOOLS, 'Edit'], mcp_servers: [SERVER] }]
  ])('must end with %s', (_, init) => expect(watch.tooMuch(init as Record<string, unknown>)).toMatch(/^The drawing had /))
  it('may call it, and nothing else of the app', () => {
    expect(watch.ranOther({ type: 'assistant' }, [call(CODE_TOOL)])).toBeUndefined()
    watch.ranOther({ type: 'assistant' }, [call('mcp__plugin_tallyho_tallyho__update_summary', 'd')])
    expect(watch.ranOther({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'd' }] } }, [])).toContain('update_summary')
  })
})

describe('a run without it', () => {
  const watch = createToolWatch('side conversation')
  it('must end with that tool as with any other, and with its server', () => {
    expect(watch.tooMuch({ tools: TOOLS, mcp_servers: [] })).toBeDefined()
    expect(watch.tooMuch({ tools: ['Read'], mcp_servers: [SERVER] })).toBeDefined()
  })
})

it('a run that has no tool at all must end with each of these, and with the server', () => {
  const watch = createToolWatch('look for matches', { answers: 'StructuredOutput', tools: [] })
  expect(watch.tooMuch({ tools: ['StructuredOutput'], mcp_servers: [] })).toBeUndefined()
  for (const tool of TOOLS) expect(watch.tooMuch({ tools: [tool], mcp_servers: [] }), tool).toBeDefined()
  expect(watch.tooMuch({ tools: [], mcp_servers: [SERVER] })).toBeDefined()
})

it('says in a few words what is asked', () => {
  const says = { Read: 'Reading', Grep: 'Searching for', Glob: 'Looking for', code: 'Looking up' }
  expect(doingOf({ name: CODE_TOOL, input: { ask: 'users', name: 'load' } }, says)).toBe('Looking up load')
  expect(doingOf({ name: CODE_TOOL, input: {} }, says)).toBe('Looking up the code')
  expect(doingOf({ name: 'Read', input: { file_path: '/a/b.ts' } }, says)).toBe('Reading b.ts')
})
