// The chat on disk, and what the end of the main session's transcript says about it. Nothing here touches Claude Code's real folder.
import { execFileSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claudeProjectsDir, lastUse, readUse } from '../../src/main/claude/transcript'
import { openSideFile } from '../../src/main/side/sideFiles'
import { UnreadableFileError } from '../../src/main/store/files'

let root: string
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'td-sidefile-')))
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

const turn = { id: 'a', at: 1, question: 'Why?', answer: 'So.', state: 'done' }

describe('side-chat.json', () => {
  const path = (): string => join(root, 'tickets', 'T1', 'side-chat.json')
  const put = async (text: string): Promise<void> => {
    await mkdir(dirname(path()), { recursive: true })
    await writeFile(path(), text)
  }
  const kept = async (): Promise<unknown> => JSON.parse(await readFile(path(), 'utf8'))

  it('is empty at first, and then holds what was said, for this user alone', async () => {
    const f = await openSideFile(root, 'T1')
    expect(f.turns).toEqual([])
    f.turns.push({ ...turn, state: 'answering', doing: 'Reading x' })
    await f.save()
    // What it looks at just now is over with the process.
    expect(await kept()).toEqual({ turns: [{ ...turn, state: 'answering' }] })
    expect((await stat(path())).mode & 0o777).toBe(0o600)
  })

  it('an answer that was running when the app ended reads as stopped, with what came of it', async () => {
    await put(JSON.stringify({ turns: [turn, { ...turn, id: 'b', state: 'waiting' }, { ...turn, id: 'c', answer: 'Half', state: 'answering', doing: 'Reading x' }] }))
    expect((await openSideFile(root, 'T1')).turns).toEqual([turn, { ...turn, id: 'b', state: 'stopped' }, { ...turn, id: 'c', answer: 'Half', state: 'stopped' }])
  })

  it('fields and states of a newer version stay', async () => {
    await put(JSON.stringify({ mood: 'good', turns: [{ ...turn, state: 'resting', stars: 5 }] }))
    const f = await openSideFile(root, 'T1')
    f.turns.push({ ...turn, id: 'b' })
    await f.save()
    expect(await kept()).toEqual({ mood: 'good', turns: [{ ...turn, state: 'resting', stars: 5 }, { ...turn, id: 'b' }] })
  })

  it.each(['{"turns":[', '{"turns":{}}', '[]', '{"turns":[{"id":1}]}'])('one that cannot be used is not opened and not written over: %s', async (text) => {
    await put(text)
    await expect(openSideFile(root, 'T1')).rejects.toBeInstanceOf(UnreadableFileError)
    expect(await readFile(path(), 'utf8')).toBe(text)
  })

  it('a save that fails says so, leaves the old one, and the next one can work', async () => {
    const f = await openSideFile(root, 'T1')
    f.turns.push({ ...turn })
    await f.save()
    await chmod(dirname(path()), 0o500)
    f.turns.push({ ...turn, id: 'b' })
    await expect(f.save()).rejects.toThrow()
    expect(await kept()).toEqual({ turns: [turn] })
    await chmod(dirname(path()), 0o700)
    await f.save()
    expect(await kept()).toEqual({ turns: [turn, { ...turn, id: 'b' }] })
    expect(await readdir(dirname(path()))).toEqual(['side-chat.json'])
  })
})

describe('the end of the main session', () => {
  const S = '11111111-1111-4111-8111-111111111111'
  let projects: string
  let cwd: string
  const folder = (of = cwd): string => join(projects, of.replace(/[^a-zA-Z0-9]/g, '-'))
  const usage = { input_tokens: 5, cache_read_input_tokens: 1000, cache_creation_input_tokens: 200, output_tokens: 30 }
  const said = (over: Record<string, unknown> = {}, message: Record<string, unknown> = {}) => ({ type: 'assistant', isSidechain: false, timestamp: '2026-12-27T10:00:00.000Z', message: { model: 'claude-opus-5-6', usage, ...message }, ...over })
  const write = async (...lines: unknown[]): Promise<void> => {
    await mkdir(folder(), { recursive: true })
    await writeFile(join(folder(), `${S}.jsonl`), lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n')
  }
  const look = (): ReturnType<typeof lastUse> => lastUse(projects, cwd, S)
  const LAST = { tokens: 1235, at: Date.parse('2026-12-27T10:00:00.000Z'), model: 'claude-opus-5-6' }

  beforeEach(async () => {
    projects = join(root, 'projects')
    cwd = join(root, 'repo.x', 'TD_1')
    await mkdir(cwd, { recursive: true })
    await mkdir(projects)
  })

  it('has what it held last, and when', async () => {
    await write(said({}, { usage: { ...usage, cache_read_input_tokens: 1 } }), said(), { type: 'user', message: { content: 'x' } }, 'torn {')
    expect(await look()).toEqual(LAST)
  })

  it('counts neither a helper nor an error in place of an answer', async () => {
    const other = { usage: { ...usage, input_tokens: 9999 } }
    await write(said(), said({ isSidechain: true }, other), said({ isApiErrorMessage: true }, other), said({}, { ...other, model: '<synthetic>' }))
    expect(await look()).toEqual(LAST)
  })

  it('is found by the real path of the folder too', async () => {
    const link = join(root, 'link')
    await symlink(cwd, link)
    await write(said())
    expect(await lastUse(projects, link, S)).toEqual(LAST)
  })

  it('is read from the end alone', async () => {
    await write(said(), { type: 'user', message: { content: 'x'.repeat(2_000_000) } })
    expect(await look()).toBeUndefined()
    await write({ type: 'user', message: { content: 'x'.repeat(2_000_000) } }, said())
    expect(await look()).toEqual(LAST)
  })

  it.each<[string, unknown[]]>([
    ['nothing was answered', [{ type: 'user' }]],
    ['its memory was made shorter after the last answer', [said(), { type: 'system', subtype: 'compact_boundary' }]],
    ['the use is in another form', [said({}, { usage: { input_tokens: 'many' } })]],
    ['the use is nothing', [said({}, { usage: {} })]]
  ])('is not known when %s', async (_name, lines) => {
    await write(...lines)
    expect(await look()).toBeUndefined()
  })

  it("tells a memory that was made shorter from one of which nothing is known: only the first says why there is no number", async () => {
    expect(await readUse(projects, cwd, S)).toBeUndefined()
    await write(said(), { type: 'system', subtype: 'compact_boundary' }, { type: 'user', message: { content: 'x' } })
    expect(await readUse(projects, cwd, S)).toBe('shortened')
    await write(said(), { type: 'system', subtype: 'compact_boundary' }, said())
    expect(await readUse(projects, cwd, S)).toEqual(LAST)
  })

  it('has no time when none can be read', async () => {
    await write(said({ timestamp: 'today' }))
    expect(await look()).toEqual({ tokens: 1235, model: 'claude-opus-5-6' })
  })

  it('is not known without the file, or without a session id', async () => {
    expect(await look()).toBeUndefined()
    await write(said())
    expect(await lastUse(projects, cwd, '../x')).toBeUndefined()
    expect(await lastUse(join(root, 'nothing'), cwd, S)).toBeUndefined()
  })

  it('is read from a plain file in that folder alone: through no link, and without waiting at a pipe', async () => {
    const file = join(folder(), `${S}.jsonl`)
    const outside = join(root, 'outside')
    await mkdir(outside)
    await writeFile(join(outside, `${S}.jsonl`), JSON.stringify(said()))
    await mkdir(folder())
    await symlink(join(outside, `${S}.jsonl`), file)
    expect(await look()).toBeUndefined()
    await rm(file)
    execFileSync('mkfifo', [file])
    expect(await look()).toBeUndefined()
    await rm(folder(), { recursive: true })
    await symlink(outside, folder())
    expect(await look()).toBeUndefined()
  })

  it('is looked for where Claude Code was told to keep it', () => {
    expect(claudeProjectsDir({ CLAUDE_CONFIG_DIR: '/c' })).toBe('/c/projects')
    expect(claudeProjectsDir({})).toMatch(/\/\.claude\/projects$/)
  })
})
