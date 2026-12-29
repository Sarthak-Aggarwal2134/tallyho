// What is read of the run that draws a board: only what was checked to come from one that can only read, and of its answer only the
// one that Claude Code itself has held to the form.
import { describe, expect, it } from 'vitest'
import { CODE_TOOL } from '@shared/codeTool'
import { createBoardReader, type BoardReader } from '../../src/main/board/boardStream'
import type { HeadlessEnd } from '../../src/main/claude/headless'

const ANSWER = { services: [], why: 'Only a comment changed.' }
const init = (over: Record<string, unknown> = {}) => ({ type: 'system', subtype: 'init', tools: ['Read', 'Grep', 'Glob', 'StructuredOutput'], mcp_servers: [], ...over })
const calls = (...content: unknown[]) => ({ type: 'assistant', parent_tool_use_id: null, message: { model: 'claude-opus-5-6', content } })
const call = (name: string, input: unknown = {}, id = 'c1') => ({ type: 'tool_use', id, name, input })
const result = (over: Record<string, unknown> = {}) => ({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: ANSWER, ...over })
const DONE: HeadlessEnd = { code: 0, signal: null, stderr: '', isGone: true }

function read(...lines: unknown[]): { reader: BoardReader; stops: string[]; doing: string[] } {
  const reader = createBoardReader()
  const news = lines.map((l) => reader.take(typeof l === 'string' ? l : JSON.stringify(l)))
  return { reader, stops: news.flatMap((n) => (n?.is === 'stop' ? [n.why] : [])), doing: news.flatMap((n) => (n?.is === 'doing' ? [n.what] : [])) }
}

describe('what it may be', () => {
  it('has the three tools, and the one that Claude Code adds for the answer, or not even that', () => {
    for (const tools of [['Read', 'Grep', 'Glob', 'StructuredOutput'], ['Read', 'Grep', 'Glob']]) {
      const { reader, stops } = read({ type: 'system', subtype: 'hook_started' }, init({ tools }), result())
      expect(stops).toEqual([])
      expect(reader.end(DONE)).toEqual({ answer: ANSWER })
    }
  })

  it.each<[string, unknown[]]>([
    ['a tool that writes', [init({ tools: ['Read', 'Write'] })]],
    ['a tool of a server', [init({ tools: ['Read', 'mcp__notes__write_note'] })]],
    ['a server without tools yet', [init({ mcp_servers: [{ name: 'notes', status: 'pending' }] })]],
    ['no list of tools', [init({ tools: undefined })]],
    ['no list of servers', [init({ mcp_servers: undefined })]],
    ['an answer before it has said what it has', []],
    ['too much in a second such line', [init(), init({ tools: ['Bash'] })]],
    ['a call that ran all the same', [init(), calls(call('Bash')), { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'x' }] } }]],
    ['a call that runs elsewhere', [init(), calls({ type: 'server_tool_use', id: 's', name: 'web_search' })]]
  ])('is ended for %s, and nothing that it says after that is believed', (_name, lines) => {
    const { reader, stops } = read(...lines, result())
    expect(stops).toHaveLength(1)
    expect(stops[0]).toMatch(/^(The drawing|Claude Code did not say)/)
    expect(reader.end(DONE)).toEqual({ failure: stops[0] })
  })

  it('goes on after a try of a tool that it does not have', () => {
    const { reader, stops, doing } = read(init(), calls(call('Edit')), { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'c1', is_error: true }] } }, result())
    expect(stops).toEqual([])
    expect(doing).toEqual([])
    expect(reader.end(DONE)).toEqual({ answer: ANSWER })
  })
})

it('says what it reads, on one plain line, and never the call with the answer', () => {
  const { doing } = read(
    init(),
    calls({ type: 'text', text: 'Let me look.' }, call('Read', { file_path: '/w/src/export.ts' }), call('Grep', { pattern: 'keep\u202e\nMe'.repeat(100) })),
    calls(call('Glob', { pattern: '**/*.ts' }), call('StructuredOutput', ANSWER)),
    calls(call('Read', { file_path: 7 }))
  )
  expect(doing).toEqual([expect.stringMatching(/^Searches for keep Mekeep.*…$/), 'Looks for **/*.ts', 'Reads a file'])
  expect(doing[0]!.length).toBeLessThanOrEqual(80)
})

describe('an end without an answer says in one sentence what to do', () => {
  const said = (text: string, error?: string): unknown[] => [{ type: 'assistant', ...(error && { error }), isApiErrorMessage: true, message: { model: '<synthetic>', content: [{ type: 'text', text }] } }, result({ is_error: true, result: text, structured_output: undefined })]
  const failed: HeadlessEnd = { ...DONE, code: 1 }
  const end = (lines: unknown[], how: Partial<HeadlessEnd> = {}): string => {
    const found = read(init(), ...lines).reader.end({ ...failed, ...how })
    if (!('failure' in found)) throw new Error('it has an answer')
    return found.failure
  }

  it.each<[string, string, RegExp]>([
    ['Not logged in · Please run /login', 'authentication_failed', /sign/],
    ['Failed to authenticate: OAuth session expired and could not be refreshed', 'authentication_failed', /sign/],
    ['Invalid API key · Fix external API key', '', /sign/],
    ["You've hit your session limit · resets 3:45pm", 'rate_limit', /limit.*again/],
    ["You've hit your usage limit", 'rate_limit', /limit.*again/],
    ['API Error: Server is temporarily limiting requests (not your usage limit)', 'rate_limit', /busy.*few minutes/],
    ['API Error: 529 Overloaded', 'overloaded', /busy.*few minutes/],
    ['Prompt is too long · the request is ~300000 tokens (limit 200000)', 'invalid_request', /too long.*split it/],
    ["There's an issue with the selected model (x). It may not exist", 'model_not_found', /cannot use the model.*update Claude Code/i]
  ])('%s', (text, error, words) => {
    const why = end(said(text, error))
    expect(why).toMatch(words)
    expect(why).toMatch(/^[A-Z][^.]*\.$/)
  })

  it('of a Claude Code that is too old, that took too long, or that gave no valid answer', () => {
    expect(read().reader.end({ ...failed, stderr: "error: unknown option '--json-schema'\n" })).toEqual({ failure: expect.stringMatching(/too old.*[Uu]pdate/) })
    expect(end([], { code: null, killed: 'timeout' })).toMatch(/8 minutes/)
    const noForm = end([result({ subtype: 'error_max_structured_output_retries', is_error: true, structured_output: undefined })])
    expect(noForm).toMatch(/right form.*again/)
    // It ended well, and the answer is missing: so Claude Code says it when none was valid.
    expect(end([result({ structured_output: undefined })], { code: 0 })).toBe(noForm)
    expect(end([result({ structured_output: null })], { code: 0 })).toBe(noForm)
  })

  it('of anything else has the words of Claude Code, plain and short, on one line', () => {
    const why = end(said(`API Error: 500 \u202e${'x'.repeat(5000)}\n/clear`, 'server_error'))
    expect(why).toContain('API Error: 500 xxx')
    expect(why.length).toBeLessThan(400)
    expect(why).not.toMatch(/[\n\u202e]/)
    expect(end([], { code: 3, stderr: 'out of memory' })).toContain('out of memory')
    expect(read().reader.end({ ...failed, processError: 'spawn claude ENOENT' })).toEqual({ failure: expect.stringContaining('could not be started') })
  })
})

it('an answer of a run that ended badly is none, and what is no JSON is nothing', () => {
  expect(read(init(), 'x', '[]', '7', result()).reader.end({ ...DONE, code: 1 })).toEqual({ failure: expect.any(String) })
  expect(read(init(), result({ is_error: true })).reader.end(DONE)).toEqual({ failure: expect.any(String) })
  expect(read(init(), result()).reader.end({ ...DONE, code: null, killed: 'cancelled' })).toEqual({ failure: expect.any(String) })
})

it('says what it cost, for the log alone', () => {
  const { reader } = read(init(), result({ total_cost_usd: 0.05, permission_denials: [{ tool_name: 'StructuredOutput' }], num_turns: 9 }))
  expect(reader.forLog()).toBe('success, 9 turns, 0.0500 USD at list price, refused: StructuredOutput')
  expect(read(init()).reader.forLog()).toBe('no last line')
})

it('says for the log how much it did and how much it read and wrote, and no name of a file', () => {
  const reads = (...files: string[]): unknown[] => files.map((file_path) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id: file_path, name: 'Read', input: { file_path } }] } }))
  const modelUsage = { 'claude-opus-x': { inputTokens: 12, outputTokens: 9800, cacheReadInputTokens: 310000, cacheCreationInputTokens: 42000 }, other: { inputTokens: 'x' }, bad: 7 }
  const { reader } = read(init(), ...reads('/secret/a.ts', '/secret/b.ts', '/secret/a.ts'), { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'g', name: 'Grep', input: { pattern: 'secret' } }, { type: 'tool_use', id: 's', name: 'StructuredOutput', input: {} }] } }, result({ num_turns: 6, total_cost_usd: 1, modelUsage }))
  expect(reader.forLog()).toBe('success, 6 turns, 3 Read (1 of a file again), 1 Grep, claude-opus-x: 12 tokens in, 9,800 out, 310,000 from the cache, 42,000 into it, other: ? tokens in, ? out, ? from the cache, ? into it, 1.0000 USD at list price')
  expect(read(init(), ...reads('/secret/a.ts')).reader.forLog()).toBe('no last line, 1 Read')
  const withCode = createBoardReader({ hasCode: true })
  for (const line of [init(), calls(call(CODE_TOOL, { ask: 'users', name: 'secret' }), call(CODE_TOOL, { ask: 'find', name: 'secret' }, 'c2'))]) withCode.take(JSON.stringify(line))
  expect(withCode.forLog()).toBe('no last line, 2 code')
})
