// "What people get" of a ticket, with stand-ins for the runs: what a press starts, what is kept, what a later change touches, the marks, and the way to Claude.
// Who may start a run and when it ends is the same as for the board, and held in boardDesk.test.ts; here only that this desk goes the same way.
import { chmod, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { TdEvent } from '@shared/events'
import type { PeopleReading, PeopleRow, RowAt } from '@shared/people'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import { INIT, settled, until } from './boardWorld'
import { answer, onDemo, other, peopleWorld, row, SURFACES } from './peopleWorld'

type World = Awaited<ReturnType<typeof peopleWorld>>
const roots: string[] = []
async function world(...args: Parameters<typeof peopleWorld>): Promise<World> {
  const w = await peopleWorld(...args)
  roots.push(w.root)
  return w
}
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true, maxRetries: 5 })
})

const file = (w: World, name = 'people.json', id = 'T1'): string => join(w.root, 'tickets', id, name)
const onDisk = async (w: World, name?: string): Promise<{ now: PeopleReading; earlier?: PeopleReading; [more: string]: unknown }> => JSON.parse(await readFile(file(w, name), 'utf8'))
const turnEnds = { kind: 'turn-stop', at: 5, sessionId: 's' } as TdEvent
const THREE = answer([row(), onDemo(), other()])
/** A list with these three rows. */
async function listed(w: World, given = THREE): Promise<PeopleReading> {
  const run = await w.pressed()
  run.answer(given)
  await until(() => w.last()?.run === undefined && w.last()?.now !== null)
  await until(async () => (await readFile(file(w), 'utf8').catch(() => '')) !== '')
  return w.last()!.now!
}
const at = (list: PeopleReading, id: number): RowAt => ({ list: list.readAt, row: id, readAt: list.rows.find((r) => r.id === id)!.readAt })
const byId = (list: PeopleReading | null | undefined, id: number): PeopleRow | undefined => list?.rows.find((r) => r.id === id)
/** A later change to this file, and the turn that made it. */
async function changes(w: World, path: string, tree = 'two'): Promise<void> {
  await w.write(path, `// changed for ${tree}\n`)
  w.code.tree = tree
  w.clock.now += 1000
  w.desk.onEvent('T1', turnEnds)
  await until(() => w.last()?.isOld === true)
}

describe('a press', () => {
  it('reads with the measured rules, model and tools, and ends with the list on disk', async () => {
    const w = await world()
    const started = w.clock.now
    const run = await w.pressed()
    expect(w.last()).toEqual({ now: null, run: { startedAt: started } })
    expect(run.o).toMatchObject({ kind: 'people', binary: '/bin/claude', cwd: join(w.root, 'work', 'T1'), timeoutMs: 8 * 60_000, isGuarded: true })
    expect(run.o.args.slice(-6, -2)).toEqual(['--model', 'sonnet', '--effort', 'medium'])
    expect(run.o.args).not.toContain('--mcp-config')
    expect(run.o.env).not.toHaveProperty('TD_TOKEN')
    const rules = run.o.args[run.o.args.indexOf('--system-prompt-file') + 1]!
    expect(await readFile(rules, 'utf8')).toMatch(/^You look at a change that was just made/)
    // A document is left out, and is not the change that Claude is given.
    expect(run.o.input).toBe('Message of the change:\n> Refund printed gift cards\n\nWhat the user has said about this repository:\nnothing yet\n\nDiff:\n=== `src/refund.ts` (changed)\n+x\n')
    run.print(INIT, { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'c', name: 'Read', input: { file_path: '/w/src/refund.ts' } }] } })
    expect(w.last()).toEqual({ now: null, run: { startedAt: started, doing: 'Reads refund.ts' } })
    w.clock.now += 2000
    run.answer(THREE)
    await until(() => w.last()?.run === undefined)
    // The one that the change touched first, and the one that holds only for a page nobody knows last.
    expect(w.last()!.now).toMatchObject({ readAt: started + 2000, unclear: 0, noRoom: [], leftOut: ['docs/refunds.md'], rows: [{ id: 1, isOfChange: true }, { id: 3, isOfChange: true }, { id: 2, isOfChange: true }] })
    expect(w.last()!.isOld).toBe(false)
    // Neither the fingerprint nor the prints of the files are a window's.
    expect(JSON.stringify(w.last())).not.toMatch(/"tree"|"print"/)
    await until(async () => (await readFile(file(w), 'utf8').catch(() => '')) !== '')
    expect(await onDisk(w)).toMatchObject({ now: { tree: 'one', rows: [{ id: 1, files: [{ path: 'src/cards.ts', print: expect.any(String) }, { path: 'src/refund.ts' }] }, {}, {}] } })
    expect(w.logged).toEqual(['What people get: asked for sonnet and medium effort, 2 s, success, 1 Read'])
    const again = await world({}, { root: w.root })
    expect((await again.desk.read('T1')).now?.rows).toHaveLength(3)
    expect(again.runs).toEqual([])
  })

  it('alone starts a run: neither a read, nor the end of a turn, nor an old or a failed list does', async () => {
    const w = await world()
    await w.desk.read('T1')
    await listed(w)
    await changes(w, 'src/refund.ts')
    const run = await w.pressed()
    run.answer({ rows: 'none' })
    await until(() => w.last()?.failure !== undefined)
    await w.desk.read('T1')
    w.desk.onEvent('T1', turnEnds)
    await settled()
    expect(w.runs).toHaveLength(2)
    // What was there before stays.
    expect(w.last()).toMatchObject({ failure: expect.stringContaining('not in the right form'), now: { rows: { length: 3 } } })
  })

  it('is one of a ticket, and one of two at most', async () => {
    const w = await world({}, { ids: ['T1', 'T2', 'T3'] })
    await Promise.all([w.desk.follow('T1'), w.desk.follow('T1'), w.desk.follow('T2')])
    expect((await w.desk.follow('T3')).failure).toContain('wait for one of them')
    expect(w.runs).toHaveLength(2)
  })

  it('that is stopped says so and keeps nothing, and so does news of the ticket in the first moment', async () => {
    const w = await world()
    const run = await w.pressed()
    await w.desk.stop('T1')
    expect([run.isKilled, w.last()]).toEqual([true, { now: null, failure: 'Stopped. Nothing of it is kept.' }])
    run.answer(THREE)
    await settled()
    expect(w.last()!.now).toBeNull()
    const next = w.desk.follow('T1')
    w.desk.onTicket(w.set('T1', { title: 'Another title' }))
    expect((await next).failure).toContain('Nothing was spent')
    expect(w.runs).toHaveLength(1)
  })

  it('of a ticket that is done meanwhile, or whose folder goes, ends', async () => {
    const w = await world()
    const run = await w.pressed()
    w.desk.onTicket(w.set('T1', { done: true }))
    expect([run.isKilled, w.last()]).toEqual([true, { now: null }])
    w.set('T1', { done: false })
    const second = await w.pressed()
    await w.desk.away(['T1'], async () => {
      expect(second.isGone).toBe(true)
      expect((await w.desk.follow('T1')).failure).toContain('being removed')
    })
    const third = await w.pressed()
    const quit = w.desk.stopAll()
    expect(third.isKilled).toBe(true)
    await quit
  })

  it.each([
    ['nothing has changed', { files: [] as string[] }, 'Nothing has changed on this ticket yet, so there is nothing to follow.'],
    ['only documents and lock files have', { files: ['docs/a.md', 'package-lock.json'] }, 'Only documents and lock files have changed, and those are not followed.'],
    ['it is too large', { files: Array.from({ length: 41 }, (_, i) => `src/f${i}.ts`) }, 'Too large to follow in one go: 41 changed files of code.']
  ])('spends nothing when %s', async (_name, { files }, why) => {
    const w = await world()
    w.code.files = files
    expect(await w.desk.follow('T1')).toEqual({ now: null, cannot: why })
    expect(w.runs).toEqual([])
  })
  it('counts neither tests nor documents as code', async () => {
    const w = await world()
    w.code.files = [...Array.from({ length: 40 }, (_, i) => `src/f${i}.ts`), 'tests/a.test.ts', 'docs/a.md']
    expect((await w.desk.follow('T1')).run).toBeDefined()
  })
  it('asks for a Claude Code that has the walls', async () => {
    const w = await world({ claude: async () => ({ binary: '/bin/claude', caps: detectCapabilities('2.1.300') }) })
    expect((await w.desk.follow('T1')).cannot).toContain('too old')
  })

  it('names what had no room, and gives the words of the session when nothing is committed', async () => {
    const w = await world({ summary: async () => ({ why: { short: 'Printed cards have another number' }, what: { short: 'It looks for that' } }) as never })
    w.code.message = ''
    const run = await w.pressed()
    expect(run.o.input).toMatch(/^Message of the change:\n> Refunds fail for printed gift cards\n>\n> Printed cards have another number\n>\n> It looks for that\n\n/)
  })
})

describe('an answer', () => {
  it('that nobody would notice the change is kept without a row, and the list before it stays below', async () => {
    const w = await world()
    await listed(w)
    const run = await w.pressed()
    run.answer(answer([], { nothing: 'Only a name inside the code is another one.' }))
    await until(() => w.last()?.now?.nothing !== undefined)
    expect(w.last()).toMatchObject({ now: { nothing: 'Only a name inside the code is another one.', rows: [] }, earlier: { rows: { length: 3 } } })
  })
  it('of which no row is clear is a failure, and never that', async () => {
    const w = await world()
    const run = await w.pressed()
    run.answer(answer([row({ situation: '' }), other({ example: {} })], { nothing: 'Nobody would.' }))
    await until(() => w.last()?.run === undefined)
    expect(w.last()).toEqual({ now: null, failure: 'Claude gave no answer that the app could use: none of its 2 situations was clear enough to show. Nothing of it is shown or kept.' })
  })
  it('from a run with another tool is not believed', async () => {
    const w = await world()
    const run = await w.pressed()
    run.print({ ...INIT, tools: ['Read', 'Bash'] })
    run.answer(THREE)
    await settled()
    expect(run.isKilled).toBe(true)
    expect(w.last()).toMatchObject({ now: null, failure: expect.stringMatching(/^The run .*It may only read\.$/) })
  })
  it('that cannot be saved stays here, and the user hears of it', async () => {
    const w = await world()
    const run = await w.pressed()
    const folder = dirname(file(w))
    await w.desk.read('T1')
    await writeFile(join(w.root, 'tickets'), 'no folder').catch(() => undefined)
    run.answer(THREE)
    await until(() => w.notices.length === 1)
    expect(w.notices[0]).toContain('could not be saved')
    expect(w.last()!.now!.rows).toHaveLength(3)
    await chmod(folder, 0o700).catch(() => undefined)
  })
})

describe('the file', () => {
  it('that is damaged, or in a form of a newer version, is never replaced: the next list goes beside it', async () => {
    for (const text of ['{ "now": ', JSON.stringify({ now: { readAt: 1, rows: 'of another form' } })]) {
      const w = await world()
      await w.desk.stopAll()
      const { mkdir } = await import('node:fs/promises')
      await mkdir(dirname(file(w)), { recursive: true })
      await writeFile(file(w), text)
      const again = await world({}, { root: w.root })
      expect(await again.desk.read('T1')).toEqual({ now: null, isUnreadable: true })
      const run = await again.pressed()
      run.answer(THREE)
      await until(async () => (await readFile(file(w, 'people-2.json'), 'utf8').catch(() => '')) !== '')
      expect(await readFile(file(w), 'utf8')).toBe(text)
      expect(again.last()!.isUnreadable).toBeUndefined()
    }
  })
  it('keeps the fields of a newer version, in the file, the list and a row', async () => {
    const w = await world()
    await listed(w)
    const book = await onDisk(w)
    await writeFile(file(w), JSON.stringify({ ...book, later: 1, now: { ...book.now, later: 2, rows: book.now.rows.map((r) => ({ ...r, later: 3 })) } }))
    const again = await world({}, { root: w.root })
    const list = (await again.desk.read('T1')).now!
    await again.desk.mark('T1', at(list, 1), 'right')
    expect(await onDisk(w)).toMatchObject({ later: 1, now: { later: 2, rows: [{ later: 3, mark: { is: 'right' } }, { later: 3 }, { later: 3 }] } })
  })
})

describe('a mark', () => {
  it('is the user\'s, is kept, can be taken back, and starts nothing', async () => {
    const w = await world()
    const list = await listed(w)
    expect(byId((await w.desk.mark('T1', at(list, 2), 'not so')).now, 2)?.mark).toEqual({ is: 'not so', at: w.clock.now })
    expect((await onDisk(w)).now.rows.find((r) => r.id === 2)?.mark?.is).toBe('not so')
    expect(byId((await w.desk.mark('T1', at(list, 2), null)).now, 2)?.mark).toBeUndefined()
    expect(w.runs).toHaveLength(1)
  })
  it('on a row of a list that another window has replaced changes nothing', async () => {
    const w = await world()
    const old = at(await listed(w), 1)
    w.clock.now += 5000
    const run = await w.pressed()
    run.answer(THREE)
    await until(() => w.last()!.now!.readAt !== old.list)
    const state = await w.desk.mark('T1', old, 'right')
    expect(state.now!.rows.every((r) => r.mark === undefined)).toBe(true)
    expect(state.earlier!.rows.every((r) => r.mark === undefined)).toBe(true)
  })
  it('of a list goes below with it', async () => {
    const w = await world()
    const list = await listed(w)
    await w.desk.mark('T1', at(list, 1), 'not clear')
    w.clock.now += 5000
    const run = await w.pressed()
    run.answer(answer([other()]))
    await until(() => w.last()?.earlier !== undefined)
    expect(byId(w.last()!.earlier, 1)?.mark?.is).toBe('not clear')
    expect(w.last()!.now!.rows).toHaveLength(1)
  })
})

describe('whose a page is', () => {
  it('is the user\'s word before Claude\'s: it is kept for the repo, moves the rows, and goes into every later run', async () => {
    const w = await world({}, { ids: ['T1', 'T2'] })
    const list = await listed(w, answer([onDemo({ kept: { read: false }, sent: { read: false } }), other()]))
    expect(list.surfaces[0]).toEqual({ name: 'Refund page', kind: 'page', whose: 'unknown', files: ['demo/Refund.tsx'], saysSo: 'it stands in the folder demo' })
    const state = await w.desk.whose('T1', list.readAt, 'Refund page', 'tests')
    expect(state.now!.surfaces[0]).toMatchObject({ whose: 'tests', isSaid: true })
    expect(state.now!.rows.map((r) => r.id)).toEqual([2, 1])
    // What Claude said stays beside it.
    expect((await onDisk(w)).now.surfaces[0]!.whose).toBe('unknown')
    const next = await w.pressed(() => w.desk.follow('T2'))
    expect(next.o.input).toContain('What the user has said about this repository:\n- "Refund page" (`demo/Refund.tsx`) is a page for tests or demos, not the product\'s.\n')
    // Under another name, by its file.
    next.answer(answer([onDemo({ shown: { read: true, says: 'x', surface: 'The page' } })], { surfaces: [{ ...SURFACES[0], name: 'The page', whose: 'product' }] }))
    await until(() => w.last('T2')?.now != null)
    expect(w.last('T2')!.now!.surfaces[0]).toMatchObject({ name: 'The page', whose: 'tests', isSaid: true })
    expect((await w.desk.whose('T1', list.readAt, 'Refund page', null)).now!.surfaces[0]!.whose).toBe('unknown')
  })
  it('is refused nothing and written over nothing when its file is damaged', async () => {
    const w = await world()
    await writeFile(join(w.root, 'people-pages.json'), '{')
    const list = await listed(w)
    expect((await w.desk.whose('T1', list.readAt, 'Refund page', 'tests')).now!.surfaces[0]!.whose).toBe('unknown')
    expect(await readFile(join(w.root, 'people-pages.json'), 'utf8')).toBe('{')
    expect(w.errors.length).toBeGreaterThan(0)
  })
})

describe('after a change', () => {
  it('names the rows that were read from files that changed, and starts nothing', async () => {
    const w = await world()
    await listed(w)
    await changes(w, 'src/cards.ts')
    expect(w.last()).toMatchObject({ isOld: true, again: { touched: [1], ask: [1], before: [1, 2, 3] } })
    await changes(w, 'demo/Refund.tsx', 'three')
    await until(() => w.last()?.again?.touched.length === 2)
    expect(w.last()!.again).toEqual({ touched: [1, 2], ask: [1, 2], before: [1, 2, 3] })
    expect(w.runs).toHaveLength(1)
  })
  it('knows no print of a file that was written while Claude read, so its rows are looked at again', async () => {
    const w = await world()
    w.clock.now = Date.now() - 60_000
    await listed(w)
    w.code.tree = 'two'
    w.desk.onEvent('T1', turnEnds)
    await until(() => w.last()?.again !== undefined)
    expect(w.last()!.again!.touched).toEqual([1, 2, 3])
  })
  it('counts a file that is gone as changed', async () => {
    const w = await world()
    await listed(w)
    await rm(join(w.root, 'work', 'T1', 'demo'), { recursive: true })
    w.code.tree = 'two'
    w.desk.onEvent('T1', turnEnds)
    await until(() => w.last()?.again !== undefined)
    expect(w.last()!.again!.touched).toEqual([2])
  })

  it('looks again at those rows alone, with the old ones as material, and says then and now', async () => {
    const w = await world()
    const list = await listed(w)
    await w.desk.mark('T1', at(list, 1), 'not so')
    await w.desk.mark('T1', at(list, 3), 'right')
    await changes(w, 'src/cards.ts')
    w.clock.now += 1000
    const run = await w.pressed(() => w.desk.lookAgain('T1', list.readAt))
    expect(w.last()!.run).toMatchObject({ again: 1 })
    expect(run.o.input).toContain('Follow only these situations, in these words. Add none.')
    expect(run.o.input).toContain('1.\n> Situation: A refund is asked for that is higher than what was paid with the card\n> In: refund 55.00 for a card that paid 40.00\n')
    expect(run.o.input).not.toContain('A digital card is refunded')
    expect(run.o.args.join(' ')).toContain(join(w.root, 'people-prompt.md'))
    w.clock.now += 1000
    run.answer(answer([row({ sent: { read: true, says: 'the refusal "more than was paid"', place: { file: 'src/refund.ts', name: 'x', line: 3 } }, kept: { read: true, says: 'nothing changes on the card' } }), other({ situation: 'One that nobody asked for' })]))
    await until(() => w.last()?.run === undefined && w.last()?.now?.look !== undefined)
    const now = w.last()!.now!
    expect(now).toMatchObject({ readAt: list.readAt, look: { at: w.clock.now, rows: 1, missed: 0 } })
    expect(now.rows).toHaveLength(3)
    expect(byId(now, 1)).toMatchObject({ readAt: w.clock.now, sent: { says: 'the refusal "more than was paid"' }, then: { sent: { says: 'the refund goes through, over 55.00' } } })
    // The mark was of what it said before. That of another row stands.
    expect([byId(now, 1)!.mark, byId(now, 3)!.mark?.is]).toEqual([undefined, 'right'])
    // The two that nobody looked at are of the code before.
    await until(() => w.last()?.again !== undefined)
    expect(w.last()).toMatchObject({ isOld: true, again: { touched: [], ask: [], before: [2, 3] } })
    expect(w.last()!.earlier).toBeUndefined()
  })

  it('takes the example, the reason, the words explained and quoted from the same reading as the layers, also when those are the same', async () => {
    for (const sent of ['the refusal "more than was paid"', 'the refund goes through, over 55.00']) {
      const w = await world()
      const list = await listed(w, answer([row({ terms: [{ word: 'balance', means: 'what is left' }], quoted: ['card not found'] })]))
      await changes(w, 'src/cards.ts')
      const run = await w.pressed(() => w.desk.lookAgain('T1', list.readAt))
      run.answer(answer([row({ sent: { read: true, says: sent }, example: { in: 'refund 55.00', out: 'refused' }, why: 'the amount is compared', terms: [], quoted: [] })]))
      await until(() => w.last()?.now?.look !== undefined)
      expect(byId(w.last()!.now, 1), sent).toMatchObject({ sent: { says: sent }, example: { in: 'refund 55.00', out: 'refused' }, why: 'the amount is compared', terms: [], quoted: [] })
      expect(JSON.stringify(byId(w.last()!.now, 1)), sent).not.toContain('what is left')
    }
  })

  it('says of a row that comes out in the same words that it is the same, and keeps its mark', async () => {
    const w = await world()
    const list = await listed(w)
    await w.desk.mark('T1', at(list, 1), 'not so')
    await changes(w, 'src/cards.ts')
    const run = await w.pressed(() => w.desk.lookAgain('T1', list.readAt))
    run.answer(answer([row({ situation: 'a refund is asked for that is higher than what was paid with the card.', why: 'told otherwise' })]))
    await until(() => w.last()?.now?.look !== undefined)
    expect(byId(w.last()!.now, 1)).toMatchObject({ isSame: true, mark: { is: 'not so' }, situation: 'A refund is asked for that is higher than what was paid with the card' })
    expect(byId(w.last()!.now, 1)!.then).toBeUndefined()
  })

  it('leaves a row that Claude did not follow as it was, still old; when it followed none, that is a failure', async () => {
    const w = await world()
    const list = await listed(w)
    await changes(w, 'src/refund.ts')
    const run = await w.pressed(() => w.desk.lookAgain('T1', list.readAt))
    run.answer(answer([other({ sent: { read: true, says: 'the refund of 12.00, once' } })]))
    await until(() => w.last()?.now?.look !== undefined)
    expect(w.last()!.now!.look).toMatchObject({ rows: 1, missed: 2 })
    // The next change says so again.
    await changes(w, 'docs/refunds.md', 'three')
    await until(() => w.last()?.again?.before.length === 3)
    expect(w.last()!.again).toEqual({ touched: [1, 2], ask: [1, 2], before: [1, 2, 3] })
    const next = await w.pressed(() => w.desk.lookAgain('T1', list.readAt))
    next.answer(answer([], { nothing: 'Nobody would.' }))
    await until(() => w.last()?.failure !== undefined)
    expect(w.last()).toMatchObject({ failure: 'Claude did not follow these situations again. They stay as they were.', now: { rows: { length: 3 } } })
  })

  it('always looks again at a row that Claude was told of, until it was', async () => {
    const w = await world()
    const list = await listed(w)
    w.clock.now += 10
    expect(await w.desk.toClaude('T1', at(list, 3))).toEqual({ ok: true })
    await changes(w, 'docs/refunds.md')
    expect(w.last()!.again).toEqual({ touched: [], ask: [3], before: [1, 2, 3] })
    const run = await w.pressed(() => w.desk.lookAgain('T1', list.readAt))
    run.answer(answer([other()]))
    await until(() => w.last()?.now?.look !== undefined)
    expect(byId(w.last()!.now, 3)).toMatchObject({ isSame: true, toldAt: expect.any(Number) })
    await changes(w, 'docs/refunds.md', 'three')
    await until(() => w.last()?.again?.before.length === 3)
    expect(w.last()!.again).toEqual({ touched: [], ask: [], before: [1, 2, 3] })
  })

  it('never lets a row look fresh that hangs on the changed place without naming its file, and looks at all when asked', async () => {
    const w = await world()
    // Both are decided in the same line of src/cards.ts, and the second does not say that it was read there.
    const silent = other({ situation: 'A refund is booked at night', sent: { read: true, says: 'the balance of the same card, -15.00' }, files: [] , kept: { read: false }, shown: { read: true, says: 'a line', place: { file: 'demo/Refund.tsx', name: 'x', line: 1 }, surface: 'Refund page' } })
    const list = await listed(w, answer([row(), silent]))
    await changes(w, 'src/cards.ts')
    expect(w.last()!.again).toEqual({ touched: [1], ask: [1], before: [1, 2] })
    w.clock.now += 1000
    const run = await w.pressed(() => w.desk.lookAgain('T1', list.readAt))
    run.answer(answer([row({ kept: { read: true, says: 'nothing changes on the card' } })]))
    await until(() => w.last()?.now?.look !== undefined && w.last()?.again !== undefined)
    // The code is that of the last look, and the list is not: one row was read before.
    expect(w.last()).toMatchObject({ isOld: true, again: { touched: [], ask: [], before: [2] } })
    expect(byId(w.last()!.now, 2)!.readAt).toBe(list.readAt)
    await until(async () => (await onDisk(w)).now.look !== undefined)
    const again = await world({}, { root: w.root })
    again.code.tree = 'two'
    expect(await again.desk.read('T1')).toMatchObject({ isOld: true, again: { before: [2] } })
    // A look at those alone has none to ask, and one at all has both.
    expect((await w.desk.lookAgain('T1', list.readAt)).failure).toContain('None of these situations')
    w.clock.now += 1000
    const all = await w.pressed(() => w.desk.lookAgain('T1', list.readAt, true))
    expect(w.last()!.run).toMatchObject({ again: 2 })
    all.answer(answer([row({ kept: { read: true, says: 'nothing changes on the card' } }), silent]))
    await until(() => w.last()?.isOld === false)
    expect(w.last()!.again).toBeUndefined()
    // Of the same code nothing is asked twice.
    expect((await w.desk.lookAgain('T1', list.readAt, true)).failure).toContain('None of these situations')
  })

  it('refuses a look at another list, or at nothing, and spends nothing', async () => {
    const w = await world()
    const list = await listed(w)
    expect((await w.desk.lookAgain('T1', list.readAt)).failure).toBe('None of these situations was read from a file that has changed.')
    await changes(w, 'src/cards.ts')
    expect((await w.desk.lookAgain('T1', list.readAt - 1)).failure).toBe('Another list was made meanwhile: look at that one.')
    expect(w.runs).toHaveLength(1)
  })
})

describe('to Claude', () => {
  it('goes one row, quoted, without Enter, and the row remembers when', async () => {
    const w = await world()
    const list = await listed(w)
    expect(await w.desk.toClaude('T1', at(list, 1))).toEqual({ ok: true })
    expect(w.pasted).toHaveLength(1)
    expect(w.pasted[0]).toContain('> Situation: A refund is asked for that is higher than what was paid with the card\n')
    expect(w.pasted[0]).toMatch(/What I want instead: $/)
    expect(byId(w.last()!.now, 1)?.toldAt).toBe(w.clock.now)
    expect((await onDisk(w)).now.rows.find((r) => r.id === 1)?.toldAt).toBe(w.clock.now)
    expect(w.runs).toHaveLength(1)
  })
  it('goes nothing while the session is not running, while a question may be open, or of a row that is another one by now', async () => {
    const w = await world()
    const list = await listed(w)
    w.terminal.isRunning = false
    expect(await w.desk.toClaude('T1', at(list, 1))).toEqual({ ok: false, reason: 'Resume the session first, then tell Claude.' })
    w.terminal.isRunning = true
    w.terminal.hasQuestion = true
    expect(await w.desk.toClaude('T1', at(list, 1))).toMatchObject({ ok: false, reason: expect.stringContaining('question open') })
    w.terminal.hasQuestion = false
    expect(await w.desk.toClaude('T1', { ...at(list, 1), readAt: 7 })).toEqual({ ok: false, reason: 'This situation has changed meanwhile: look at it again.' })
    expect([w.pasted, byId(w.last()!.now, 1)?.toldAt]).toEqual([[], undefined])
  })
})
