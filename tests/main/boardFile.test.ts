// The board on disk: what cannot be read is never written over, and what a newer version wrote stays.
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Drawn } from '@shared/board'
import { openBoardFile } from '../../src/main/board/boardFile'
import { UnreadableFileError } from '../../src/main/store/files'

let root: string
let dir: string
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'td-boardfile-')))
  dir = join(root, 'tickets', 'T1')
  await mkdir(dir, { recursive: true })
})
afterEach(async () => {
  await chmod(dir, 0o700)
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
})

const put = (text: string, name = 'board.json'): Promise<void> => writeFile(join(dir, name), text)
const text = (name = 'board.json'): Promise<string> => readFile(join(dir, name), 'utf8')
const drawn = (headline: string): Drawn => ({
  kind: 'board',
  board: {
    headline,
    services: [{ name: 'Export', kind: 'service', before: [], now: [{ text: 'It writes', mark: 'new', file: 'src/a.ts', line: 3 }], facts: [{ name: 'Tries', before: '1', now: '3' }], calledBy: [], calls: [{ name: 'Storage', kind: 'outside', mark: 'new', how: 'put(a)', howBefore: 'put()', in: [{ name: 'a', before: '', now: '2', fails: true }, { name: 'b', type: 'text' }], out: [], wrong: [], sample: 'made-up' }] }],
    cases: [{ when: 'x', before: 'y' }, { when: 'z', now: 'y' }, { when: 'w', before: 'y', now: 'z', note: 'It waits', was: 'bad', is: 'good', isRisk: true, often: '4', test: { file: 'a.test.ts', line: 2 } }]
  }
})

describe('board.json', () => {
  it('is none at first, and then holds the last board, for this user alone', async () => {
    const f = await openBoardFile(root, 'T1')
    expect([f.kept, f.isUnreadable]).toEqual([undefined, false])
    await f.save({ drawnAt: 1, tree: 'abc', drawn: drawn('One') })
    await f.save({ drawnAt: 2, drawn: drawn('Two') })
    expect(f.kept).toEqual({ drawnAt: 2, drawn: drawn('Two') })
    expect(JSON.parse(await text())).toEqual({ drawnAt: 2, drawn: drawn('Two') })
    expect((await stat(join(dir, 'board.json'))).mode & 0o777).toBe(0o600)
    expect((await openBoardFile(root, 'T1')).kept).toEqual({ drawnAt: 2, drawn: drawn('Two') })
  })

  it('of an older version still opens, with the sentences for the walk and the steps of before that nothing shows any more', async () => {
    const older = drawn('One')
    if (older.kind === 'board') {
      const [s] = older.board.services
      Object.assign(s!.now[0]!, { say: 'First it writes.' })
      Object.assign(s!.calls[0]!, { say: 'Then it asks.' })
      s!.before.push({ text: 'It wrote' }, { text: 'It gave up', mark: 'fails' })
    }
    await put(JSON.stringify({ drawnAt: 1, drawn: older }))
    const { kept } = await openBoardFile(root, 'T1')
    expect(kept!.drawn).toMatchObject({ board: { services: [{ before: [{ text: 'It wrote' }, { text: 'It gave up', mark: 'fails' }], now: [{ text: 'It writes' }], calls: [{ name: 'Storage' }] }] } })
  })

  it('of a newer version: its fields stay in the file, and a word that this one does not know is the careful one', async () => {
    const newer = drawn('One')
    if (newer.kind === 'board') Object.assign(newer.board.services[0]!, { kind: 'robot', mood: 'good' })
    await put(JSON.stringify({ drawnAt: 1, stars: 5, drawn: newer }))
    const f = await openBoardFile(root, 'T1')
    expect(f.kept!.drawn).toEqual(drawn('One'))
    await f.save({ drawnAt: 2, drawn: { kind: 'nothing', why: 'x' } })
    expect(JSON.parse(await text())).toEqual({ drawnAt: 2, stars: 5, drawn: { kind: 'nothing', why: 'x' } })
  })

  it('has the path of a story, and leaves it out as a whole when a step of it is in another form', async () => {
    const steps = [{ name: 'begin', file: 'src/a.ts', line: 3, to: 9, print: 'ab12', whole: 'cd34', before: 'ran', now: 'ran', passed: 2, isUnsure: true }, { name: 'send', file: 'kit/send.js', line: 4, library: { name: 'kit', version: '1.0' }, before: 'stopped', now: 'skipped', key: { line: 5, to: 6 }, says: 'Sends it' }]
    const path = { steps, caught: 0, tested: { from: 0, to: 1, says: 'All of it' } }
    const story = { start: { text: 'A guest books', chips: [] }, now: { text: 'Keeps it' }, columns: [], explains: [{ file: 'src/a.ts', line: 3, text: 'x', print: 'ef56' }], tests: [] }
    const read = async (its: unknown, more = {}): Promise<unknown> => {
      const one = drawn('One')
      if (one.kind === 'board') Object.assign(one.board.services[0]!, { story: { ...story, path: its, ...more } })
      await put(JSON.stringify({ drawnAt: 1, drawn: one }))
      const kept = (await openBoardFile(root, 'T1')).kept!.drawn
      return kept.kind === 'board' && kept.board.services[0]!.story
    }
    expect(await read(path)).toEqual({ ...story, path })
    expect(await read(undefined, { isPathLost: true })).toEqual({ ...story, isPathLost: true })
    expect(await read({ ...path, steps: [steps[0], { ...steps[1], now: 'flew' }] })).toEqual(story)
  })

  it('of a newer version: a part of its story in another form is left out, and the rest of the story stays', async () => {
    const newer = drawn('One')
    const story = { start: { text: 'A guest books', chips: [] }, now: { text: 'Keeps it', drops: 'all' }, columns: [{ who: 'The guest', now: { text: 'The mail', is: 'great' } }], risk: { is: 5 }, explains: [], tests: [] }
    if (newer.kind === 'board') Object.assign(newer.board.services[0]!, { story })
    await put(JSON.stringify({ drawnAt: 1, drawn: newer }))
    const kept = (await openBoardFile(root, 'T1')).kept!.drawn
    expect(kept.kind === 'board' && kept.board.services[0]!.story).toEqual({ start: { text: 'A guest books', chips: [] }, now: { text: 'Keeps it' }, columns: [{ who: 'The guest', now: { text: 'The mail' } }], explains: [], tests: [] })
    // One without its start is none, and the board is there all the same.
    if (newer.kind === 'board') Object.assign(newer.board.services[0]!, { story: { now: 'x' } })
    await put(JSON.stringify({ drawnAt: 1, drawn: newer }))
    expect((await openBoardFile(root, 'T1')).kept!.drawn).toEqual(drawn('One'))
  })

  it.each(['{"drawnAt":1', '[]', '{"drawnAt":1}', '{"drawnAt":1,"drawn":{"kind":"film"}}', '{"drawnAt":1,"drawn":{"kind":"board","board":{}}}'])('that cannot be used stays as it is, and the next one goes beside it: %s', async (bad) => {
    await put(bad)
    const f = await openBoardFile(root, 'T1')
    expect([f.kept, f.isUnreadable]).toEqual([undefined, true])
    await f.save({ drawnAt: 2, drawn: drawn('Two') })
    expect(await text()).toBe(bad)
    expect((await readdir(dir)).toSorted()).toEqual(['board-2.json', 'board.json'])
    const again = await openBoardFile(root, 'T1')
    expect(again.kept?.drawnAt).toBe(2)
    // That one breaks as well.
    await put('x', 'board-2.json')
    const third = await openBoardFile(root, 'T1')
    expect(third.isUnreadable).toBe(true)
    await third.save({ drawnAt: 3, drawn: drawn('Three') })
    expect([await text(), await text('board-2.json')]).toEqual([bad, 'x'])
    expect((await openBoardFile(root, 'T1')).kept?.drawnAt).toBe(3)
  })

  it('in a folder that nobody may look into is not opened at all', async () => {
    await put('{}')
    await chmod(dir, 0o000)
    await expect(openBoardFile(root, 'T1')).rejects.toBeInstanceOf(UnreadableFileError)
  })

  it('a save that fails says so and leaves the old one; what was drawn is still known', async () => {
    const f = await openBoardFile(root, 'T1')
    await f.save({ drawnAt: 1, drawn: drawn('One') })
    await chmod(dir, 0o500)
    await expect(f.save({ drawnAt: 2, drawn: drawn('Two') })).rejects.toThrow()
    expect(f.kept?.drawnAt).toBe(2)
    expect(JSON.parse(await text())).toMatchObject({ drawnAt: 1 })
    expect(await readdir(dir)).toEqual(['board.json'])
  })
})
