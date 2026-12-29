// The numbers by which a trial of the tool is judged: how often Claude searches and reads, and how much comes back.
import { CODE_TOOL } from '@shared/codeTool'
import { describe, expect, it } from 'vitest'
import { countCall, countWords, createCodeCounts, kindOfCall, sizeOf } from '../../../src/main/codeTool/codeCounts'

const call = (tool: string, input: object, response: unknown, more: object = {}): object => ({ tool_name: tool, tool_input: input, tool_response: response, ...more })

describe('which calls count', () => {
  it.each<[string, unknown, string | undefined]>([
    [CODE_TOOL, {}, 'code'],
    ['Grep', {}, 'Grep'],
    ['Glob', {}, 'Glob'],
    ['Read', {}, 'Read'],
    ['Bash', { command: 'grep -rn load src' }, 'Bash'],
    ['Bash', { command: 'cd src && rg load' }, 'Bash'],
    ['Bash', { command: 'git grep load' }, 'Bash'],
    ['Bash', { command: 'find . -name x | xargs grep -l load' }, 'Bash'],
    ['Bash', { command: 'FOO=1 /usr/bin/grep x y' }, 'Bash'],
    ['Bash', { command: 'npm test' }, undefined],
    ['Bash', { command: 'git commit -m "teach grep a trick"' }, undefined],
    ['Bash', { command: 5 }, undefined],
    ['Edit', {}, undefined],
    [undefined as unknown as string, {}, undefined]
  ])('%s %j is %s', (tool, input, kind) => expect(kindOfCall(tool, input)).toBe(kind))
})

it('the size is that of the words that came back, in each form that Claude Code gives them', () => {
  expect(sizeOf({ type: 'text', file: { filePath: '/a', content: 'x'.repeat(100), numLines: 3 } })).toBe(102)
  expect(sizeOf({ stdout: 'abc', stderr: 'de', interrupted: false })).toBe(5)
  expect(sizeOf([{ type: 'text', text: 'abcd' }])).toBe(4)
  expect(sizeOf('abc')).toBe(3)
  expect(sizeOf(undefined)).toBe(0)
})

it('counts the main conversation and helpers apart', () => {
  const none = countCall({}, call('Edit', {}, 'x'))
  expect(none).toEqual({})
  let counts = countCall({}, call('Read', {}, 'abc'))
  counts = countCall(counts, call('Read', {}, 'abcd'))
  counts = countCall(counts, call(CODE_TOOL, {}, 'ab', { agent_id: 'h1' }))
  expect(counts).toEqual({ main: { Read: { calls: 2, chars: 7 } }, helpers: { code: { calls: 1, chars: 2 } } })
  expect(countWords(counts)).toBe('main: Read 2 (7 characters); helpers: code 1 (2 characters)')
})

describe('for each session', () => {
  it('is written after a turn in which something was counted, with numbers and nothing else', () => {
    const log: string[] = []
    const counts = createCodeCounts((line) => log.push(line))
    counts.onCall('T1', call('Read', { file_path: '/secret/name.ts' }, 'secret words'))
    counts.onCall('T2', call('Grep', { pattern: 'secret' }, 'x'))
    counts.onTurn('T1')
    counts.onTurn('T1')
    expect(log).toEqual(['Searches, session 1: main: Read 1 (12 characters)'])
    counts.onCall('T1', call(CODE_TOOL, {}, 'xy'))
    counts.onRunning(['T2'])
    expect(log.at(-1)).toBe('Searches, session 1: main: code 1 (2 characters), Read 1 (12 characters)')
    // A new session of the ticket begins at nothing.
    counts.onCall('T1', call('Glob', {}, 'x'))
    counts.onTurn('T1')
    expect(log.at(-1)).toBe('Searches, session 3: main: Glob 1 (1 characters)')
  })
  it('what cannot be read counts for nothing and stops nothing', () => {
    const counts = createCodeCounts(() => undefined)
    for (const body of [undefined, null, 5, 'x', [], { tool_name: 5 }]) expect(() => counts.onCall('T1', body)).not.toThrow()
  })
})
