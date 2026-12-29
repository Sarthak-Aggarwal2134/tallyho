// Who may ask in a side conversation, which process answers, when each one ends, and what is kept. Without processes: those are in sideRun.test.ts.
import type { AppRun } from '@shared/appUsage'
import { onAppRun } from '../../src/main/usage/meter'
import { randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import { KEPT_TURNS, MAX_QUESTION_CHARS } from '@shared/sideChat'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import { SIDE_LIMITS } from '../../src/main/side/sideDesk'
import { SIDE_PROMPT } from '../../src/main/side/sidePrompt'
import { onClaudeUsage } from '../../src/main/usage/claude'
import type { UsageReading } from '../../src/main/usage/reading'
import { INIT, MAIN, OTHER, settled, sideWorld, until } from './sideWorld'

type World = Awaited<ReturnType<typeof sideWorld>>
let w: World
const make = async (...a: Parameters<typeof sideWorld>): Promise<World> => (w = await sideWorld(...a))
const wait = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)
const file = (id = 'T1'): string => join(w.root, 'tickets', id, 'side-chat.json')
const kept = async (id = 'T1'): Promise<{ turns: Array<Record<string, unknown>> }> => JSON.parse(await readFile(file(id), 'utf8').catch(() => '{"turns":[]}'))
const PANEL = '<panel>{"next":["Why three?"],"forMain":"Set it to three."}</panel>'
const event = (e: Record<string, unknown>): TdEvent => ({ at: w.clock.now + 5, sessionId: MAIN, ...e }) as unknown as TdEvent

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
afterEach(async () => {
  await w.desk.stopAll()
  await settled()
  // Whatever a test did: nothing is left.
  expect(w.alive()).toEqual([])
  vi.useRealTimers()
  await chmod(join(w.root, 'tickets', 'T1'), 0o700).catch(() => undefined)
  await rm(w.root, { recursive: true, force: true, maxRetries: 5 })
})

describe('a question', () => {
  it('branches off the main session, in its folder, and its answer comes word by word', async () => {
    await make()
    w.set('T1', { model: 'opus', effort: 'high' })
    const run = await w.asked('Why?')
    expect(run.o).toMatchObject({ binary: '/bin/claude', cwd: join(w.root, 'work', 'T1') })
    expect(run.o.args.slice(0, 5)).toEqual(['-p', '--resume', MAIN, '--fork-session', '--no-session-persistence'])
    expect(run.o.args.slice(-4)).toEqual(['--model', 'opus', '--effort', 'high'])
    expect(await readFile(join(w.root, 'side-prompt.md'), 'utf8')).toBe(SIDE_PROMPT)
    expect(await w.last()).toMatchObject({ question: 'Why?', state: 'waiting', answer: '' })
    run.print(INIT)
    run.say('It ')
    run.say('is three.')
    expect(await w.last()).toMatchObject({ state: 'answering', answer: 'It is three.' })
    run.say(`\n${PANEL}`)
    run.finish()
    expect(await w.last()).toEqual({ id: expect.any(String), at: 1_000_000, question: 'Why?', answer: 'It is three.', state: 'done', next: ['Why three?'], forMain: 'Set it to three.' })
    await until(async () => (await kept()).turns[0]?.['state'] === 'done')
  })

  it('with the code index: it is lent for the ticket\'s folder, named in its rules and allowed, and given back when the process is gone', async () => {
    const end = vi.fn(async () => undefined)
    const lendCode = vi.fn(async () => ({ configFile: '/data/code-tool/x.json', end }))
    await make({ lendCode })
    w.set('T1', { repoPath: '/work/repo' })
    const run = await w.asked('Why?')
    expect(lendCode).toHaveBeenCalledWith({ folder: join(w.root, 'work', 'T1'), repo: '/work/repo' })
    expect(run.o.args[run.o.args.indexOf('--mcp-config') + 1]).toBe('/data/code-tool/x.json')
    expect(run.o.args[run.o.args.indexOf('--append-system-prompt-file') + 1]).toBe(join(w.root, 'side-prompt-code.md'))
    expect(run.asked[0]).toContain('mcp__plugin_tallyho_tallyho__code')
    run.print({ ...INIT, tools: [...INIT.tools, 'mcp__plugin_tallyho_tallyho__code'], mcp_servers: [{ name: 'plugin_tallyho_tallyho', status: 'connected' }] })
    run.say('Three.')
    run.finish()
    expect(await w.last()).toMatchObject({ state: 'done', answer: 'Three.' })
    expect(end).not.toHaveBeenCalled()
    run.go()
    expect(end).toHaveBeenCalledTimes(1)
  })

  it('of a ticket without a repo has no code index: it can be in any folder', async () => {
    const lendCode = vi.fn(async () => undefined)
    await make({ lendCode })
    const run = await w.asked('Why?')
    expect(lendCode).not.toHaveBeenCalled()
    expect(run.o.args).not.toContain('--mcp-config')
  })

  it('that was stopped before its process began gives the index back too', async () => {
    const end = vi.fn(async () => undefined)
    let give = (): void => undefined
    await make({ lendCode: () => new Promise((r) => (give = () => r({ configFile: '/x.json', end }))) })
    w.set('T1', { repoPath: '/work/repo' })
    void w.ask('Why?')
    await until(async () => (await w.last())?.state === 'waiting')
    await w.desk.stop('T1')
    give()
    await until(async () => end.mock.calls.length === 1)
    expect(w.runs).toEqual([])
  })

  it('hands what its lines say of the limits to the desk for usage, and is none the worse for one that fails', async () => {
    const limits = { type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { five_hour: { utilization: 0.5 } } } }
    const heard: UsageReading[] = []
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      await make()
      onClaudeUsage((r) => heard.push(r))
      const run = await w.asked('Why?')
      run.print(INIT, limits)
      expect(heard).toMatchObject([{ provider: 'claude', windows: [{ name: '5 hours', left: 0.5 }] }])
      onClaudeUsage(() => {
        throw new Error('full disk')
      })
      run.print(limits)
      run.say('So.')
      run.finish()
      expect(await w.last()).toMatchObject({ state: 'done', answer: 'So.' })
    } finally {
      onClaudeUsage(undefined)
      error.mockRestore()
    }
  })

  it("has no token of the app in the process's environment", async () => {
    await make()
    expect(Object.keys((await w.asked('Why?')).o.env).sort()).toEqual(['CLAUDE_CODE_DISABLE_ADVISOR_TOOL', 'CLAUDE_CODE_DISABLE_CRON', 'HOME', 'PATH'])
  })

  it('goes to the same process while it is there, and tells it only what is new', async () => {
    await make()
    const run = await w.talk('Why?', 'So.')
    await w.talk('And why not four?', 'Slow.')
    expect(w.runs).toHaveLength(1)
    expect(run.asked[1]).toBe('My question:\nAnd why not four?')
    expect((await w.desk.read('T1')).turns.map((t) => t.answer)).toEqual(['So.', 'Slow.'])
  })

  it('is one at a time for each ticket, also when two come at once', async () => {
    await make({}, { ids: ['T1', 'T2'] })
    const [a, b, c] = await Promise.all([w.ask('One'), w.ask('Two'), w.ask('Three', { id: 'T2' })])
    expect([a, b, c].map((r) => r.ok)).toEqual([true, false, true])
    await until(() => w.runs.length === 2)
    expect(await w.ask('Four')).toMatchObject({ ok: false, reason: expect.stringContaining('still answering') })
    expect((await w.desk.read('T1')).turns).toHaveLength(1)
  })

  it('with a known id never asks twice: at once, later, after a start of the app, and after it was cleared', async () => {
    await make()
    const turn = randomUUID()
    expect(await Promise.all([w.ask('Why?', { turn }), w.ask('Why?', { turn })])).toEqual([{ ok: true }, { ok: true }])
    await until(() => w.runs.length === 1)
    w.runs[0]!.print(INIT)
    w.runs[0]!.say('So.')
    w.runs[0]!.finish()
    expect(await w.ask('Why?', { turn })).toEqual({ ok: true })
    await w.desk.clear('T1')
    expect(await w.ask('Why?', { turn })).toEqual({ ok: true })
    expect(w.runs[0]!.asked).toHaveLength(1)
    const later = randomUUID()
    await w.asked('And?', { turn: later })
    await w.desk.stopAll()
    const again = await sideWorld({}, { root: w.root })
    expect(await again.ask('And?', { turn: later })).toEqual({ ok: true })
    await settled()
    expect(again.runs).toHaveLength(0)
  })

  it('is known by its id to who has to know whether it was taken: also while it is looked at, when it was refused, and after it was cleared', async () => {
    await make({}, { ids: ['T1', 'T2'] })
    const [taken, refused] = [randomUUID(), randomUUID()]
    w.set('T2', { sessionId: undefined })
    const asks = [w.ask('Why?', { turn: taken }), w.ask('How?', { id: 'T2', turn: refused })]
    expect(await Promise.all([w.desk.wasAsked('T1', taken), w.desk.wasAsked('T2', refused), w.desk.wasAsked('T1', refused)])).toEqual([true, false, false])
    await Promise.all(asks)
    await w.desk.clear('T1')
    expect(await w.desk.wasAsked('T1', taken)).toBe(true)
  })

  it('that is empty or too long is not asked', async () => {
    await make()
    for (const text of ['', ' \n\u200b', 'x'.repeat(MAX_QUESTION_CHARS + 1)]) expect((await w.ask(text)).ok).toBe(false)
    expect((await w.desk.read('T1')).turns).toEqual([])
  })

  it('says which part of the page it is about, on one line and with an end', async () => {
    await make()
    await w.ask('Why?', { about: `The\nways ${'x'.repeat(5000)}` })
    expect((await w.last()).about).toMatch(/^The ways x{190}…$/)
  })

  it('sends its words at most twenty times a second, and the last of them always', async () => {
    await make()
    const run = await w.asked('Why?')
    run.print(INIT)
    for (let i = 0; i < 1000; i++) {
      run.say('x')
      if (i % 10 === 9) await wait(5)
    }
    await wait(SIDE_LIMITS.wordsMs)
    expect(w.words.length).toBeLessThanOrEqual(500 / SIDE_LIMITS.wordsMs + 2)
    expect(w.words.at(-1)!.answer).toBe('x'.repeat(1000))
  })

  it('shows what is looked at, until words come', async () => {
    await make()
    const run = await w.asked('Why?')
    run.print(INIT, { type: 'assistant', user_message_uuid: run.question, message: { id: 'm', content: [{ type: 'tool_use', id: 'c', name: 'Read', input: { file_path: '/r/retry.ts' } }] } })
    expect(w.chats.at(-1)!.turns[0]).toMatchObject({ state: 'waiting', doing: 'Reading retry.ts' })
    run.say('So.')
    expect(w.chats.at(-1)!.turns[0]).toMatchObject({ state: 'answering', answer: 'So.' })
    expect(w.chats.at(-1)!.turns[0]).not.toHaveProperty('doing')
  })

  it(`keeps the last ${KEPT_TURNS}`, async () => {
    await make()
    await mkdir(join(w.root, 'tickets', 'T1'), { recursive: true })
    await writeFile(file(), JSON.stringify({ turns: Array.from({ length: KEPT_TURNS }, (_, i) => ({ id: `${i}`, at: i, question: 'q', answer: 'a', state: 'done' })) }))
    await w.talk('Why?', 'So.')
    const { turns } = await w.desk.read('T1')
    expect([turns.length, turns[0]!.id, turns.at(-1)!.question]).toEqual([KEPT_TURNS, '1', 'Why?'])
  })
})

describe('when nothing can be asked', () => {
  const cases: Array<[string, string, () => Promise<unknown>]> = [
    ['no-conversation', 'the ticket was never started', async () => (await make()).set('T1', { sessionId: undefined })],
    ['no-conversation', 'its session id is none', async () => (await make()).set('T1', { sessionId: '--mcp-config' })],
    ['no-conversation', 'nothing was ever sent in it', async () => (await make()).events.push(event({ kind: 'session-launched', mode: 'new' }))],
    ['no-conversation', 'there is no such ticket', async () => (await make()).tickets.clear()],
    ['no-folder', 'its folder is gone', async () => rm(join((await make()).root, 'work', 'T1'), { recursive: true })],
    ['no-folder', 'its folder was removed, and another ticket has one there now', async () => (await make()).set('T1', { folderRemoved: true })],
    ['no-claude', 'there is no Claude Code', () => make({ claude: async () => ({ binary: null, caps: null }) })],
    ['old-claude', 'Claude Code is older', () => make({ claude: async () => ({ binary: '/c', caps: detectCapabilities('2.1.357') }) })]
  ]
  it.each(cases)('%s: %s', async (cannot, _why, setUp) => {
    await setUp()
    expect(await w.desk.read('T1')).toEqual({ ticketId: 'T1', turns: [], cannot })
    expect(await w.ask('Why?')).toEqual({ ok: false, reason: expect.any(String) })
    expect((await w.desk.read('T1')).turns).toEqual([])
    expect(w.runs).toEqual([])
  })

  it('a Claude Code that is there and gives no version is not one that is missing: the reason says so', async () => {
    await make({ claude: async () => ({ binary: '/c', caps: null }) })
    expect(await w.desk.read('T1')).toEqual({ ticketId: 'T1', turns: [], cannot: 'no-claude' })
    expect(await w.ask('Why?')).toEqual({ ok: false, reason: 'Claude Code could not be asked for its version. Try again.' })
  })

  it('a conversation in which something was sent can be asked about', async () => {
    await make()
    w.events.push(event({ kind: 'session-launched', mode: 'new' }), event({ kind: 'prompt', text: 'x', fromHelper: false }))
    expect(await w.desk.read('T1')).toEqual({ ticketId: 'T1', turns: [] })
  })

  it('of a session that was taken over there is one from the first moment, as what was said before is in no log; it reads where he had begun', async () => {
    const world = await make()
    const [folder, cwd] = [join(world.root, 'work', 'T1'), join(world.root, 'work', 'T1', 'web')]
    await mkdir(cwd)
    world.set('T1', { startMode: 'taken-over', takenOver: { at: 1, folder, cwd, place: 'worktree' } })
    world.events.push(event({ kind: 'session-launched', mode: 'resume' }))
    expect(await world.desk.read('T1')).toEqual({ ticketId: 'T1', turns: [] })
    await world.talk('Why?', 'So.')
    expect(world.runs[0]!.o.cwd).toBe(cwd)
    // It has not gone anywhere.
    world.desk.onTicket({ ...world.tickets.get('T1')!, updatedAt: 9 })
    expect(world.runs[0]!.isKilled).toBe(false)
  })

  it('reading starts nothing and writes nothing', async () => {
    await make()
    await w.desk.read('T1')
    expect(w.runs).toEqual([])
    await expect(readFile(file())).rejects.toThrow('ENOENT')
  })
})

describe('what goes wrong', () => {
  it('another tool or an MCP server ends the process at once, and the answer says why', async () => {
    await make()
    const run = await w.asked('Why?')
    run.print({ ...INIT, mcp_servers: [{ name: 'notes', status: 'connected' }] })
    expect(run.isKilled).toBe(true)
    run.say('Done!')
    expect(await w.last()).toMatchObject({ state: 'failed', answer: '', why: expect.stringContaining('notes') })
  })

  it('also when it comes while nobody asks', async () => {
    await make()
    const run = await w.talk('Why?', 'So.')
    run.print({ ...INIT, tools: ['Write'] })
    expect(run.isKilled).toBe(true)
    expect(await w.last()).toMatchObject({ state: 'done' })
  })

  it('a process that dies in the middle leaves its words, and the next question branches off anew and knows them', async () => {
    await make()
    const run = await w.asked('Why?')
    run.print(INIT)
    run.say('Half of\n<pan')
    run.go({ code: 3, said: 'out of memory' })
    expect(await w.last()).toMatchObject({ state: 'failed', answer: 'Half of', why: expect.stringMatching(/code 3.*out of memory/) })
    const next = await w.asked('Again?')
    expect(next).not.toBe(run)
    expect(next.asked[0]).toContain('> I asked: Why?\n> You answered:\n> > Half of')
  })

  it('one that never answers is ended', async () => {
    await make()
    const run = await w.asked('Why?')
    await wait(SIDE_LIMITS.silentMs - 1)
    expect(run.isKilled).toBe(false)
    await wait(1)
    expect(run.isKilled).toBe(true)
    expect(await w.last()).toMatchObject({ state: 'failed', why: expect.stringContaining('3 minutes') })
  })

  it('one that goes on without end is ended too', async () => {
    await make()
    const run = await w.asked('Why?')
    run.print(INIT)
    for (let ms = 0; ms < SIDE_LIMITS.answerMs; ms += MINUTE) {
      expect(run.isKilled).toBe(false)
      run.say('x')
      await wait(MINUTE)
    }
    expect(run.isKilled).toBe(true)
    expect(await w.last()).toMatchObject({ state: 'failed', answer: 'x'.repeat(15), why: expect.stringContaining('15 minutes') })
  })

  it.each<[string, Record<string, unknown>, RegExp]>([
    ['an error of the service', { is_error: true, result: 'API Error: 529 overloaded' }, /529/],
    ['a conversation that is not there', { subtype: 'error_during_execution', errors: ['No conversation found with session ID: x'] }, /no record/],
    ['no words', {}, /no answer/]
  ])('%s is said, and ends the process', async (_name, result, why) => {
    await make()
    const run = await w.asked('Why?')
    run.print(INIT)
    run.finish(result)
    expect(await w.last()).toMatchObject({ state: 'failed', why: expect.stringMatching(why) })
    expect(run.isKilled).toBe(true)
  })

  it('a start that fails is an answer that failed', async () => {
    await make({
      start: () => {
        throw new Error('EMFILE')
      }
    })
    expect(await w.ask('Why?')).toEqual({ ok: true })
    await until(async () => (await w.last()).state === 'failed')
    expect(w.errors).toHaveLength(1)
  })
})

const MINUTE = 60_000

describe('a turn that nobody asked for', () => {
  const ofItsOwn = (text: string): object => ({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } })
  const itsEnd = { type: 'result', subtype: 'success', is_error: false, result: 'has ended.', modelUsage: { m: { costUSD: 0.5, inputTokens: 7 } } }

  it.each([['the line that says what it has', INIT], ['a word', ofItsOwn('The build')], ['its end', itsEnd]])('ends the process with its first line, before it can cost more: %s', async (_name, line) => {
    await make()
    const run = await w.talk('One', 'So.')
    run.print(line)
    expect(run.isKilled).toBe(true)
    expect(w.logged).toEqual([])
    expect((await w.desk.read('T1')).turns).toMatchObject([{ state: 'done', answer: 'So.' }])
    expect((await w.asked('Two')).asked[0]).toContain('> I asked: One')
  })

  it.each([['its words', [ofItsOwn('The build'), ofItsOwn(' has ended.'), itsEnd]], ['its end alone', [itsEnd]]])('that is under way when a question comes never gives it %s: it says to ask again', async (_name, lines) => {
    await make()
    const run = await w.talk('One', 'So.')
    await w.ask('Two')
    run.print(...lines)
    expect(run.isKilled).toBe(true)
    run.print(INIT)
    run.say('The real answer to Two.')
    run.finish()
    expect(await w.last()).toMatchObject({ question: 'Two', state: 'failed', answer: '', why: expect.stringContaining('Ask again') })
  })
})

describe('stop, renew and clear', () => {
  it('stop ends the process, and what came stays', async () => {
    await make()
    const run = await w.asked('Why?')
    run.print(INIT)
    run.say('Half')
    expect(await w.desk.stop('T1')).toEqual({ ok: true })
    expect(run.isKilled).toBe(true)
    expect(await w.last()).toMatchObject({ state: 'stopped', answer: 'Half' })
    expect(await w.desk.stop('T1')).toEqual({ ok: true })
  })

  it('stop comes before the process: then none is started', async () => {
    await make()
    expect(await w.ask('Why?')).toEqual({ ok: true })
    void w.desk.stop('T1')
    await settled()
    expect(w.runs).toEqual([])
    expect(await w.last()).toMatchObject({ state: 'stopped' })
    // Also while it is looked at whether anything can be asked at all.
    const asking = w.ask('And?')
    await Promise.all([w.desk.stop('T1'), expect(asking).resolves.toMatchObject({ ok: false })])
    await settled()
    expect(w.runs).toEqual([])
  })

  it('renew lets the next question branch off anew, with what was said before', async () => {
    await make()
    const run = await w.talk('Why?', 'So.')
    expect(await w.desk.read('T1')).toMatchObject({ knowsUntil: 1_000_000 })
    expect(await w.desk.renew('T1')).toEqual({ ok: true })
    expect(run.isKilled).toBe(true)
    expect(await w.desk.read('T1')).not.toHaveProperty('knowsUntil')
    expect(w.runs).toHaveLength(1)
    w.clock.now += 5
    const next = await w.asked('And?')
    expect(next.asked[0]).toContain('> I asked: Why?\n> You answered:\n> > So.')
    expect(await w.desk.read('T1')).toMatchObject({ knowsUntil: 1_000_005 })
    expect((await w.desk.renew('T1')).ok).toBe(false)
  })

  it('clear takes all away, also from what the next process is told', async () => {
    await make()
    const run = await w.asked('Why?')
    run.print(INIT)
    run.say('Half')
    expect(await w.desk.clear('T1')).toEqual({ ok: true })
    expect(run.isKilled).toBe(true)
    expect((await w.desk.read('T1')).turns).toEqual([])
    await settled()
    expect(await kept()).toEqual({ turns: [] })
    expect((await w.asked('And?')).asked[0]).not.toContain('Why?')
  })
})

describe('the end of a process', () => {
  it('comes after ten minutes without a question', async () => {
    await make()
    const run = await w.talk('Why?', 'So.')
    await wait(9 * MINUTE)
    await w.talk('And?', 'So.')
    await wait(10 * MINUTE - 1)
    expect(run.isKilled).toBe(false)
    await wait(1)
    expect(run.isKilled).toBe(true)
    await until(() => w.chats.at(-1)!.knowsUntil === undefined)
  })

  it.each<[string, Parameters<World['set']>[1]]>([
    ['is done', { done: true }],
    ['has lost its folder', { folderRemoved: true }],
    ['works in another folder', { worktreePath: '/elsewhere' }],
    ['went into another ticket', { mergedInto: 'T9' }]
  ])('comes when the ticket %s, also in the middle of an answer', async (_name, change) => {
    await make()
    const run = await w.asked('Why?')
    w.desk.onTicket(w.set('T1', { title: 'New' }))
    expect(run.isKilled).toBe(false)
    w.desk.onTicket(w.set('T1', change))
    expect(run.isKilled).toBe(true)
    expect(await w.last()).toMatchObject({ state: 'stopped' })
  })

  describe.each([['a question is looked at', true], ['the chat is read for the first time', false]])('comes before its start while %s', (_when, isRead) => {
    it.each<[string, () => void]>([
      ['is done', () => w.desk.onTicket(w.set('T1', { done: true }))],
      ['has lost its folder', () => w.desk.onTicket(w.set('T1', { folderRemoved: true }))],
      ['is to be left', () => void w.desk.leave('T1')]
    ])('when the ticket %s', async (_name, change) => {
      let looksOn = Promise.resolve()
      let goOn = (): void => undefined
      await make({
        async ticket(id) {
          const found = structuredClone(w.tickets.get(id))
          await looksOn
          return found
        }
      })
      if (isRead) await w.desk.read('T1')
      looksOn = new Promise((r) => (goOn = r))
      const asking = w.ask('Why?')
      if (isRead) await settled()
      change()
      goOn()
      expect(await asking).toEqual({ ok: false, reason: expect.any(String) })
      await settled()
      expect(w.runs).toEqual([])
      expect((await w.desk.read('T1')).turns).toEqual([])
    })
  })

  it('keeps questions away for as long as the folder goes or is made, and no longer', async () => {
    await make({}, { ids: ['T1', 'T2'], isSlow: true })
    const run = await w.asked('Why?')
    const order: string[] = []
    let goOn = (): void => undefined
    const away = w.desk.away(['T1'], async () => {
      order.push(run.isGone ? 'gone' : 'still there')
      await new Promise<void>((r) => (goOn = r))
      return 'done'
    })
    await settled()
    expect([run.isKilled, order]).toEqual([true, []])
    expect(await w.ask('Two')).toEqual({ ok: false, reason: expect.stringContaining('folder') })
    run.go()
    await until(() => order.length === 1)
    expect(order).toEqual(['gone'])
    expect(await w.ask('Three')).toEqual({ ok: false, reason: expect.stringContaining('folder') })
    expect(await w.ask('Other', { id: 'T2' })).toEqual({ ok: true })
    goOn()
    expect(await away).toBe('done')
    expect(await w.ask('Four')).toEqual({ ok: true })
    // Also after work that failed.
    await until(() => w.runs.length === 3)
    const failing = w.desk.away(['T1'], () => Promise.reject(new Error('x')))
    for (const r of w.runs) r.go()
    await expect(failing).rejects.toThrow('x')
    expect(await w.ask('Five')).toEqual({ ok: true })
    void w.desk.stopAll()
    await settled()
    for (const r of w.runs) r.go()
  })

  it('does not come for a ticket that was done when it was asked about', async () => {
    await make()
    w.set('T1', { done: true })
    const run = await w.talk('Why?', 'So.')
    w.desk.onTicket(w.set('T1', { title: 'New' }))
    expect(run.isKilled).toBe(false)
  })

  it('is over when the folder may go', async () => {
    await make({}, { isSlow: true })
    expect(w.desk.isAnswering('T1')).toBe(false)
    const run = await w.asked('Why?')
    // Whoever would end it asks first.
    expect([w.desk.isAnswering('T1'), w.desk.isAnswering('T2')]).toEqual([true, false])
    let isLeft = false
    void w.desk.leave('T1').then(() => (isLeft = true))
    await settled()
    expect([run.isKilled, isLeft]).toEqual([true, false])
    run.go()
    await until(() => isLeft)
    expect(w.desk.isAnswering('T1')).toBe(false)
  })

  it('comes for the longest unused one when a fourth is wanted, and never for one that answers', async () => {
    await make({}, { ids: ['T1', 'T2', 'T3', 'T4', 'T5'], isSlow: true })
    const first = await w.asked('One', { id: 'T1' })
    w.clock.now += 1
    const second = await w.talk('Two', 'So.', { id: 'T2' })
    w.clock.now += 1
    const third = await w.talk('Three', 'So.', { id: 'T3' })
    expect(await w.ask('Four', { id: 'T4' })).toEqual({ ok: true })
    await until(() => second.isKilled)
    await settled()
    // Not before the other is gone.
    expect(w.runs).toHaveLength(3)
    second.go()
    await until(() => w.runs.length === 4)
    expect([first.isKilled, third.isKilled]).toEqual([false, false])
    expect(await w.ask('Five', { id: 'T5' })).toEqual({ ok: true })
    await until(() => third.isKilled)
    third.go()
    await until(() => w.runs.length === 5)
    // Three that answer.
    expect(await w.ask('Six', { id: 'T3' })).toMatchObject({ ok: false, reason: expect.stringContaining('other tickets') })
    expect(w.most()).toBe(3)
    for (const r of w.runs) r.go()
  })

  it('that is on its way makes room by itself: no other one has to go for it', async () => {
    await make({}, { ids: ['T1', 'T2', 'T3'], isSlow: true })
    for (const id of ['T1', 'T2', 'T3']) await w.talk('Why?', 'So.', { id })
    await w.desk.renew('T1')
    expect(await w.ask('And?')).toEqual({ ok: true })
    await settled()
    expect(w.runs.map((r) => r.isKilled)).toEqual([true, false, false])
    w.runs[0]!.go()
    await until(() => w.runs.length === 4)
    expect(w.runs.map((r) => r.isKilled)).toEqual([true, false, false, false])
    void w.desk.stopAll()
    for (const r of w.runs) r.go()
  })

  it('a quit in the middle ends all, keeps what came, and starts nothing any more', async () => {
    await make({}, { ids: ['T1', 'T2'] })
    const run = await w.asked('Why?')
    run.print(INIT)
    run.say('Half')
    const coming = w.ask('Two', { id: 'T2' })
    const ending = w.desk.stopAll()
    expect(run.isKilled).toBe(true)
    await ending
    await coming
    await settled()
    expect(w.runs).toHaveLength(1)
    expect((await kept()).turns).toMatchObject([{ state: 'stopped', answer: 'Half' }])
    expect((await w.ask('Three')).ok).toBe(false)
  })

  it('a quit waits for nothing when nothing is being answered', async () => {
    await make()
    const run = await w.talk('Why?', 'So.')
    await until(async () => (await kept()).turns[0]?.['state'] === 'done')
    await settled()
    expect(w.desk.stopAll()).toBeUndefined()
    expect(run.isKilled).toBe(true)
  })

  it('a quit right after an answer waits until that is saved', async () => {
    await make()
    await w.talk('Why?', 'So.')
    const ending = w.desk.stopAll()
    expect(ending).toBeDefined()
    await ending
    expect((await kept()).turns).toMatchObject([{ state: 'done', answer: 'So.' }])
  })
})

describe('the main session', () => {
  it('that goes on is said, by its own events alone', async () => {
    await make()
    await w.talk('Why?', 'So.')
    const isBehind = async (): Promise<boolean | undefined> => (await w.desk.read('T1')).isBehind
    w.desk.onEvent('T1', event({ kind: 'tool-start', agentId: 'helper' }))
    w.desk.onEvent('T1', event({ kind: 'session-end' }))
    w.desk.onEvent('T1', event({ kind: 'tool-end', at: 1 }))
    w.desk.onEvent('T2', event({ kind: 'tool-start' }))
    expect(await isBehind()).toBeUndefined()
    w.desk.onEvent('T1', event({ kind: 'tool-start' }))
    expect(await isBehind()).toBe(true)
    expect(w.chats.at(-1)).toMatchObject({ isBehind: true, knowsUntil: 1_000_000 })
  })

  it('in another conversation: the running answer ends well, and the next question branches off the new one', async () => {
    await make()
    const run = await w.asked('Why?')
    w.set('T1', { sessionId: OTHER })
    // A late hook of a helper moves nothing.
    w.desk.onEvent('T1', event({ kind: 'prompt', sessionId: OTHER, fromHelper: true }))
    w.desk.onEvent('T1', event({ kind: 'prompt', sessionId: OTHER, fromHelper: false }))
    expect(run.isKilled).toBe(false)
    run.print(INIT)
    run.say('So.')
    run.finish()
    expect(await w.last()).toMatchObject({ state: 'done', answer: 'So.' })
    expect(run.isKilled).toBe(true)
    const next = await w.asked('And?')
    expect(next.o.args[2]).toBe(OTHER)
  })

  it('in another conversation that nobody told of is found with the next question', async () => {
    await make()
    const run = await w.talk('Why?', 'So.')
    w.set('T1', { sessionId: OTHER })
    expect((await w.asked('And?')).o.args[2]).toBe(OTHER)
    expect(run.isKilled).toBe(true)
  })
})

describe('what has to be read first', () => {
  const HOUR = 60 * MINUTE
  async function record(at: number | undefined, model = 'claude-opus-5-6'): Promise<void> {
    const dir = join(w.root, 'projects', join(w.root, 'work', 'T1').replace(/[^a-zA-Z0-9]/g, '-'))
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, `${MAIN}.jsonl`), JSON.stringify({ type: 'assistant', ...(at !== undefined && { timestamp: new Date(at).toISOString() }), message: { model, usage: { input_tokens: 7 } } }))
  }
  it.each<[string, () => number | undefined, string | undefined, boolean]>([
    ['used just now', () => w.clock.now - HOUR + 1, undefined, false],
    ['not used for an hour', () => w.clock.now - HOUR, undefined, true],
    ['nobody can tell when', () => undefined, undefined, true],
    ['used in the future, by a clock that was set back', () => w.clock.now + HOUR, undefined, true],
    ['the ticket has the same model', () => w.clock.now, 'opus', false],
    ['the ticket has another model now', () => w.clock.now, 'sonnet', true]
  ])('%s', async (_name, at, model, isCold) => {
    await make()
    w.clock.now = 1_800_000_000_000
    if (model) w.set('T1', { model })
    await record(at())
    expect(await w.desk.read('T1')).toEqual({ ticketId: 'T1', turns: [], toRead: { tokens: 7, isCold } })
  })

  describe('counts what the side conversation read itself', () => {
    const COLD = 70 * MINUTE
    const isCold = async (): Promise<boolean | undefined> => (await w.desk.read('T1')).toRead?.isCold
    beforeEach(async () => {
      await make()
      await record(w.clock.now)
      w.clock.now += COLD
      expect(await isCold()).toBe(true)
    })

    it('after an answer, for an hour', async () => {
      await w.talk('Why?', 'So.')
      await w.desk.renew('T1')
      expect(await isCold()).toBe(false)
      w.clock.now += HOUR - 1
      expect(await isCold()).toBe(false)
      w.clock.now += 1
      expect(await isCold()).toBe(true)
    })

    it('also of an answer that was stopped, before a word of it came', async () => {
      const run = await w.asked('Why?')
      run.print(INIT, { type: 'stream_event', user_message_uuid: run.question, event: { type: 'message_start', message: { id: 'm' } } })
      await w.desk.stop('T1')
      expect(await isCold()).toBe(false)
    })

    it('not of one that never began', async () => {
      const run = await w.asked('Why?')
      run.print(INIT)
      await w.desk.stop('T1')
      expect(await isCold()).toBe(true)
    })

    it('not when the ticket has another model or another conversation since, or the main session went on after it', async () => {
      await w.talk('Why?', 'So.')
      await w.desk.renew('T1')
      w.set('T1', { model: 'sonnet' })
      expect(await isCold()).toBe(true)
      w.set('T1', { model: undefined })
      expect(await isCold()).toBe(false)
      await record(w.clock.now + 1)
      w.clock.now += HOUR + 1
      expect(await isCold()).toBe(true)
    })

    it('with the model that the ticket has now, whatever the main session had', async () => {
      w.set('T1', { model: 'sonnet' })
      await w.talk('Why?', 'So.')
      await w.desk.renew('T1')
      expect(await isCold()).toBe(false)
    })
  })

  it('is nothing while a process is there, and is there again when that is gone', async () => {
    await make()
    await record(w.clock.now)
    const run = await w.talk('Why?', 'So.')
    expect(await w.desk.read('T1')).not.toHaveProperty('toRead')
    run.go()
    await until(() => w.chats.at(-1)!.toRead !== undefined)
  })
})

describe('what is kept', () => {
  it('a file that cannot be used is not written over: nothing is asked, and the reason names it', async () => {
    await make()
    await mkdir(join(w.root, 'tickets', 'T1'), { recursive: true })
    await writeFile(file(), '{"turns":[')
    expect(await w.desk.read('T1')).toEqual({ ticketId: 'T1', turns: [], cannot: 'unreadable' })
    for (const result of [await w.ask('Why?'), await w.desk.clear('T1')]) expect(result).toEqual({ ok: false, reason: expect.stringContaining('tickets/T1/side-chat.json') })
    expect(await readFile(file(), 'utf8')).toBe('{"turns":[')
    expect(w.runs).toEqual([])
    // Put right by the user.
    await rm(file())
    expect(await w.desk.read('T1')).toEqual({ ticketId: 'T1', turns: [] })
    expect(await w.ask('Why?')).toEqual({ ok: true })
  })

  it('a save that fails is said once, and loses no word on screen', async () => {
    await make()
    await w.talk('Why?', 'So.')
    await until(async () => (await kept()).turns[0]?.['state'] === 'done')
    await chmod(join(w.root, 'tickets', 'T1'), 0o500)
    await w.talk('And?', 'Slow.')
    await until(() => w.errors.length >= 2)
    expect(w.notices).toHaveLength(1)
    expect((await w.desk.read('T1')).turns.map((t) => t.answer)).toEqual(['So.', 'Slow.'])
    // Nor does a clear that fails.
    expect((await w.desk.clear('T1')).ok).toBe(false)
    expect((await w.desk.read('T1')).turns).toHaveLength(2)
    await chmod(join(w.root, 'tickets', 'T1'), 0o700)
    await w.talk('Third?', 'Yes.')
    await until(async () => (await kept()).turns.length === 3)
  })

  it('what an answer used goes into the log, and to no window', async () => {
    await make()
    const run = await w.asked('Why?')
    run.print(INIT)
    run.say('So.')
    const used: AppRun[] = []
    onAppRun((r) => used.push(r))
    run.finish({ total_cost_usd: 9, modelUsage: { m: { costUSD: 0.25, inputTokens: 7 } } })
    onAppRun(undefined)
    expect(w.logged).toEqual(['Side conversation: 0.2500 USD at list price, 7 tokens'])
    // It is counted as the app's own, for the card with the limits.
    expect(used).toMatchObject([{ kind: 'side', input: 7, usd: 0.25, end: 'done' }])
    expect(JSON.stringify([w.chats, w.notices])).not.toContain('0.25')
  })
})

describe('handing over to the main session', () => {
  async function withPanel(over: Parameters<typeof sideWorld>[0] = {}): Promise<string> {
    await make(over)
    await w.talk('Why?', `So.\n${PANEL}`)
    return (await w.last()).id
  }

  it('types the words that were shown, and says when', async () => {
    const id = await withPanel()
    w.clock.now += 7
    expect(await w.desk.handOver('T1', id)).toEqual({ ok: true })
    expect(w.pasted).toEqual(['Set it to three.'])
    expect(await w.last()).toMatchObject({ handedAt: 1_000_007 })
    await until(async () => (await kept()).turns[0]?.['handedAt'] === 1_000_007)
  })

  it.each(['question', 'paste', 'text'] as const)('types nothing onto what is there: %s', async (way) => {
    const id = await withPanel({ inTheWay: () => way })
    expect(await w.desk.handOver('T1', id)).toEqual({ ok: false, reason: expect.any(String) })
    expect(w.pasted).toEqual([])
    expect(await w.last()).not.toHaveProperty('handedAt')
  })

  it.each([['not-running', /not running/], ['trust-question', /trust/], ['not-ready', /ready/], ['text-in-prompt', /text in Claude Code's prompt/]] as const)('says why it cannot: %s', async (outcome, why) => {
    const id = await withPanel({ paste: () => outcome })
    expect(await w.desk.handOver('T1', id)).toEqual({ ok: false, reason: expect.stringMatching(why) })
    expect(await w.last()).not.toHaveProperty('handedAt')
  })

  it('has nothing for an answer without such words, or one that is gone', async () => {
    await make()
    await w.talk('Why?', 'So.')
    for (const id of [(await w.last()).id, randomUUID()]) expect((await w.desk.handOver('T1', id)).ok).toBe(false)
    expect(w.pasted).toEqual([])
  })
})

describe('random days', () => {
  it('never has more than three processes, two answers in one ticket, or anything left at the end', async () => {
    const ids = ['T1', 'T2', 'T3', 'T4', 'T5']
    for (let seed = 1; seed <= Number(process.env['SEEDS'] ?? 25); seed++) {
      let x = seed * 7919
      const pick = (n: number): number => (x = (x * 48271) % 2147483647) % n
      if (w!) {
        await w.desk.stopAll()
        await settled()
        for (const r of w.runs) r.go()
        await rm(w.root, { recursive: true, force: true, maxRetries: 5 })
      }
      await make({}, { ids, isSlow: seed % 2 === 0 })
      const waiting: Array<Promise<unknown>> = []
      for (let step = 0; step < 60; step++) {
        const id = ids[pick(ids.length)]!
        const run = w.runs[pick(Math.max(1, w.runs.length))]
        const todo = [
          () => waiting.push(w.ask(`q${step}`, { id })),
          () => waiting.push(w.ask(`q${step}`, { id })),
          () => run?.print(INIT),
          () => (run?.print(INIT), run?.say('word '), run?.finish()),
          () => run?.say('word '),
          () => run?.go({ code: pick(2) }),
          () => waiting.push(w.desk.stop(id)),
          () => waiting.push(w.desk.renew(id)),
          () => waiting.push(w.desk.clear(id)),
          () => void w.desk.leave(id),
          () => waiting.push(w.desk.away([id], settled)),
          () => w.desk.onTicket(w.set(id, { done: pick(2) === 0 })),
          () => wait(pick(12) * MINUTE),
          settled,
          () => new Promise((r) => setImmediate(r))
        ]
        await todo[pick(todo.length)]!()
        for (const r of w.runs) if (r.isKilled && !r.isGone && pick(2) === 0) r.go()
        expect(w.most(), `seed ${seed}`).toBeLessThanOrEqual(3)
        for (const t of ids) expect(w.chats.findLast((c) => c.ticketId === t)?.turns.filter((q) => q.state === 'waiting' || q.state === 'answering').length ?? 0, `seed ${seed}`).toBeLessThanOrEqual(1)
      }
      void w.desk.stopAll()
      for (let i = 0; i < 5; i++) {
        await settled()
        expect(w.runs.filter((r) => !r.isKilled && !r.isGone), `seed ${seed}`).toEqual([])
        for (const r of w.runs) r.go()
      }
      await Promise.all(waiting)
      for (const id of ids) for (const t of (await w.desk.read(id)).turns) expect(['done', 'stopped', 'failed'], `seed ${seed}`).toContain(t.state)
    }
  })
})
