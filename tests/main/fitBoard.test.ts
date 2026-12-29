// From what Claude answered to a board: within its limits, plain, and with no place that is not there.
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BOARD_CHARS, BOARD_LIMITS, hasChanged, type Board, type BoardNeighbour, type BoardValue } from '@shared/board'
import { fitBoard } from '../../src/main/board/fitBoard'
import { createPlaceLook } from '../../src/main/board/places'

const FIXTURE = join(import.meta.dirname, '../fixtures/board/answer.json')
type Raw = Record<string, unknown>

let root: string
let folder: string
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'td-fit-')))
  folder = join(root, 'work')
  await mkdir(join(folder, 'src/export'), { recursive: true })
  await writeFile(join(folder, 'src/export/runExport.ts'), 'x\n'.repeat(31))
  await writeFile(join(folder, 'src/clock.ts'), 'a\nb\nc\nd')
  await writeFile(join(root, 'secret.txt'), 'x\ny\n')
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

const fit = (answer: unknown) => fitBoard(answer, createPlaceLook(folder))
async function boardOf(answer: unknown): Promise<Board> {
  const drawn = await fit(answer)
  if (drawn?.kind !== 'board') throw new Error('no board')
  return drawn.board
}
/** A board with one service of these. */
const withService = async (service: Raw, rest: Raw = {}) => (await boardOf({ headline: 'x', services: [{ name: 'Export', ...service }], ...rest })).services[0]!
const withNeighbour = async (n: Raw): Promise<BoardNeighbour> => (await withService({ calls: [{ name: 'Storage', ...n }] })).calls[0]!
const withValue = async (v: Raw): Promise<BoardValue | undefined> => (await withNeighbour({ in: [v] })).in[0]

describe('a good answer', () => {
  it('stays as it is, with `same` on both sides and every place that is there', async () => {
    const answer = JSON.parse(await readFile(FIXTURE, 'utf8')) as { headline: string; services: Raw[]; cases: unknown[]; watch: string }
    const { headline, services, cases, watch } = await boardOf(answer)
    expect({ headline, cases, watch }).toEqual({ headline: expect.stringMatching(/^The nightly export tries again .*…$/), cases: answer.cases, watch: answer.watch })
    const { calledBy, calls, ...service } = services[0]!
    const facts = [{ name: 'Runs', before: 'every night at two', now: 'every night at two' }, { name: 'Tries', before: '1', now: '3 at most' }]
    expect({ ...service, calledBy: [], calls: [] }).toEqual({ ...answer.services[0]!, facts, calledBy: [], calls: [] })
    expect(calledBy[0]).toMatchObject({ how: 'runExport(day, { tries: 3 })', howBefore: 'runExport(day)', in: [{ name: 'day', type: 'date', before: '2026-12-01', now: '2026-12-01' }, { name: 'tries', type: 'number', now: '3' }], out: [{ before: 'false', now: 'true', fails: true }], sample: 'test', file: 'src/clock.ts', line: 4 })
    expect(calledBy[0]!.in.map(hasChanged)).toEqual([false, true])
    expect(calls[0]).toMatchObject({ kind: 'outside', sample: 'made-up', out: [{ name: 'error', before: '503, busy', fails: true }, { name: 'tries', now: '2' }] })
  })

  it('without services says why nobody would notice, in one sentence', async () => {
    expect(await fit({ services: [], why: 'Only a\ntest changed.' })).toEqual({ kind: 'nothing', why: 'Only a test changed.' })
    expect(await fit({ services: [] })).toEqual({ kind: 'nothing', why: expect.stringMatching(/^[A-Z].*\.$/) })
    expect(((await fit({ services: [], why: 'word '.repeat(1e5) })) as { why: string }).why.length).toBeLessThanOrEqual(BOARD_CHARS.line)
  })
})

it.each<[unknown]>([[null], [7], ['x'], [[]], [{}], [{ headline: 'x' }], [{ services: {} }], [{ services: [{}] }], [{ services: [7, null, { name: ' \u200b' }] }]])('an answer that says nothing usable is none: %j', async (answer) => {
  expect(await fit(answer)).toBeUndefined()
})

describe('words', () => {
  it('are plain, on one line, and cut at a word', async () => {
    const s = await withService({ does: `<b>Writes</b>\u202e the\n orders\u0007 ${'of the day '.repeat(30)}`, situation: 'x'.repeat(200) })
    expect(s.does).toMatch(/^<b>Writes<\/b> the orders of the day .* (of|the|day)…$/)
    expect(s.does!.length).toBeLessThanOrEqual(BOARD_CHARS.does)
    // One word alone has no place to cut it at.
    expect(s.situation).toBe(`${'x'.repeat(BOARD_CHARS.situation - 1)}…`)
  })

  it('that are none are left out, and never guessed', async () => {
    expect(await withService({ does: '', kind: 'wizard', situation: 7, before: 'x', now: [null, { text: '' }, { say: 'x' }], facts: [{ name: 'Runs' }, { value: 'x' }], calledBy: {} })).toEqual({ name: 'Export', situation: '7', kind: 'service', before: [], now: [], facts: [], calledBy: [], calls: [] })
    expect(await withNeighbour({ kind: 'Queue', sample: 'a dream', mark: 'thin', wrong: [7, '', {}, 'It waits.'] })).toEqual({ name: 'Storage', kind: 'queue', in: [], out: [], wrong: ['7', 'It waits.'] })
    // The name of the service is no guess.
    expect((await boardOf({ services: [{ name: 'Export' }] })).headline).toBe('Export')
  })
})

describe('a value', () => {
  it('that did not change is the same on both sides, also when Claude says it twice', async () => {
    for (const v of [{ same: '5' }, { before: '5', now: '5' }, { same: '5', now: '6' }]) expect(await withValue({ name: 'n', ...v })).toEqual({ name: 'n', before: '5', now: '5' })
    // Numbers and words for yes and no are values too.
    expect(await withValue({ name: 'n', before: 0, now: false })).toEqual({ name: 'n', before: '0', now: 'false' })
  })

  it('without an example stays, with its name and type alone, as unchanged', async () => {
    const v = (await withValue({ name: 'n', type: 'text' }))!
    expect([v, hasChanged(v)]).toEqual([{ name: 'n', type: 'text' }, false])
    expect(await withValue({ name: 'n', same: null, before: null, now: {} })).toEqual({ name: 'n' })
  })

  it('that is empty is one too: it is there, and it did not come or go', async () => {
    expect(await withValue({ name: 'n', before: '', now: 'Hello' })).toEqual({ name: 'n', before: '', now: 'Hello' })
    expect(await withValue({ name: 'n', before: 'Hello', now: ' \u200b' })).toEqual({ name: 'n', before: 'Hello', now: '' })
    expect(await withValue({ name: 'n', same: '' })).toEqual({ name: 'n', before: '', now: '' })
    // Somebody who fills in each field of the form means the other two.
    expect(await withValue({ name: 'n', same: '', before: '1', now: '2' })).toEqual({ name: 'n', before: '1', now: '2' })
  })

  it('failed only when there was an old one, and it is another one now', async () => {
    expect(await withValue({ name: 'n', now: '5', fails: true })).toEqual({ name: 'n', now: '5' })
    expect(await withValue({ name: 'n', same: '5', fails: true })).toEqual({ name: 'n', before: '5', now: '5' })
    expect(await withValue({ name: 'n', before: '5', fails: true })).toEqual({ name: 'n', before: '5', fails: true })
    expect(await withValue({ name: 'n', before: '5', now: '6', fails: 'yes' })).toEqual({ name: 'n', before: '5', now: '6' })
  })

  it('that changed far behind its beginning still shows that it did', async () => {
    const v = (await withValue({ name: 'n', before: `${'https://example.com/'.repeat(9)}old`, now: `${'https://example.com/'.repeat(9)}new` }))!
    expect([v.before, v.now]).toEqual([expect.stringMatching(/^….*old$/), expect.stringMatching(/^….*new$/)])
    expect(Math.max(v.before!.length, v.now!.length)).toBeLessThanOrEqual(BOARD_CHARS.value)
    // No half of a sign at either end: not of a rocket, nor of a flag or a letter with its accent.
    for (const sign of ['🚀', '🇩🇪', 'e\u0301']) {
      for (let k = 0; k < 20; k++) {
        const [was, is] = ['old', 'new'].map((end) => `${'Order placed '.repeat(5)}${sign.repeat(3)}${'x'.repeat(k)}${sign.repeat(9)}${end}`)
        const { before, now } = (await withValue({ name: 'n', before: was, now: is }))!
        for (const [shown, all] of [[before, was], [now, is]]) {
          const signs = (s: string): string[] => [...new Intl.Segmenter().segment(s)].map((x) => x.segment)
          expect(signs(all!).join('|'), `${k} ${shown}`).toContain(signs(shown!.replace(/^…|…$/g, '')).join('|'))
        }
      }
    }
    // Nor the same on both sides, where a letter goes on for longer than a text may be.
    const piled = `${'x'.repeat(50)}e${'\u0301'.repeat(200)}`
    const pile = (await withValue({ name: 'n', before: `${piled}old`, now: `${piled}new` }))!
    expect([pile.before!.endsWith('old'), pile.now!.endsWith('new')]).toEqual([true, true])
    // One that nobody can see is not shown as if there were none.
    expect(await withValue({ name: 'n', before: 'a b', now: 'a  b' })).toBeUndefined()
  })
})

describe('a fact and a call', () => {
  it('of a service is a value: before and now, or the same, and nothing without one', async () => {
    const { facts } = await withService({ facts: [{ name: 'Runs', same: 'every night' }, { name: 'Time limit', now: '10 minutes' }, { name: 'Tries', before: '1', now: '5' }, { name: 'Size', type: 'MB' }, { name: 'Old form', value: 'x' }] })
    expect(facts).toEqual([{ name: 'Runs', before: 'every night', now: 'every night' }, { name: 'Time limit', now: '10 minutes' }, { name: 'Tries', before: '1', now: '5' }])
  })

  it('that was another one has both, and one that is the same has one', async () => {
    const hows = async (n: Raw) => (({ how, howBefore }) => [howBefore, how])(await withNeighbour(n))
    expect(await hows({ how: 'put(name, body)', howBefore: 'put(body)' })).toEqual(['put(body)', 'put(name, body)'])
    for (const howBefore of ['put(body)', '', null, ' put(body)']) expect(await hows({ how: 'put(body)', howBefore })).toEqual([undefined, 'put(body)'])
    expect(await hows({ howBefore: 'put(body)' })).toEqual(['put(body)', undefined])
    const long = 'storage.put(name, body, day, shop, owner, size, tries, priority, '
    expect(await hows({ how: `${long}wait, whenItFails)`, howBefore: `${long}wait)` })).toEqual([expect.stringMatching(/^….*wait\)$/), expect.stringMatching(/^….*whenItFails\)$/)])
  })

  it('that was another one before speaks against a line that is new', async () => {
    expect(await withNeighbour({ mark: 'new', how: 'put(name)', howBefore: 'put()' })).not.toHaveProperty('mark')
    expect(await withNeighbour({ mark: 'new', how: 'put()', howBefore: 'put()' })).toMatchObject({ mark: 'new' })
    expect(await withNeighbour({ mark: 'gone', how: 'put()' })).toMatchObject({ mark: 'gone' })
  })
})

describe('a line', () => {
  const [old, same, now, bare] = [{ name: 'a', before: '1' }, { name: 'b', same: '1' }, { name: 'c', now: '1' }, { name: 'd', type: 'text' }]
  const markOf = async (n: Raw) => (await withNeighbour(n)).mark

  it('is new or gone when Claude says so, and no value speaks against it', async () => {
    expect(await markOf({ mark: 'new', in: [now, bare], out: [now] })).toBe('new')
    expect(await markOf({ mark: 'Gone', in: [old, bare] })).toBe('gone')
    expect(await markOf({ mark: 'new' })).toBe('new')
    for (const v of [old, same, { name: 'e', same: '' }, { name: 'e', before: '', now: '1' }]) expect(await markOf({ mark: 'new', in: [now], out: [v] }), JSON.stringify(v)).toBeUndefined()
    for (const v of [now, same, { name: 'e', before: '1', now: '' }]) expect(await markOf({ mark: 'gone', in: [old], out: [v] }), JSON.stringify(v)).toBeUndefined()
    for (const mark of ['old', 7, null, {}, '']) expect(await markOf({ mark, in: [now] })).toBeUndefined()
  })

  it('is never taken for one by what its values leave out', async () => {
    for (const v of [now, old, bare]) expect(await markOf({ in: [v], out: [v] })).toBeUndefined()
  })

  it('is judged by all of its values, also by those that have no room or are not shown', async () => {
    const news = [1, 2, 3, 4].map((i) => ({ name: `v${i}`, now: 'x' }))
    expect(await markOf({ mark: 'new', in: [...news, old] })).toBeUndefined()
    expect(await markOf({ mark: 'new', in: [now, { name: 'e', before: 'a b', now: 'a  b' }] })).toBeUndefined()
  })

  it('that was there keeps at least one old value, one that changed before one that did not', async () => {
    const news = [1, 2, 3, 4, 5].map((i) => ({ name: `v${i}`, now: 'x' }))
    const names = async (...values: Raw[]) => (await withNeighbour({ in: values })).in.map((v) => v.name)
    expect(await names(same, ...news)).toEqual(['b', 'v1', 'v2', 'v3'])
    expect(await names(same, ...news, old)).toEqual(['v1', 'v2', 'v3', 'a'])
    expect(await names(...news)).toEqual(['v1', 'v2', 'v3', 'v4'])
  })
})

describe('a step and a situation', () => {
  it('marks what is new now and what failed before, and no other way round', async () => {
    const steps = ['new', 'fails', 'wow'].map((mark) => ({ text: mark, mark }))
    const { before, now } = await withService({ before: steps, now: steps })
    // Of before nothing else is shown.
    expect(before).toEqual([{ text: 'fails', mark: 'fails' }])
    expect(now).toEqual([{ text: 'new', mark: 'new' }, { text: 'fails' }, { text: 'wow' }])
  })

  it('of before has no place: the code is that of now', async () => {
    const step = { text: 'x', file: 'src/clock.ts', line: 1 }
    const { before, now } = await withService({ before: [{ ...step, mark: 'fails' }], now: [step] })
    expect(before).toEqual([{ text: 'x', mark: 'fails' }])
    expect(now).toEqual([step])
  })

  it('that is the same now says so by leaving it out', async () => {
    const { cases } = await boardOf({ services: [{ name: 'x' }], cases: [{ when: 'a', before: 'b', now: 'b' }, { when: 'a' }, { before: 'b' }, { when: 'a', before: 'b', now: '' }] })
    expect(cases).toEqual([{ when: 'a', before: 'b' }, { when: 'a', before: 'b' }])
  })

  it('that differs only behind the cut is shown from there on, and one without a word on before stays without it', async () => {
    const long = 'The export writes the orders of the day to the storage, one part after the other, and when a part is refused by the storage it waits for a while and then the whole '
    const { cases } = await boardOf({ services: [{ name: 'x' }], cases: [{ when: 'a', before: `${long}export fails`, now: `${long}part is sent again` }, { when: 'b', now: 'A file is made' }, { when: 'c', before: '', now: 'x' }] })
    expect(cases).toEqual([{ when: 'a', before: expect.stringMatching(/^….*export fails$/), now: expect.stringMatching(/^….*part is sent again$/) }, { when: 'b', now: 'A file is made' }, { when: 'c', now: 'x' }])
  })
})

describe('more than the board shows', () => {
  const many = <T,>(n: number, of: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => of(i))

  it('goes, and what changed goes last', async () => {
    const { steps, neighbours, values, facts, wrong, cases, services } = BOARD_LIMITS
    const s = await withService(
      {
        now: many(20, (i) => ({ text: `s${i}`, ...(i === 12 && { mark: 'new' }) })),
        facts: many(20, (i) => ({ name: `f${i}`, ...(i === 18 ? { before: 'x', now: 'y' } : { same: 'x' }) })),
        calls: many(20, (i) => ({ name: `c${i}`, in: many(20, (k) => ({ name: `v${k}`, ...(i === 15 && k === 17 ? { now: 'x' } : { same: 'x' }) })), wrong: many(20, String) }))
      },
      { cases: many(20, (i) => ({ when: `w${i}`, before: 'x', ...(i === 19 && { now: 'y' }) })) }
    )
    expect(s.now.map((x) => x.text)).toEqual(['s0', 's1', 's2', 's3', 's12', 's19'])
    expect(s.now).toHaveLength(steps)
    expect(s.facts.map((f) => f.name)).toEqual([...many(facts - 1, (i) => `f${i}`), 'f18'])
    expect(s.calls.map((c) => c.name)).toEqual(['c0', 'c1', 'c15'])
    expect(s.calls).toHaveLength(neighbours)
    expect(s.calls[2]!.in.map((v) => v.name)).toEqual(['v0', 'v1', 'v2', 'v17'])
    expect(s.calls[2]!.in).toHaveLength(values)
    expect(s.calls[0]!.wrong).toHaveLength(wrong)
    const board = await boardOf({ services: many(9, (i) => ({ name: `s${i}` })), cases: many(20, (i) => ({ when: `w${i}`, before: 'x', ...(i === 19 && { now: 'y' }) })) })
    expect(board.services).toHaveLength(services)
    expect(board.cases.map((c) => c.when)).toEqual([...many(cases - 1, (i) => `w${i}`), 'w19'])
  })

  it('costs no time, however much it is', async () => {
    const long = 'word '.repeat(200_000)
    const fill = (raw: Raw): Raw[] => Array<Raw>(20_000).fill(raw)
    const neighbour = { name: long, in: fill({ name: long, type: long, before: long, now: `${long}x` }) }
    const answer = { headline: long, services: fill({ name: long, does: long, now: fill({ text: long }), calls: fill(neighbour) }), watch: long }
    const t0 = performance.now()
    const board = await boardOf(answer)
    expect(performance.now() - t0).toBeLessThan(2000)
    expect(JSON.stringify(board).length).toBeLessThan(30_000)
  })
})

describe('a place in the code', () => {
  const places = async (...given: Raw[]) => (await withService({ now: given.map((p) => ({ text: 'x', ...p })) })).now.map(({ file, line }) => ({ ...(file !== undefined && { file }), ...(line !== undefined && { line }) }))

  it('is there with a line that the file has, or with the file alone', async () => {
    expect(await places({ file: 'src/clock.ts', line: 4 }, { file: './src/clock.ts' }, { file: 'src/export/../clock.ts', line: 1 }, { file: 'src/clock.ts', line: null })).toEqual([
      { file: 'src/clock.ts', line: 4 },
      { file: 'src/clock.ts' },
      { file: 'src/clock.ts', line: 1 },
      { file: 'src/clock.ts' }
    ])
    // As the tool that reads names it.
    expect(await places({ file: join(folder, 'src/clock.ts'), line: 2 })).toEqual([{ file: 'src/clock.ts', line: 2 }])
  })

  it('that is not there goes, and the rest stays', async () => {
    await symlink(join(root, 'secret.txt'), join(folder, 'link.txt'))
    await symlink(root, join(folder, 'up'))
    await mkdir(join(folder, '.git'))
    await writeFile(join(folder, '.git/config'), 'x')
    for (const file of ['gone.ts', '../secret.txt', 'src/../../secret.txt', join(root, 'secret.txt'), '/etc/hosts', '~/x', 'link.txt', 'up/secret.txt', 'src', '.', '', '.git/config', 'src/clock.ts\0', 'src/clock.ts\u202e', 'x'.repeat(5000), 7, {}]) expect(await places({ file }), JSON.stringify(file)).toEqual([{}])
    for (const line of [5, 1e9, 0, -1, 1.5, '4x', '3']) expect(await places({ file: 'src/clock.ts', line }), String(line)).toEqual([{}])
    // A break at the end begins no line of its own.
    expect(await places({ file: 'src/export/runExport.ts', line: 31 }, { file: 'src/export/runExport.ts', line: 32 })).toEqual([{ file: 'src/export/runExport.ts', line: 31 }, {}])
    expect(await places({ line: 3 })).toEqual([{}])
  })

  it('in a folder that is gone is none', async () => {
    await rm(folder, { recursive: true })
    expect(await places({ file: 'src/clock.ts', line: 1 })).toEqual([{}])
  })
})
