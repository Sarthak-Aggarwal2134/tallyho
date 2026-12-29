// A call of Claude's as it is drawn: what kind it is, and that nothing of it is left out without a word.
import { describe, expect, it } from 'vitest'
import { callOf, saysOf, type Part } from '../../src/renderer/src/questions/callParts'
import { seeded } from '../shared/random'

type Input = Record<string, unknown>
const partsOf = (tool: string, input: Input): Part[] => callOf(tool, input, true).parts

describe('what somebody wants', () => {
  it.each([
    ['Bash', 'wants to run a command'],
    ['Edit', 'wants to change a file'],
    ['Write', 'wants to write a file'],
    ['Read', 'wants to read a file'],
    ['WebFetch', 'wants to open a web page'],
    ['mcp__claude_ai_Slack__slack_send_message', 'wants to use claude ai Slack: slack send message'],
    ['mcp__odd', 'wants to use mcp__odd'],
    ['Skill', 'wants to use Skill'],
    ['AskUserQuestion', 'asks you a question'],
    ['ExitPlanMode', 'has a plan ready'],
    [undefined, 'asks something'],
    ['a\u202Eb\nc', 'wants to use a\u27E8U+202E\u27E9b\u27E8U+000A\u27E9c'],
    ['constructor', 'wants to use constructor']
  ])('with %j: %s', (tool, says) => expect(saysOf(tool)).toBe(says))
})

describe('the parts of a call', () => {
  it('a command stands as one, and what else the call says beside it', () => {
    expect(partsOf('Bash', { command: 'ls\n-la', description: 'List', timeout: 5000, dangerouslyDisableSandbox: true })).toEqual([
      { is: 'command', text: 'ls\n-la' },
      { is: 'field', name: 'description', text: 'List' },
      { is: 'field', name: 'timeout', text: '5000' },
      { is: 'field', name: 'dangerouslyDisableSandbox', text: 'true' }
    ])
  })

  it('an edit has the old and the new lines, with those that stay the same around them', () => {
    expect(partsOf('Edit', { file_path: '/a.ts', old_string: 'a\nb\nc', new_string: 'a\nB\nB2\nc', replace_all: true })).toEqual([
      { is: 'field', name: 'file_path', text: '/a.ts' },
      { is: 'lines', lines: [[' ', 'a'], ['-', 'b'], ['+', 'B'], ['+', 'B2'], [' ', 'c']] },
      { is: 'field', name: 'replace_all', text: 'true' }
    ])
    expect(partsOf('Edit', { file_path: 'a', old_string: 'x\n', new_string: 'x' })[1]).toEqual({ is: 'lines', lines: [[' ', 'x'], ['-', '']] })
    expect(partsOf('Edit', { file_path: 'a', old_string: 'x\nx', new_string: 'x' })[1]).toEqual({ is: 'lines', lines: [[' ', 'x'], ['-', 'x']] })
  })

  it('a file that is written has all its lines as new ones', () => {
    expect(partsOf('Write', { file_path: 'a', content: 'x\ny' })).toEqual([{ is: 'field', name: 'file_path', text: 'a' }, { is: 'lines', lines: [['+', 'x'], ['+', 'y']] }])
  })

  it('any other call has its fields, those of an MCP tool under its whole name', () => {
    expect(partsOf('mcp__notes__add_page', { title: 'x', labels: ['a'], notify: null })).toEqual([
      { is: 'field', name: 'Tool', text: 'mcp__notes__add_page' },
      { is: 'field', name: 'title', text: 'x' },
      { is: 'field', name: 'labels', text: '[\n  "a"\n]' },
      { is: 'field', name: 'notify', text: 'null' }
    ])
  })

  it('a field that is not what it should be is one like any other', () => {
    expect(partsOf('Bash', { command: ['ls'] })).toEqual([{ is: 'field', name: 'command', text: '[\n  "ls"\n]' }])
    expect(partsOf('Edit', { old_string: 'a', new_string: 5 })).toEqual([{ is: 'field', name: 'old_string', text: 'a' }, { is: 'field', name: 'new_string', text: '5' }])
  })

  it('a text that reads like another value says that it is one', () => {
    const kindOf = (v: unknown): unknown => partsOf('Other', { x: v })[0]
    for (const [text, value] of [['false', false], ['null', null], ['1', 1], ['[]', []], ['{\n  "a": 1\n}', { a: 1 }]] as const) {
      expect(kindOf(text)).toEqual({ is: 'field', name: 'x', text, isText: true })
      expect(kindOf(value)).toEqual({ is: 'field', name: 'x', text })
    }
    expect(kindOf('"false"')).toMatchObject({ text: '"false"', isText: true })
    for (const plain of ['yes', '', 'null and more', '/a']) expect(kindOf(plain)).toEqual({ is: 'field', name: 'x', text: plain })
  })

  it('has every text of the input in it, whatever it is called', () => {
    const random = seeded(7)
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
    const tools = ['Bash', 'Edit', 'Write', 'Read', 'mcp__a__b', 'Other']
    const names = ['command', 'file_path', 'old_string', 'new_string', 'content', 'description', '__proto__', 'x']
    for (let i = 0; i < 3000; i++) {
      const text = (): string => Array.from({ length: pick([0, 1, 2, 4]) }, () => pick(['a', 'b', '', 'c c'])).join('\n')
      const json = `{${names.filter(() => random() < 0.5).map((n) => `${JSON.stringify(n)}:${pick([JSON.stringify(text()), JSON.stringify([text()]), 'true'])}`).join(',')}}`
      const tool = pick(tools)
      const input = JSON.parse(json) as Input
      const parts = partsOf(tool, input)
      const lines = parts.flatMap((p) => (p.is === 'lines' ? [p.lines] : []))
      const said = [
        ...parts.flatMap((p) => (p.is === 'lines' ? [] : [p.text])),
        ...lines.flatMap((l) => [l.filter(([s]) => s !== '+'), l.filter(([s]) => s !== '-')].map((side) => side.map(([, t]) => t).join('\n')))
      ]
      for (const [k, v] of Object.entries(input)) expect(said, `${tool} ${json}: ${k}`).toContain(typeof v === 'string' ? v : JSON.stringify(v, null, 2))
    }
  })
})

describe('what the log has cut', () => {
  const cut = (n: number): string => `begin… [${n} characters, SHA-256 ${'ab'.repeat(32)}]`

  it('is shown as far as it goes, and said', () => {
    const call = callOf('Bash', { command: cut(5000) }, false)
    expect(call).toEqual({ parts: [{ is: 'command', text: 'begin…' }], cut: 'Only the beginning of a long text is shown here.' })
    expect(callOf('Write', { file_path: 'a', content: cut(5000) }, false)).toMatchObject({ parts: [{}, { lines: [['+', 'begin…']] }], cut: expect.any(String) as string })
    expect(callOf('Other', { list: [cut(5000)] }, false).cut).toBeDefined()
    expect(callOf('Bash', { command: 'ls' }, false).cut).toBeUndefined()
  })

  it('is no sign of it in a call that came whole: then those are its words', () => {
    expect(callOf('Bash', { command: cut(5000) }, true)).toEqual({ parts: [{ is: 'command', text: cut(5000) }] })
  })

  it('is not drawn at all where there is still too much of it', () => {
    expect(callOf('Bash', { command: '\n'.repeat(5000) }, false)).toEqual({ parts: [], cut: 'This call is too long to show here.' })
  })
})
