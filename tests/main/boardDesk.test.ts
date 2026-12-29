// Who may draw a board, which run draws it and when it ends, and what is kept: with stand-ins for the runs.
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import { boardWorld, INIT, settled, until, type FakeRun } from './boardWorld'

type World = Awaited<ReturnType<typeof boardWorld>>
const roots: string[] = []
async function world(...args: Parameters<typeof boardWorld>): Promise<World> {
  const w = await boardWorld(...args)
  roots.push(w.root)
  return w
}
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true, maxRetries: 5 })
})

const headline = (w: World, id = 'T1'): string | undefined => {
  const drawn = w.last(id)?.kept?.drawn
  return drawn?.kind === 'board' ? drawn.board.headline : undefined
}
const turnEnds = (kind = 'turn-stop'): TdEvent => ({ kind, at: 5, sessionId: 's' }) as TdEvent
const file = (w: World, name = 'board.json', id = 'T1'): string => join(w.root, 'tickets', id, name)

describe('a drawing', () => {
  it('begins with a press, says what it reads, and ends with the board on disk', async () => {
    const w = await world()
    const state = await w.desk.draw('T1')
    expect(state).toEqual({ kept: null, run: { startedAt: 1000 } })
    const [run] = w.runs as [FakeRun]
    expect(run.o).toMatchObject({ binary: '/bin/claude', cwd: join(w.root, 'work', 'T1'), timeoutMs: 8 * 60_000, isGuarded: true, input: expect.stringMatching(/^Draw the board[\s\S]*\+x\n$/) })
    expect(run.o.args).toContain('--strict-mcp-config')
    expect(run.o.env).not.toHaveProperty('TD_TOKEN')
    expect(await readFile(join(w.root, 'board-prompt.md'), 'utf8')).toMatch(/^# Draw the board/)
    run.print(INIT, { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'c', name: 'Read', input: { file_path: '/w/src/export.ts' } }] } })
    expect(w.last()).toEqual({ kept: null, run: { startedAt: 1000, doing: 'Reads export.ts' } })
    w.clock.now = 2000
    run.answer('It tries again')
    await until(() => headline(w) !== undefined)
    expect(w.last()).toEqual({ kept: { drawnAt: 2000, drawn: { kind: 'board', board: expect.objectContaining({ headline: 'It tries again' }) } }, isOld: false })
    await until(async () => (await readFile(file(w), 'utf8').catch(() => '')) !== '')
    expect(JSON.parse(await readFile(file(w), 'utf8'))).toMatchObject({ drawnAt: 2000, tree: 'one' })
    expect(w.logged).toEqual(['Board: asked for sonnet and medium effort, 1 s, success, 1 Read'])
    const again = await world({}, { root: w.root })
    expect((await again.desk.read('T1')).kept?.drawnAt).toBe(2000)
  })

  it('with the code index: it is lent for the ticket\'s folder, named in the prompt and allowed, and given back when the run is gone', async () => {
    const end = vi.fn(async () => undefined)
    const w = await world({ lendCode: async () => ({ configFile: '/data/code-tool/x.json', end }) })
    w.set('T1', { repoPath: '/work/repo' })
    await w.desk.draw('T1')
    const [run] = w.runs as [FakeRun]
    expect(run.o.args[run.o.args.indexOf('--mcp-config') + 1]).toBe('/data/code-tool/x.json')
    const prompt = run.o.args[run.o.args.indexOf('--append-system-prompt-file') + 1]!
    expect(await readFile(prompt, 'utf8')).toContain('Ask the tool mcp__plugin_tallyho_tallyho__code')
    run.print({ ...INIT, tools: ['Read', 'mcp__plugin_tallyho_tallyho__code'], mcp_servers: [{ name: 'plugin_tallyho_tallyho', status: 'connected' }] }, { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'c', name: 'mcp__plugin_tallyho_tallyho__code', input: { ask: 'users', name: 'load' } }] } })
    expect(w.last()).toEqual({ kept: null, run: { startedAt: 1000, doing: 'Looks up load' } })
    expect(end).not.toHaveBeenCalled()
    run.answer('It tries again')
    await until(() => end.mock.calls.length === 1)
    await until(async () => (await readFile(file(w), 'utf8').catch(() => '')) !== '')
  })

  it('has a model and an effort of its own, whatever the ticket has, and also when that has none', async () => {
    const w = await world()
    const its = async (): Promise<string[]> => {
      const run = await w.drawn()
      run.go()
      await until(() => w.last()?.run === undefined)
      return [...run.o.args.slice(-6, -2), run.o.env['CLAUDE_CODE_EFFORT_LEVEL']!]
    }
    expect(await its()).toEqual(['--model', 'sonnet', '--effort', 'medium', 'medium'])
    w.set('T1', { model: 'haiku', effort: 'max' })
    expect(await its()).toEqual(['--model', 'sonnet', '--effort', 'medium', 'medium'])
    const other = await world({ model: { model: 'opus', effort: 'low' } })
    expect((await other.drawn()).o.args.slice(-6, -2)).toEqual(['--model', 'opus', '--effort', 'low'])
  })

  it('that is pressed twice, or in two windows, is one', async () => {
    const w = await world()
    const states = await Promise.all([w.desk.draw('T1'), w.desk.draw('T1'), w.desk.draw('T1')])
    for (const s of states) expect(s.run).toBeDefined()
    expect(await w.desk.draw('T1')).toMatchObject({ run: { startedAt: 1000 } })
    expect(w.runs).toHaveLength(1)
  })

  it('is one of two at most; a third says what to do, and can come once one of them is over', async () => {
    const w = await world({}, { ids: ['T1', 'T2', 'T3'] })
    const [first] = await Promise.all([w.drawn('T1'), w.desk.draw('T2')])
    expect(await w.desk.draw('T3')).toEqual({ kept: null, failure: expect.stringContaining('wait for one of them') })
    first.answer('One')
    await until(() => headline(w) !== undefined)
    expect((await w.desk.draw('T3')).run).toBeDefined()
    expect(w.last('T3')!.failure).toBeUndefined()
    expect(w.most()).toBe(2)
  })

  it('that waits for one which was ended does not begin before that is gone', async () => {
    const w = await world({}, { ids: ['T1', 'T2'], isSlow: true })
    const [one] = [await w.drawn('T1'), await w.drawn('T2')]
    await w.desk.stop('T1')
    const next = w.desk.draw('T1')
    await settled()
    expect(w.runs).toHaveLength(2)
    one.go({ code: null, killed: 'cancelled' })
    expect((await next).run).toBeDefined()
    expect([w.runs.length, w.most()]).toEqual([3, 2])
  })
})

describe('nothing is spent without a press', () => {
  it('reading, turns that end, a ticket that changes and an old board start nothing', async () => {
    const w = await world()
    await w.desk.read('T1')
    w.code.tree = 'two'
    for (const kind of ['turn-stop', 'prompt', 'session-end']) w.desk.onEvent('T1', turnEnds(kind))
    w.desk.onTicket(w.set('T1', { title: 'y' }))
    await settled()
    expect(w.runs).toEqual([])
  })

  it('a failed run is not tried again', async () => {
    const w = await world()
    ;(await w.drawn()).go({ code: 1, stderr: 'x' })
    await until(() => w.last()?.failure !== undefined)
    await w.desk.read('T1')
    await settled()
    expect(w.runs).toHaveLength(1)
  })
})

describe('why there is none', () => {
  it.each<[string, (w: World) => void, RegExp]>([
    ['nothing changed', (w) => (w.code.files = []), /Nothing has changed/],
    ['no folder yet', (w) => w.tickets.set('T1', { ...w.tickets.get('T1')!, worktreePath: undefined }), /no folder yet/],
    ['a folder that is gone', (w) => w.set('T1', { worktreePath: '/not/there' }), /resume/],
    ['a folder that was removed', (w) => w.set('T1', { folderRemoved: true }), /resume/],
    ['no repository', (w) => w.tickets.set('T1', { ...w.tickets.get('T1')!, repoPath: undefined }), /without a repository/],
    ['a ticket that went into another', (w) => w.set('T1', { mergedInto: 'T9' }), /no folder/],
    ['a ticket that nobody knows', (w) => w.tickets.delete('T1'), /no folder/]
  ])('%s is said when a window reads, and a press starts nothing', async (_name, change, words) => {
    const w = await world()
    change(w)
    expect(await w.desk.read('T1')).toEqual({ kept: null, cannot: expect.stringMatching(words) })
    expect(await w.desk.draw('T1')).toEqual({ kept: null, cannot: expect.stringMatching(words) })
    expect(w.runs).toEqual([])
  })

  it.each<[string, { binary: string | null; caps: ReturnType<typeof detectCapabilities> | null }, RegExp]>([
    ['too old', { binary: 'x', caps: detectCapabilities('2.1.357') }, /too old.*update/],
    ['not there', { binary: null, caps: null }, /not found/],
    ['no version', { binary: 'x', caps: null }, /version/]
  ])('a Claude Code that is %s', async (_name, claude, words) => {
    const w = await world({ claude: async () => claude })
    expect((await w.desk.draw('T1')).cannot).toMatch(words)
    expect(w.runs).toEqual([])
  })

  it('a git that fails is no board, and no change either', async () => {
    const w = await world({ change: { list: async () => Promise.reject(new Error('git')), tell: async () => ({ diff: '', missing: [] }) } })
    expect((await w.desk.draw('T1')).cannot).toMatch(/Git/)
    expect(w.errors).toHaveLength(1)
  })

  it('goes once there is something to draw', async () => {
    const w = await world()
    w.code.files = []
    await w.desk.read('T1')
    w.code.files = ['a.ts']
    w.desk.onEvent('T1', turnEnds())
    await until(() => w.last() !== undefined && w.last()!.cannot === undefined)
  })

  it('a summary that cannot be read costs only itself', async () => {
    const w = await world({ summary: async () => Promise.reject(new Error('x')) })
    expect((await w.drawn()).o.input).not.toContain('was written about')
  })
})

describe('a run without a board', () => {
  const ends: Array<[string, (r: FakeRun) => void, RegExp]> = [
    ['that had another tool', (r) => r.print({ ...INIT, tools: ['Bash'] }), /Bash/],
    ['without a valid answer', (r) => (r.print(INIT, { type: 'result', subtype: 'success' }), r.go()), /right form/],
    ['with an answer that says nothing', (r) => (r.print(INIT, { type: 'result', subtype: 'success', structured_output: { services: [{}] } }), r.go()), /right form/],
    ['that took too long', (r) => r.go({ code: null, killed: 'timeout' }), /8 minutes/]
  ]
  it.each(ends)('%s says why, and the old one stays', async (_name, end, words) => {
    const w = await world()
    ;(await w.drawn()).answer('One')
    await until(() => headline(w) === 'One')
    const run = await w.drawn()
    expect(w.last()).toMatchObject({ kept: {}, run: {} })
    end(run)
    await until(() => w.last()?.failure !== undefined)
    expect(w.last()).toMatchObject({ failure: expect.stringMatching(words) })
    expect(headline(w)).toBe('One')
    // It goes with the next try.
    await w.drawn()
    expect(w.last()!.failure).toBeUndefined()
  })

  it('that had another tool is ended, and its answer is not believed', async () => {
    const w = await world({}, { isSlow: true })
    const run = await w.drawn()
    run.print({ ...INIT, mcp_servers: [{ name: 'notes', status: 'connected' }] })
    expect(run.isKilled).toBe(true)
    run.answer('One')
    await settled()
    expect(headline(w)).toBeUndefined()
  })

  it('that cannot be started at all says so', async () => {
    const w = await world({
      start: () => {
        throw new Error('spawn')
      }
    })
    expect(await w.desk.draw('T1')).toEqual({ kept: null, failure: expect.stringContaining('could not be started') })
  })
})

describe('the end of a run', () => {
  const leaves: Array<[string, (w: World) => unknown]> = [
    ['Stop', (w) => w.desk.stop('T1')],
    ['Mark done', (w) => w.desk.leave('T1')],
    ['done in Jira', (w) => w.desk.onTicket(w.set('T1', { done: true }))],
    ['a merge into another ticket', (w) => w.desk.onTicket(w.set('T1', { mergedInto: 'T2' }))],
    ['a folder that was removed', (w) => w.desk.onTicket(w.set('T1', { folderRemoved: true }))],
    ['another folder', (w) => w.desk.onTicket(w.set('T1', { worktreePath: '/other' }))],
    ['work on the folder', (w) => w.desk.away(['T1'], async () => undefined)],
    ['a quit', (w) => w.desk.stopAll()]
  ]
  it.each(leaves)('comes with %s, and nothing of it is kept', async (_name, leave) => {
    const w = await world({}, { isSlow: true })
    const run = await w.drawn()
    void leave(w)
    expect(run.isKilled).toBe(true)
    // It had its answer ready.
    run.answer('One')
    await settled()
    expect(headline(w)).toBeUndefined()
    await expect(readFile(file(w), 'utf8')).rejects.toThrow()
  })

  it.each(leaves)('comes with %s also before its process is there', async (_name, leave) => {
    let isTold: (v: { diff: string; missing: [] }) => void = () => undefined
    const w = await world({ change: { list: async () => ({ since: 'HEAD', files: [{ path: 'a.ts', state: 'changed' }] }), tell: () => new Promise((r) => (isTold = r)) } })
    const drawing = w.desk.draw('T1')
    await until(() => w.last()?.run !== undefined)
    await settled()
    void leave(w)
    isTold({ diff: '+x', missing: [] })
    expect((await drawing).run).toBeUndefined()
    await settled()
    expect(w.runs).toEqual([])
  })

  it.each(leaves.slice(0, 1))('comes with %s while the file is still opened', async (_name, leave) => {
    const w = await world()
    const drawing = w.desk.draw('T1')
    void leave(w)
    expect((await drawing).run).toBeUndefined()
    expect(w.runs).toEqual([])
  })

  it.each<[string, (w: World) => unknown, RegExp]>([
    ['another folder', (w) => w.desk.onTicket(w.set('T1', { worktreePath: join(w.root, 'work') })), /changed.*draw the board again/],
    ['another title', (w) => w.desk.onTicket(w.set('T1', { title: 'y' })), /changed.*draw the board again/],
    ['news of a ticket that is done', (w) => (w.set('T1', { done: true }), w.desk.onTicket(w.set('T1', { title: 'y' }))), /changed.*draw the board again/]
  ])('comes with %s while a press is looked at, before it costs, and says so', async (_name, tell, words) => {
    let letGo: () => void = () => undefined
    const gate = new Promise<void>((r) => (letGo = r))
    const w = await world({ change: { list: async () => (await gate, { since: 'HEAD', files: [{ path: 'a.ts', state: 'changed' as const }] }), tell: async () => ({ diff: '+x', missing: [] }) } })
    const pressed = w.desk.draw('T1')
    await until(() => w.last()?.run !== undefined)
    tell(w)
    letGo()
    expect(await pressed).toMatchObject({ failure: expect.stringMatching(words) })
    await settled()
    expect(w.runs).toEqual([])
    // The next press is a new one.
    expect((await w.desk.draw('T1')).run).toBeDefined()
  })

  it('comes with news of the ticket also while the file is still opened, and says so', async () => {
    const w = await world()
    const pressed = w.desk.draw('T1')
    w.desk.onTicket(w.set('T1', { worktreePath: join(w.root, 'work') }))
    expect(await pressed).toEqual({ kept: null, failure: expect.stringContaining('changed') })
    expect([w.runs, w.last()?.failure]).toEqual([[], expect.stringContaining('changed')])
  })

  it('is not the end of another one: a change of the title goes by, and a done ticket can have a board', async () => {
    const w = await world()
    w.set('T1', { done: true })
    const run = await w.drawn()
    w.desk.onTicket(w.set('T1', { title: 'y' }))
    expect(run.isKilled).toBe(false)
  })

  it('says why when the folder is another one, and nothing when the user has stopped it', async () => {
    const w = await world()
    await w.drawn()
    await w.desk.stop('T1')
    expect(w.last()).toEqual({ kept: null })
    await w.drawn()
    w.desk.onTicket(w.set('T1', { worktreePath: join(w.root, 'work') }))
    expect(w.last()!.failure).toContain('another folder')
  })

  it('an answer from a folder that is not the ticket\'s any more is not kept, also when nobody has told', async () => {
    const w = await world()
    const run = await w.drawn()
    w.set('T1', { worktreePath: join(w.root, 'work') })
    run.answer('One')
    await until(() => w.last()?.failure !== undefined)
    expect(headline(w)).toBeUndefined()
  })

  it('of an old one that comes after a new one changes nothing', async () => {
    const w = await world({}, { isSlow: true })
    const old = await w.drawn()
    await w.desk.stop('T1')
    const drawing = w.drawn()
    await settled()
    old.answer('Old')
    const next = await drawing
    await settled()
    expect([headline(w), w.last()!.run]).toEqual([undefined, { startedAt: 1000 }])
    next.answer('New')
    await until(() => headline(w) === 'New')
    await settled()
    expect(headline(w)).toBe('New')
  })

  it('frees the folder: the work on it begins when nothing reads there any more, and nothing is drawn meanwhile', async () => {
    const w = await world({}, { isSlow: true })
    const run = await w.drawn()
    let hasBegun = false
    let isDone = (): void => undefined
    const work = w.desk.away(['T1'], () => new Promise<void>((r) => ((hasBegun = true), (isDone = r))))
    await settled()
    expect(hasBegun).toBe(false)
    run.go({ code: null, killed: 'cancelled' })
    await until(() => hasBegun)
    expect(await w.desk.draw('T1')).toMatchObject({ failure: expect.stringContaining('removed or made again') })
    isDone()
    await work
    expect((await w.desk.draw('T1')).run).toBeDefined()
  })

  it('frees the folder only when nobody looks at an answer in it any more, or at what is to be drawn', async () => {
    let isListed = (): void => undefined
    const w = await world({ change: { list: () => new Promise((r) => (isListed = () => r({ since: 'HEAD', files: [] }))), tell: async () => ({ diff: '', missing: [] }) } })
    void w.desk.draw('T1')
    await settled()
    let hasBegun = false
    const work = w.desk.away(['T1'], async () => void (hasBegun = true))
    await settled()
    expect(hasBegun).toBe(false)
    isListed()
    await work
    expect(hasBegun).toBe(true)
  })

  it('keeps no board of a run that was stopped while its answer was looked at', async () => {
    let stop = (): void => undefined
    const w = await world({ log: () => queueMicrotask(() => stop()) })
    stop = () => void w.desk.stop('T1')
    const run = await w.drawn()
    run.answer('Too late')
    await until(() => w.last()?.run === undefined)
    await new Promise((r) => setTimeout(r, 50))
    expect((await w.desk.read('T1')).kept).toBeNull()
  })

  it('a quit waits for a board that is being saved, and starts nothing any more', async () => {
    const w = await world()
    expect(w.desk.stopAll()).toBeUndefined()
    const v = await world()
    ;(await v.drawn()).answer('One')
    await until(() => headline(v) === 'One')
    await v.desk.stopAll()
    expect(JSON.parse(await readFile(file(v), 'utf8'))).toMatchObject({ drawnAt: 1000 })
    await v.desk.draw('T1')
    expect(v.runs).toHaveLength(1)
  })
})

describe('an old board', () => {
  it('is one of other code: asked when a window reads and when a turn ends, and told when that changes', async () => {
    const w = await world()
    ;(await w.drawn()).answer('One')
    await until(() => w.last()?.isOld === false)
    await settled()
    const [looks, told] = [w.code.looks, w.states.length]
    w.desk.onEvent('T1', turnEnds('tool-start'))
    w.desk.onEvent('T2', turnEnds())
    await settled()
    expect(w.code.looks).toBe(looks)
    w.desk.onEvent('T1', turnEnds())
    await settled()
    // The same code: nobody has to hear of it.
    expect([w.code.looks, w.states.length]).toEqual([looks + 1, told])
    w.code.tree = 'two'
    w.desk.onEvent('T1', turnEnds())
    await until(() => w.last()?.isOld === true)
    w.code.tree = 'one'
    expect((await w.desk.read('T1')).isOld).toBe(false)
    w.code.tree = undefined
    expect(await w.desk.read('T1')).not.toHaveProperty('isOld')
  })

  it('of a change that was taken back says that, and not that nothing has changed yet', async () => {
    const w = await world()
    ;(await w.drawn()).answer('One')
    await until(() => w.last()?.isOld === false)
    await settled()
    w.code.tree = 'two'
    w.code.files = []
    expect(await w.desk.read('T1')).toMatchObject({ isOld: true, isTakenBack: true, cannot: expect.stringMatching(/^The change that Claude looked at is not there any more/) })
    w.code.files = ['b.ts']
    const state = await w.desk.read('T1')
    expect([state.isOld, state.isTakenBack, state.cannot]).toEqual([true, undefined, undefined])
  })

  it('is also one whose code changed while Claude read it', async () => {
    const w = await world()
    const run = await w.drawn()
    w.code.tree = 'two'
    run.answer('One')
    await until(() => w.last()?.isOld === true)
    await w.desk.stopAll()
    expect(JSON.parse(await readFile(file(w), 'utf8'))).toMatchObject({ tree: 'one' })
  })

  it('is shown at once when git takes long, and told of later', async () => {
    let isSeen: (tree: string) => void = () => undefined
    const w = await world({ limits: { lookMs: 20 } })
    ;(await w.drawn()).answer('One')
    await until(() => headline(w) === 'One')
    await w.desk.stopAll()
    const v = await world({ limits: { lookMs: 20 }, look: () => new Promise((r) => (isSeen = (tree) => r({ at: 1, tree }))) }, { root: w.root })
    expect(await v.desk.read('T1')).toEqual({ kept: expect.objectContaining({ drawnAt: 1000 }) })
    isSeen('two')
    await until(() => v.last()?.isOld === true)
  })
})

describe('what is on disk', () => {
  it('and cannot be read stays, is said, and the next one goes beside it', async () => {
    const w = await world()
    await mkdir(join(w.root, 'tickets', 'T1'), { recursive: true })
    await writeFile(file(w), 'broken')
    expect(await w.desk.read('T1')).toEqual({ kept: null, isUnreadable: true })
    ;(await w.drawn()).answer('One')
    await until(() => headline(w) === 'One')
    expect(w.last()).not.toHaveProperty('isUnreadable')
    await until(async () => (await readFile(file(w, 'board-2.json'), 'utf8').catch(() => '')) !== '')
    expect(await readFile(file(w), 'utf8')).toBe('broken')
  })

  it('in a folder that nobody may open: no run, as nothing could be kept', async () => {
    const w = await world()
    const dir = join(w.root, 'tickets', 'T1')
    await mkdir(dir, { recursive: true })
    await writeFile(file(w), '{}')
    await chmod(dir, 0o000)
    try {
      for (const state of [await w.desk.read('T1'), await w.desk.draw('T1')]) expect(state).toEqual({ kept: null, isUnreadable: true, cannot: expect.any(String) })
      expect(w.runs).toEqual([])
    } finally {
      await chmod(dir, 0o700)
    }
  })

  it('a board that cannot be saved stays until the app is closed, and is told once', async () => {
    const w = await world()
    const dir = join(w.root, 'tickets', 'T1')
    await mkdir(dir, { recursive: true })
    await chmod(dir, 0o500)
    try {
      ;(await w.drawn()).answer('One')
      await until(() => w.notices.length > 0)
      expect(w.notices).toEqual(['T1: The board could not be saved. It stays here until the app is closed.'])
      expect(headline(w)).toBe('One')
      expect((await w.desk.read('T1')).kept).not.toBeNull()
    } finally {
      await chmod(dir, 0o700)
    }
  })
})

it('random days: never more than two at once or two of one ticket, only a press starts one, and none is left', async () => {
  const seeds = Number(process.env['SEEDS'] ?? 8)
  for (let seed = 1; seed <= seeds; seed++) {
    let x = seed
    const random = (n: number): number => ((x = (x * 48271) % 2147483647), x % n)
    const ids = ['T1', 'T2', 'T3']
    const w = await world({}, { ids, isSlow: true })
    let presses = 0
    const works: Array<Promise<unknown>> = []
    for (let i = 0; i < 60; i++) {
      const id = ids[random(3)]!
      const run = w.alive()[random(3)]
      const acts: Array<() => unknown> = [
        () => (presses++, works.push(w.desk.draw(id))),
        () => (presses++, works.push(w.desk.draw(id))),
        () => run?.answer(`Board ${i}`),
        () => run?.isKilled && run.go({ code: null, killed: 'cancelled' }),
        () => run?.go({ code: 1 }),
        () => w.desk.stop(id),
        () => void works.push(w.desk.read(id)),
        () => w.desk.onEvent(id, turnEnds()),
        () => w.desk.onTicket(w.set(id, { done: random(4) === 0 })),
        () => void works.push(w.desk.away([id], async () => settled()))
      ]
      acts[random(acts.length)]!()
      if (random(3) === 0) await settled()
      const alive = w.alive()
      expect(alive.length, `seed ${seed}`).toBeLessThanOrEqual(2)
      expect(new Set(alive.map((r) => r.o.cwd)).size, `seed ${seed}`).toBe(alive.length)
    }
    expect(w.runs.length).toBeLessThanOrEqual(presses)
    const gone = w.desk.stopAll()
    for (const r of w.alive()) expect(r.isKilled, `seed ${seed}`).toBe(true)
    // Those that are ended go in the end, and then everybody who waited has an answer.
    let isOver = false
    void Promise.all([...works, gone]).then(() => (isOver = true))
    await until(() => (w.alive().forEach((r) => r.go({ code: null, killed: 'cancelled' })), isOver), `seed ${seed}`)
    expect(w.errors).toEqual([])
  }
}, 600_000)

describe('the path of a board', () => {
  const steps = [
    { name: 'begin', file: 'src/export.ts', line: 1, before: 'ran', now: 'ran' },
    { name: 'again', file: 'src/export.ts', line: 5, before: 'not there', now: 'ran' },
    { name: 'send', file: 'kit/send.js', line: 2, library: 'kit', before: 'stopped', now: 'ran', mark: [2, 2] },
    { name: 'made_up', file: 'src/export.ts', line: 1, before: 'ran', now: 'ran' }
  ]
  const story = { start: { text: 'A night of orders' }, now: { text: 'Sends it again', file: 'src/export.ts', line: 5 }, path: { steps } }
  async function drawnOne(graph?: (folder: string) => Promise<null>): Promise<World> {
    const w = await world({ ...(graph && { graph }), change: { list: async () => ({ since: 'HEAD', files: [{ path: 'src/export.ts', state: 'changed' }] }), tell: async () => ({ diff: '+x', missing: [] }), lines: () => ({ of: async () => [{ oldStart: 4, oldLines: 0, newStart: 5, newLines: 3, head: '', lines: ['+function again() {', '+  send()', '+}'] }], gone: async () => new Set<string>() }) } })
    const put = async (path: string, text: string): Promise<void> => {
      await mkdir(dirname(join(w.root, path)), { recursive: true })
      await writeFile(join(w.root, path), text)
    }
    await put('work/T1/src/export.ts', 'function begin() {\n  again()\n}\n\nfunction again() {\n  send()\n}\n')
    // The packages are in the main folder of the repo, as a worktree has none of its own.
    await put('node_modules/kit/send.js', '// kit\nfunction send() {}\n')
    await put('node_modules/kit/package.json', '{"version":"2.1.0"}')
    const run = await w.drawn()
    expect(run.o.input).toContain(`- \`${join(w.root, 'node_modules')}\``)
    run.print(INIT, { type: 'result', subtype: 'success', is_error: false, structured_output: { headline: 'One', services: [{ name: 'Export', story }] } })
    run.go()
    await until(() => headline(w) === 'One')
    return w
  }

  it('has the steps that are in the files, with the version of the library that is installed, and none that is not there', async () => {
    const w = await drawnOne()
    const drawn = w.last()!.kept!.drawn
    const path = drawn.kind === 'board' ? drawn.board.services[0]!.story!.path : undefined
    expect(path!.steps.map((s) => [s.name, s.isChanged ?? false, s.library])).toEqual([['begin', false, undefined], ['again', true, undefined], ['send', false, { name: 'kit', version: '2.1.0' }]])
  })

  it('asks the graph about the folder of a ticket with a repo alone, and does not wait long for it', async () => {
    let answers = true
    const graph = vi.fn((): Promise<null> => (answers ? Promise.resolve(null) : new Promise(() => undefined)))
    const w = await drawnOne(graph)
    const at = { drawnAt: w.last()!.kept!.drawnAt, service: 0, step: 0 }
    expect(await w.desk.step('T1', at)).toMatchObject({ is: 'lines' })
    expect(graph.mock.calls).toEqual([[join(w.root, 'work', 'T1')]])
    // The first reading of a large repo: the step comes without who uses it.
    answers = false
    expect(await w.desk.step('T1', at)).toMatchObject({ is: 'lines' })
    // Without a repo the folder can be any, such as the home folder, and nobody reads all that lies there.
    graph.mockClear()
    w.set('T1', { repoPath: undefined })
    expect(await w.desk.step('T1', at)).toMatchObject({ is: 'lines' })
    expect(graph).not.toHaveBeenCalled()
  }, 20_000)

  it('gives the code of a step for the window that asks, of this board alone, and keeps none of it', async () => {
    const w = await drawnOne()
    const at = { drawnAt: w.last()!.kept!.drawnAt, service: 0 }
    expect(await w.desk.step('T1', { ...at, step: 2 })).toEqual({ is: 'lines', rows: [{ at: 2, text: 'function send() {}', isKey: true }], to: 2 })
    expect(await w.desk.step('T1', { ...at, step: 0 })).toMatchObject({ is: 'lines', rows: [{ at: 1 }, { at: 2 }, { at: 3 }] })
    for (const no of [{ ...at, step: 9 }, { ...at, service: 3, step: 0 }, { ...at, drawnAt: 1, step: 0 }]) expect(await w.desk.step('T1', no)).toEqual({ is: 'unread' })
    await until(async () => (await readFile(file(w), 'utf8').catch(() => '')) !== '')
    expect(await readFile(file(w), 'utf8')).not.toContain('function')
    expect(w.logged.join()).not.toContain('function')
    w.set('T1', { worktreePath: undefined })
    expect(await w.desk.step('T1', { ...at, step: 0 })).toEqual({ is: 'unread' })
  })
})
