import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createKnownTools, createTeamsState } from '../../src/main/watcher/teamsState'
import { createWatcherState } from '../../src/main/watcher/watcherState'

let dir: string
let file: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-teams-state-'))
  file = join(dir, 'teams-state.json')
})
afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))

const TROUBLE = { misses: 1, missedUntil: 5, span: 3_600_000, heavyUntil: 6, unanswered: 0 }
const json = async (): Promise<unknown> => JSON.parse(await readFile(file, 'utf8'))

describe('what the Teams checks remember', () => {
  it('nothing at first; each change is added to the others, also two at once', async () => {
    const state = createTeamsState(file)
    expect(await state.read()).toEqual({ tools: [], ahead: [] })
    await Promise.all([state.save({ beganAt: 100, wasOff: false }), state.save({ start: 50, ahead: [{ from: 60, to: 70 }], trouble: TROUBLE })])
    await state.save({ tools: ['mcp__work_365__chat_message_search'] })
    expect(await createTeamsState(file).read()).toEqual({ tools: ['mcp__work_365__chat_message_search'], beganAt: 100, wasOff: false, start: 50, ahead: [{ from: 60, to: 70 }], trouble: TROUBLE })
  })

  it('a damaged field goes alone, and a name that is none of a tool never reaches a command line', async () => {
    await writeFile(file, JSON.stringify({ tools: ['mcp__a__b', '--settings', 7, 'Bash'], beganAt: 'soon', start: -4, ahead: [{ from: 9, to: 3 }], trouble: { misses: 'x' }, readAt: 80 }))
    expect(await createTeamsState(file).read()).toEqual({ tools: ['mcp__a__b'], ahead: [], readAt: 80 })
  })

  it('what was read with something missing, and of its reasons only those that this version knows', async () => {
    const missing = [{ from: 1, to: 2, whys: ['cut-off', 'of a newer version', 7] }]
    await writeFile(file, JSON.stringify({ tried: [{ from: 3, to: 4 }], missing }))
    expect(await createTeamsState(file).read()).toEqual({ tools: [], ahead: [], tried: [{ from: 3, to: 4 }], missing: [{ from: 1, to: 2, whys: ['cut-off'] }] })
  })

  it('fields of a newer version stay', async () => {
    await writeFile(file, JSON.stringify({ beganAt: 1, places: { a: 1 } }))
    await createTeamsState(file).save({ beganAt: 2 })
    expect(await json()).toEqual({ beganAt: 2, places: { a: 1 } })
  })

  it.each(['{"beganAt": 1', '[]', ''])('a file that cannot be read (%j) is as none, and is never replaced', async (text) => {
    await writeFile(file, text)
    const state = createTeamsState(file)
    expect(await state.read()).toEqual({ tools: [], ahead: [] })
    await expect(state.save({ beganAt: 2 })).rejects.toThrow('teams-state.json is damaged')
    expect(await readFile(file, 'utf8')).toBe(text)
  })
})

describe('the tools that a Teams check knows', () => {
  it('those of the watcher\'s checks and its own, the latest at the end; the watcher\'s file never changes by it', async () => {
    const watcher = createWatcherState(join(dir, 'watcher-state.json'))
    await watcher.saw({ tools: ['mcp__a__one', 'mcp__a__two'], users: [] })
    const before = await readFile(join(dir, 'watcher-state.json'), 'utf8')
    const tools = createKnownTools(watcher, createTeamsState(file))
    await tools.saw(['mcp__b__three', 'mcp__a__one', 'mcp__b__three'])
    await tools.saw(['mcp__b__four'])
    expect(await tools.known()).toEqual(['mcp__a__two', 'mcp__b__three', 'mcp__a__one', 'mcp__b__four'])
    expect(await readFile(join(dir, 'watcher-state.json'), 'utf8')).toBe(before)
  })
})
