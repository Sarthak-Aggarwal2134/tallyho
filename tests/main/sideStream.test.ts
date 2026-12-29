// What is read of a side conversation's output: only what was checked to come from a run that can only read, and never its panel line as words.
import { describe, expect, it } from 'vitest'
import { MAX_BUTTON_CHARS, MAX_CHOICES, MAX_FOR_MAIN_CHARS, MAX_NEXT } from '@shared/sideChat'
import { takePanel } from '../../src/main/side/sidePanel'
import { createSideReader, MAX_ANSWER_CHARS, type SideNews, type SideReader } from '../../src/main/side/sideStream'

const Q = '99999999-9999-4999-8999-999999999999'
const init = (over: Record<string, unknown> = {}) => ({ type: 'system', subtype: 'init', tools: ['Read', 'Grep', 'Glob'], mcp_servers: [], permissionMode: 'dontAsk', ...over })
const event = (e: Record<string, unknown>) => ({ type: 'stream_event', event: e, parent_tool_use_id: null })
const start = (id: string) => event({ type: 'message_start', message: { id } })
const delta = (text: string, index = 0) => event({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } })
const said = (id: string, ...content: unknown[]) => ({ type: 'assistant', parent_tool_use_id: null, message: { id, model: 'claude-opus-5-6', content } })
const text = (t: string) => ({ type: 'text', text: t })
const call = (name: string, input: unknown, id = 'c1') => ({ type: 'tool_use', id, name, input })
const result = (over: Record<string, unknown> = {}) => ({ type: 'result', subtype: 'success', is_error: false, result: '', user_message_uuid: Q, ...over })

function read(...lines: unknown[]): { reader: SideReader; news: SideNews[] } {
  const reader = createSideReader()
  reader.begin(Q)
  // As Claude Code does it: the first line of an answer names the question, and so does the last.
  const first = lines.find((l) => ['stream_event', 'assistant'].includes((l as { type?: string }).type ?? ''))
  const news = lines.flatMap((l) => reader.take(typeof l === 'string' ? l : JSON.stringify(l === first ? { ...(l as object), user_message_uuid: Q } : l)))
  return { reader, news }
}
const stops = (news: SideNews[]): string[] => news.flatMap((n) => (n.is === 'stop' ? [n.why] : []))

describe('what it may be', () => {
  it('goes on with the three tools and no MCP server, also after lines about hooks', () => {
    expect(read({ type: 'system', subtype: 'hook_started' }, init(), start('m'), delta('Hi')).news).toEqual([{ is: 'words' }])
  })

  it.each<[string, Record<string, unknown>]>([
    ['a tool that writes', { tools: ['Read', 'Write'] }],
    ['a tool of an MCP server', { tools: ['Read', 'mcp__notes__write_note'] }],
    ['an MCP server without tools yet', { mcp_servers: [{ name: 'notes', status: 'pending' }] }],
    ['no list of tools', { tools: undefined }],
    ['a list that cannot be read', { tools: [{ name: 'Read' }] }],
    ['no list of servers', { mcp_servers: undefined }],
    ['servers in another form', { mcp_servers: { notes: {} } }]
  ])('ends with %s, and says why', (_name, over) => {
    expect(stops(read(init(over)).news)).toHaveLength(1)
  })

  it('looks at every such line, as one comes with each question', () => {
    const { reader } = read(init(), start('m'), delta('Hi'), result())
    reader.begin(Q)
    expect(stops(reader.take(JSON.stringify(init({ tools: ['Bash'] }))))[0]).toContain('Bash')
  })

  it.each<[string, unknown]>([
    ['a word', delta('Hi')],
    ['a message', said('m', text('Hi'))],
    ['a result of a tool', { type: 'user', message: { content: [] } }],
    ['a good end', result({ result: 'Hi' })]
  ])('ends when %s comes before it has said what it has', (_name, line) => {
    const { reader, news } = read(line)
    expect(stops(news)).toHaveLength(1)
    expect(reader.answer().text).toBe('')
  })

  const back = (id: string, isError?: boolean): object => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'x', ...(isError !== undefined && { is_error: isError }) }] } })
  const tries = (name: string): object => said('m', { type: 'tool_use', id: 't9', name, input: {} })

  it('goes on after a try of a tool that it does not have: Claude Code refuses it, and nothing of it is shown', () => {
    const { reader, news } = read(init(), tries('Edit'), back('t9', true), said('m2', text('The main session can do that.')))
    expect(stops(news)).toEqual([])
    expect(news.some((n) => n.is === 'doing')).toBe(false)
    expect(reader.answer().text).toBe('The main session can do that.')
  })

  it.each([['that says nothing of an error', undefined], ['that is a good one', false]])('ends when another tool ran, whatever its first line said: it has a result %s', (_name, isError) => {
    expect(stops(read(init(), tries('Bash'), back('t9', isError)).news)[0]).toContain('Bash')
  })

  it('ends with a call that Claude Code would not have refused, or that nobody can follow', () => {
    expect(stops(read(init(), event({ type: 'content_block_start', index: 0, content_block: { type: 'mcp_tool_use', name: 'x' } })).news)).toHaveLength(1)
    expect(stops(read(init(), said('m', { type: 'tool_use', name: 'Write', input: {} })).news)).toHaveLength(1)
  })
})

describe('whose turn it is', () => {
  const OTHER = '88888888-8888-4888-8888-888888888888'
  function after(...lines: object[]): { news: SideNews[]; text: string } {
    const reader = createSideReader()
    reader.begin(Q)
    const news = lines.flatMap((l) => reader.take(JSON.stringify(l)))
    return { news, text: reader.answer().text }
  }
  const named = (line: object, over: object = { user_message_uuid: Q }): object => ({ ...line, ...over })

  it('is said by its first line, whichever that is, and by its last', () => {
    for (const first of [named(start('m')), named(said('m', text('Hi'))), named(start('m'), { user_message_uuids: [OTHER, Q] })]) {
      const { news, text: words } = after(init(), first, delta('Hi'), result())
      expect(stops(news)).toEqual([])
      expect(words).toBe('Hi')
    }
    // A ping names nothing, and an answer can have only a last line.
    expect(stops(after(init(), event({ type: 'ping' }), named(start('m')), delta('Hi')).news)).toEqual([])
    expect(after(init(), result({ result: 'Hi' })).text).toBe('Hi')
  })

  it.each<[string, object[]]>([
    ['the first words name no question', [delta('Hi')]],
    ['a message names none', [said('m', text('Hi'))]],
    ['it looks at a file first', [said('m', call('Read', {}))]],
    ['they name another one', [named(delta('Hi'), { user_message_uuid: OTHER, user_message_uuids: [OTHER] })]],
    ['a good end names none', [result({ result: 'Hi', user_message_uuid: undefined })]],
    ['a good end names another', [result({ result: 'Hi', user_message_uuid: OTHER })]]
  ])('is not that of the question when %s', (_name, lines) => {
    const { news, text: words } = after(init(), ...lines)
    expect(stops(news)[0]).toContain('Ask again')
    expect(words).toBe('')
  })

  it('that changes to another one in the middle ends, with the words that came before', () => {
    const { news, text: words } = after(init(), named(start('m')), delta('Hi'), named(start('m2'), { user_message_uuid: OTHER }), delta('Other'))
    expect(stops(news)).not.toEqual([])
    expect(words).toBe('Hi')
  })

  it('a failure needs no name: it can come before anything was read', () => {
    expect(after(result({ is_error: true, result: 'x', user_message_uuid: undefined })).news[0]).toMatchObject({ is: 'over', failure: expect.any(String) })
  })

  it('is nobody\'s once the answer has ended', () => {
    const { reader } = read(init(), start('m'), delta('Hi'), result())
    for (const line of [init(), delta('x'), said('m2', text('x')), result()]) expect(stops(reader.take(JSON.stringify(line)))).toHaveLength(1)
    // Lines that no turn begins with.
    for (const line of [{ type: 'system', subtype: 'hook_response' }, { type: 'rate_limit_event' }]) expect(reader.take(JSON.stringify(line))).toEqual([])
  })
})

describe('its words', () => {
  it('are there once, whether they come in pieces, whole, or both', () => {
    const whole = read(init(), start('m'), delta('Hel'), delta('lo'), said('m', text('Hello')), event({ type: 'content_block_stop', index: 0 })).reader
    expect(whole.answer().text).toBe('Hello')
    expect(read(init(), said('m', text('Hello'))).reader.answer().text).toBe('Hello')
    expect(read(init(), start('m'), delta('Hel'), delta('lo')).reader.answer().text).toBe('Hello')
    expect(read(init(), result({ result: 'Hello' })).reader.answer().text).toBe('Hello')
  })

  it('go on after a look into a file, in a paragraph of their own', () => {
    const { reader } = read(init(), start('m1'), delta('I look.'), said('m1', text('I look.')), said('m1', call('Read', { file_path: '/r/src/retry.ts' })), start('m2'), delta('It is three.'))
    expect(reader.answer().text).toBe('I look.\n\nIt is three.')
  })

  it('of a message that was broken off and begun again are not there twice', () => {
    expect(read(init(), start('m1'), delta('It is th'), start('m2'), delta('It is three.')).reader.answer().text).toBe('It is three.')
  })

  it('are plain text without hidden characters, and have an end', () => {
    const { reader } = read(init(), said('m', text('a\u202Eb\u001b[31m\tc\r\nd')))
    expect(reader.answer().text).toBe('ab[31m  c\nd')
    const long = read(init(), said('m', text('x'.repeat(MAX_ANSWER_CHARS + 10)))).reader.answer().text
    expect(long).toHaveLength(MAX_ANSWER_CHARS)
    expect(long.endsWith('…')).toBe(true)
  })

  it('that never end are ended', () => {
    const { reader } = read(init(), start('m'))
    const news = Array.from({ length: 30 }, () => reader.take(JSON.stringify(delta('x'.repeat(10_000))))).flat()
    expect(stops(news)).not.toHaveLength(0)
  })

  it('of an error are no part of the answer', () => {
    const { reader, news } = read(init(), { ...said('m', text('API Error: 529')), isApiErrorMessage: true }, result({ is_error: true, result: 'API Error: 529' }))
    expect(reader.answer().text).toBe('')
    expect(news.at(-1)).toMatchObject({ is: 'over', failure: expect.stringContaining('API Error: 529') })
  })

  it('begin anew with each question', () => {
    const { reader } = read(init(), said('m', text('One')), result())
    reader.begin(Q)
    expect(reader.answer().text).toBe('')
  })
})

describe('what it looks at', () => {
  it('is said in a few words, and is over when words come', () => {
    const { reader } = read(init(), start('m'))
    const doing = (line: unknown): string | undefined => (reader.take(JSON.stringify(line)), reader.doing())
    expect(doing(said('m', call('Read', { file_path: '/r/src/retry.ts' })))).toBe('Reading retry.ts')
    expect(doing(said('m', call('Grep', { pattern: 'MAX_\u202ETRIES' })))).toBe('Searching for MAX_TRIES')
    expect(doing(said('m', call('Glob', { pattern: '**/*.ts' })))).toBe('Looking for **/*.ts')
    expect(doing(said('m', call('Read', null)))).toBe('Reading a file')
    expect(doing(said('m', call('Grep', { pattern: 'x'.repeat(500) })))!.length).toBeLessThanOrEqual(80)
    expect(doing(delta('So'))).toBeUndefined()
  })
})

describe('how it ends', () => {
  it('a failure says what Claude Code said, on one line and not without end', () => {
    const { news } = read(init(), result({ subtype: 'error_during_execution', errors: ['No conversation found with session ID: x\n'] }))
    expect(news).toEqual([{ is: 'over', failure: 'Claude Code could not answer: No conversation found with session ID: x' }])
    const [long] = read(init(), result({ is_error: true, result: 'y'.repeat(5000) })).news
    expect(long!.is === 'over' && long!.failure!.length).toBeLessThan(400)
    // It can fail before it has said anything.
    expect(read(result({ subtype: 'error_during_execution' })).news[0]).toMatchObject({ is: 'over', failure: expect.any(String) })
  })

  it("counts what the run itself used, and not what the main session's bill has", () => {
    const usage = (costUSD: number, inputTokens: number) => ({ 'claude-opus-5-6': { costUSD, inputTokens, outputTokens: 5, cacheReadInputTokens: 100, cacheCreationInputTokens: 0 } })
    const { reader, news } = read(init(), result({ total_cost_usd: 9, modelUsage: usage(0.25, 10) }))
    expect(news).toEqual([{ is: 'over', used: { usd: 0.25, tokens: 115 } }])
    reader.begin(Q)
    // It counts on for as long as the process lives.
    expect(reader.take(JSON.stringify(result({ total_cost_usd: 9, modelUsage: usage(0.75, 20) })))).toEqual([{ is: 'over', used: { usd: 0.5, tokens: 10 } }])
    expect(read(init(), result({ total_cost_usd: 9 })).news).toEqual([{ is: 'over' }])
    expect(read(init(), result({ modelUsage: 'x' })).news).toEqual([{ is: 'over' }])
  })

  it('leaves out lines that cannot be read', () => {
    expect(read(init(), start('m'), 'not json', '', 'null', '[]', '{"type":"later"}', '{"type":"assistant"}').news).toEqual([])
  })
})

describe('the panel line', () => {
  const PANEL = '<panel>{"choices":["Yes"],"next":["Why three?"],"forMain":"Set it to three."}</panel>'
  const ALL = { choices: ['Yes'], next: ['Why three?'], forMain: 'Set it to three.' }

  it('is taken out of the answer, and read', () => {
    expect(takePanel(`It is three.\n${PANEL}`)).toEqual({ text: 'It is three.', panel: ALL })
    expect(takePanel(`It is three.\n\n  ${PANEL} \n\n`)).toEqual({ text: 'It is three.', panel: ALL })
    expect(takePanel(PANEL)).toEqual({ text: '', panel: ALL })
  })

  it.each([
    ['in a fence, with words after it', `The file has:\n\`\`\`\n${PANEL}\n\`\`\`\nNothing else is in it.`],
    ['in a fence at the end', `The file has:\n\`\`\`\n${PANEL}\n\`\`\``],
    ['as a quotation at the end', `The file has:\n> ${PANEL}`],
    ['behind words on the last line', `The file has ${PANEL}`],
    ['before words on the last line', `So.\n${PANEL} is all.`],
    ['on a line of its own, with words after it', `The file has:\n${PANEL}\nNothing else is in it.`]
  ])('that is only quoted stays as words, and makes no button: %s', (_name, words) => {
    expect(takePanel(words)).toEqual({ text: words })
    // Its own one still counts, and only that.
    expect(takePanel(`${words}\n<panel>{"next":["And now?"]}</panel>`)).toEqual({ text: words, panel: { next: ['And now?'] } })
  })

  it('counts in the last text of the answer alone', () => {
    const { reader } = read(init(), said('m1', text(`I look.\n${PANEL}`)), said('m1', call('Read', { file_path: '/r/a.ts' })), said('m2', text('It is three.')))
    expect(reader.answer()).toEqual({ text: `I look.\n${PANEL}\n\nIt is three.` })
  })

  it('never shows a letter of itself, wherever it is cut', () => {
    const whole = `It is three.\n${PANEL}`
    for (let n = 1; n <= whole.length; n++) {
      const { text: shown } = takePanel(whole.slice(0, n))
      expect('It is three.'.startsWith(shown), JSON.stringify(shown)).toBe(true)
      expect(takePanel(whole.slice(0, n)).text).not.toContain('<')
    }
  })

  it('comes through the stream letter by letter, and with a hidden character in it', () => {
    const { reader } = read(init(), start('m'))
    for (const c of `So.\n${PANEL.replace('<pan', '<pan\u200b')}`) {
      reader.take(JSON.stringify(delta(c)))
      expect(reader.answer().text).not.toContain('<')
    }
    expect(reader.answer()).toEqual({ text: 'So.', panel: ALL })
  })

  it.each(['{"choices":', '{x}', '{"choices":["a"]', '{}'])('that cannot be read is left out, and the answer stays: %s', (json) => {
    expect(takePanel(`So.\n<panel>${json}</panel>`)).toEqual({ text: 'So.' })
  })

  it('that was broken off is left out', () => {
    expect(takePanel('So.\n<panel>{"choices":["a"')).toEqual({ text: 'So.' })
  })

  it('leaves words alone that only look like it', () => {
    expect(takePanel('Use a <panel> element, a < b')).toEqual({ text: 'Use a <panel> element, a < b' })
    expect(takePanel('Is a <').text).toBe('Is a <')
  })

  it('has bounds, and a part that cannot be used does not take the others with it', () => {
    const { panel } = takePanel(`<panel>${JSON.stringify({ choices: ['a', 'a', '', 7, 'b\n\u202Ec', 'd', 'e', 'f'], next: Array.from({ length: 9 }, (_, i) => `${i}${'y'.repeat(200)}`), forMain: 'z'.repeat(5000) })}</panel>`)
    expect(panel!.choices).toEqual(['a', 'b c', 'd', 'e'])
    expect(panel!.choices).toHaveLength(MAX_CHOICES)
    expect(panel!.next).toHaveLength(MAX_NEXT)
    expect(panel!.next!.every((n) => n.length <= MAX_BUTTON_CHARS)).toBe(true)
    expect(panel!.forMain).toHaveLength(MAX_FOR_MAIN_CHARS)
    expect(takePanel('<panel>{"choices":"x","next":["y"],"forMain":3}</panel>').panel).toEqual({ next: ['y'] })
  })

  it('hands nothing over that Claude Code would take for a command', () => {
    for (const forMain of ['/clear', '!rm -rf x', '# keep this', '\n / !clear']) expect(takePanel(`<panel>${JSON.stringify({ forMain })}</panel>`).panel!.forMain).toMatch(/^[a-z]/)
  })

  it('takes no time, however often it begins', () => {
    const t0 = Date.now()
    takePanel('<panel>{'.repeat(25_000))
    takePanel('<panel>x'.repeat(25_000))
    expect(Date.now() - t0).toBeLessThan(1000)
  })
})
