import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createWatcherState, MAX_KEPT_PEOPLE, MAX_KEPT_TOOLS } from '../../src/main/watcher/watcherState'

let dir: string
let file: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-watcher-state-'))
  file = join(dir, 'app', 'watcher-state.json')
})
afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))

describe('what the watcher remembers across restarts', () => {
  it('knows nothing at first, and keeps what it is told', async () => {
    const state = createWatcherState(file)
    expect(await state.read()).toEqual({ tools: [], lookedBack: false })
    await state.saw({ tools: ['mcp__a__one', 'mcp__a__two'], users: ['U0123ABCD'] })
    await state.setLookedBack()
    expect(await createWatcherState(file).read()).toEqual({ tools: ['mcp__a__one', 'mcp__a__two'], user: 'U0123ABCD', lookedBack: true })
  })

  it('adds names to those it has: a tool that is not loaded any more is not in the next list', async () => {
    const state = createWatcherState(file)
    await Promise.all([state.saw({ tools: ['mcp__a__one'], users: [] }), state.setLookedBack(), state.saw({ tools: ['mcp__a__two', 'mcp__a__one'], users: [] })])
    // The one seen last is at the end.
    expect(await state.read()).toEqual({ tools: ['mcp__a__two', 'mcp__a__one'], lookedBack: true })
    await state.saw({ tools: ['mcp__a__two'], users: [] })
    expect((await state.read()).tools).toEqual(['mcp__a__one', 'mcp__a__two'])
  })

  it('who has written without the mark of an app, the latest last, and no more than so many', async () => {
    const state = createWatcherState(file)
    await state.saw({ tools: [], users: [], people: ['U0EXAMPLE1', 'U0EXAMPLE2'] })
    await state.saw({ tools: [], users: [] })
    await state.saw({ tools: [], users: [], people: ['U0EXAMPLE1', 'no id'] })
    expect((await createWatcherState(file).read()).people).toEqual(['U0EXAMPLE2', 'U0EXAMPLE1'])
    await state.saw({ tools: [], users: [], people: Array.from({ length: MAX_KEPT_PEOPLE }, (_, i) => `U0MANY${i}`) })
    expect((await state.read()).people).toHaveLength(MAX_KEPT_PEOPLE)
    const mark = (n: number): string => `D0EXAMPLE1/17000000${10 + n}.000100/U0EXAMPLE7`
    await state.saw({ tools: [], users: [], marked: [mark(1), mark(2), 'D0EXAMPLE1/yesterday/U0EXAMPLE7'] })
    await state.saw({ tools: [], users: [], marked: [mark(1)] })
    expect((await createWatcherState(file).read()).marked).toEqual([mark(2), mark(1)])
  })

  describe('who the user is', () => {
    const [ME, X, Y] = ['U0123ABCD', 'W0999WXYZ', 'U0777AAAA']
    /** What is known after checks that looked for these people. Each one reads the file anew, as after a restart. */
    async function after(...checks: string[][]): Promise<{ user?: string; maybe?: string }> {
      for (const users of checks) await createWatcherState(file).saw({ tools: [], users })
      const { user, maybe } = await createWatcherState(file).read()
      return { ...(user && { user }), ...(maybe && { maybe }) }
    }
    it.each<[string, string[][], { user?: string; maybe?: string }]>([
      ['the first one that a check looked for alone', [[ME]], { user: ME }],
      ['nobody, when the first check looked for two', [[ME, X]], {}],
      ['the same for a check that looked for nobody', [[ME], []], { user: ME }],
      ['another one only after a second check', [[ME], [X]], { user: ME, maybe: X }],
      ['and then that one', [[ME], [X], [X]], { user: X }],
      ['not after a check for the user in between', [[ME], [X], [ME], [X]], { user: ME, maybe: X }],
      ['not after a check for both in between', [[ME], [X], [ME, X], [X]], { user: ME, maybe: X }],
      ['not after two checks for two others', [[ME], [X], [Y]], { user: ME, maybe: Y }],
      ['not after a check for the two others at once', [[ME], [X], [X, Y]], { user: ME, maybe: X }],
      ['nothing that is no id of a person', [[ME], ['S0123ABCD'], ['jane.doe'], ['W0999WXYZ|x'], ['']], { user: ME }]
    ])('%s', async (_n, checks, known) => {
      expect(await after(...checks)).toEqual(known)
    })

    const [AT, HOUR] = [1_798_000_000_000, 3_600_000]
    it.each<[string, Array<[string, number]>, object]>([
      ['the first one: nothing was missed', [[ME, AT]], { user: ME, sureAt: AT }],
      ['the same again', [[ME, AT], [ME, AT + HOUR]], { user: ME, sureAt: AT + HOUR }],
      ['another one: what came since the last check that was sure is read once more', [[ME, AT], [X, AT + 5 * HOUR]], { user: X, sureAt: AT + 5 * HOUR, rereadFrom: AT }],
      ['another one after a week: two days', [[ME, AT], [X, AT + 168 * HOUR]], { user: X, sureAt: AT + 168 * HOUR, rereadFrom: AT + 120 * HOUR }],
      ['and back, before that was read: from the earlier one', [[ME, AT], [X, AT + 5 * HOUR], [ME, AT + 6 * HOUR]], { user: ME, sureAt: AT + 6 * HOUR, rereadFrom: AT }]
    ])('by Slack’s own word at once: %s', async (_n, said, known) => {
      for (const [id, at] of said) await createWatcherState(file).isUser(id, at)
      expect(await createWatcherState(file).read()).toEqual({ tools: [], lookedBack: false, ...known })
    })

    it('goes back too when the old way has found another one, until that was read', async () => {
      const state = createWatcherState(file)
      await state.isUser(ME, AT)
      for (const at of [AT + HOUR, AT + 2 * HOUR]) await state.saw({ tools: [], users: [X], at })
      expect(await state.read()).toMatchObject({ user: X, rereadFrom: AT })
      await state.haveReread(AT + 1)
      expect((await state.read()).rereadFrom).toBe(AT)
      await state.haveReread(AT)
      expect((await state.read()).rereadFrom).toBeUndefined()
    })
  })

  it('keeps how often a connector could not be read, each for itself, until it was', async () => {
    const state = createWatcherState(file)
    const how = { checks: 2, at: 1_798_000_000_000, versions: '1.2.0/2.1.355', why: 'a thread: no JSON' }
    await state.setNotRead('slack', how)
    await state.setNotRead('jira', { ...how, checks: 1 })
    await state.setNotRead('slack', undefined)
    expect((await createWatcherState(file).read()).notRead).toEqual({ jira: { ...how, checks: 1 } })
  })

  it('writes nothing when nothing is new, and leaves no other file behind', async () => {
    const state = createWatcherState(file)
    await state.saw({ tools: ['mcp__a__one'], users: [] })
    await writeFile(file, `${await readFile(file, 'utf8')}\n`)
    const before = await readFile(file, 'utf8')
    await state.saw({ tools: ['mcp__a__one'], users: [] })
    await state.saw({ tools: [], users: [] })
    expect(await readFile(file, 'utf8')).toBe(before)
    expect(await readdir(join(dir, 'app'))).toEqual(['watcher-state.json'])
  })

  it.each([
    ['damaged', '{"tools":['],
    ['a list', '[1]'],
    ['of other types', '{"tools":"mcp__a__one","lookedBack":"yes","user":"me","maybe":7}']
  ])('a file that is %s counts as none, and is good again after the next save', async (_n, text) => {
    const state = createWatcherState(file)
    await state.saw({ tools: ['mcp__a__old'], users: [] })
    await writeFile(file, text)
    expect(await state.read()).toEqual({ tools: [], lookedBack: false })
    await state.saw({ tools: ['mcp__a__one'], users: [] })
    expect(await state.read()).toEqual({ tools: ['mcp__a__one'], lookedBack: false })
  })

  it('keeps only names of MCP tools, and not without end: the oldest go', async () => {
    const state = createWatcherState(file)
    await state.saw({ tools: ['Bash', 'mcp__a__x y', '--model', `mcp__a__${'x'.repeat(300)}`, 'mcp__a__one'], users: [] })
    expect((await state.read()).tools).toEqual(['mcp__a__one'])
    await state.saw({ tools: Array.from({ length: MAX_KEPT_TOOLS }, (_, i) => `mcp__b__t${i}`), users: [] })
    const { tools } = await state.read()
    expect(tools).toHaveLength(MAX_KEPT_TOOLS)
    expect(tools).not.toContain('mcp__a__one')
  })

  it('keeps the channels that a search of public ones has found, and nothing that is no channel', async () => {
    const state = createWatcherState(file)
    await state.saw({ tools: [], users: [], publicChannels: ['C0CHAN001', 'D0CHAN001', 'G0CHAN001', '#ops'] })
    await state.saw({ tools: ['mcp__a__one'], users: [] })
    await state.saw({ tools: [], users: [], publicChannels: ['C0CHAN002', 'C0CHAN001'] })
    expect((await state.read()).publicChannels).toEqual(['C0CHAN002', 'C0CHAN001'])
  })
})
