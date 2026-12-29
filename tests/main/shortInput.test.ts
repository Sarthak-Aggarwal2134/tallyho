import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { tdEventSchema, type TdEvent } from '@shared/events'
import { withShortInput } from '../../src/main/store/shortInput'
import { oneOfEachKind } from '../shared/fixture'

const start = (input: Record<string, unknown>, tool = 'Write'): TdEvent => ({ ...oneOfEachKind['tool-start'], tool, input })
const inputOf = (e: TdEvent): unknown => (e.kind === 'tool-start' || e.kind === 'permission-request' ? e.input : undefined)
const short = (input: Record<string, unknown>): unknown => inputOf(withShortInput(start(input)))
const sha = (s: string): string => createHash('sha256').update(s).digest('hex')

describe('what is kept of the input of a tool call', () => {
  it('of a text over 2,000 characters its beginning, its length and what tells it from any other', () => {
    const content = `first line\n${'x'.repeat(5000)}`
    expect(short({ file_path: '/r/a.ts', content })).toEqual({ file_path: '/r/a.ts', content: `${content.slice(0, 600)}… [5011 characters, SHA-256 ${sha(content)}]` })
    expect(short({ content: 'y'.repeat(2000) })).toEqual({ content: 'y'.repeat(2000) })
    // No half of a character at the cut.
    const faces = '😀'.repeat(1500)
    expect(short({ content: faces })).toEqual({ content: `${'😀'.repeat(600)}… [3000 characters, SHA-256 ${sha(faces)}]` })
  })

  it('also deep inside, and nothing else changes', () => {
    const long = 'z'.repeat(2001)
    const input = { n: 5, none: null, yes: true, empty: '', edits: [{ old_string: long, new_string: 'b' }, 'c', [long]], more: { deep: { text: long } } }
    const cut = `${'z'.repeat(600)}… [2001 characters, SHA-256 ${sha(long)}]`
    expect(short(input)).toEqual({ ...input, edits: [{ old_string: cut, new_string: 'b' }, 'c', [cut]], more: { deep: { text: cut } } })
    expect(Object.keys(short(input) as object)).toEqual(Object.keys(input))
  })

  it('paths and search patterns stay whole, for the Agents tab names them', () => {
    const long = `/r/${'folder/'.repeat(400)}a.ts`
    const input = { file_path: long, path: long, pattern: long }
    expect(short(input)).toEqual(input)
  })

  it('a question about a call has the same input as the call', () => {
    const input = { command: `cat <<E\n${'x'.repeat(9000)}` }
    const asked: TdEvent = { ...oneOfEachKind['permission-request'], input }
    expect(inputOf(withShortInput(asked))).toEqual(short(input))
    const [a, b] = ['1', '2'].map((end) => short({ command: `${'x'.repeat(9000)}${end}` }))
    expect(a).not.toEqual(b)
  })

  it('of a command that writes a long file on the way also the line around it, or nobody could say later what it tested', () => {
    const command = `python3 - <<'E'\n${'x = 1\n'.repeat(1000)}E\npytest tests/a.py -q`
    const kept = withShortInput(start({ command }, 'Bash'))
    expect(kept).toMatchObject({ line: "python3 - <<'E'\nE\npytest tests/a.py -q", input: { command: expect.stringMatching(/… \[\d+ characters, SHA-256 [0-9a-f]{64}\]$/) as string } })
    // As it is read back from disk.
    expect(tdEventSchema.parse(JSON.parse(JSON.stringify(kept)))).toEqual(kept)
    for (const e of [start({ command }, 'Write'), start({ command: 'npm test' }, 'Bash'), start({ command: 'x'.repeat(5000) }, 'Bash')]) expect(withShortInput(e)).not.toHaveProperty('line')
  })

  it('every other event, and an input without a long text, is as it was', () => {
    for (const e of Object.values(oneOfEachKind)) expect(withShortInput(e)).toEqual(e)
    const prompt: TdEvent = { ...oneOfEachKind.prompt, text: 'x'.repeat(5000) }
    expect(withShortInput(prompt)).toBe(prompt)
  })
})
