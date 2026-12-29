// The comments of the Changes tab in main: kept with each letter, and typed as one draft for a press of the user.
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TEXT_IN_PROMPT } from '@shared/planRequest'
import { allNew, type ReadBody } from '@shared/diff'
import type { CommentInput, ReviewNotes } from '@shared/review'
import { createReviewDesk, type ReviewDesk } from '../../src/main/diff/reviewDesk'
import { createReviewFiles } from '../../src/main/diff/reviewFile'
import type { CommandOutcome } from '../../src/main/sessions/sessionManager'

const ID = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const input = (over: Partial<CommentInput> = {}): CommentInput => ({ id: ID, on: 'ticket', path: 'a.ts', side: 'new', start: 2, end: 2, lines: ['two'], before: 'one', behind: 'three', text: 'Why?', ...over })
const read = async (): Promise<ReadBody> => ({ is: 'lines', hunks: allNew(['zero', 'one', 'two', 'three']) })

let root: string
let desk: ReviewDesk
let told: ReviewNotes[]
let outcome: CommandOutcome
let paste: ReturnType<typeof vi.fn<(id: string, text: string) => CommandOutcome>>
let isRunning: boolean
let hasQuestion: ReturnType<typeof vi.fn<() => Promise<boolean>>>
let clock: number
let copied: string[]
const start = (): void => {
  desk = createReviewDesk({ files: createReviewFiles(root), now: () => clock++, onChanged: (n) => told.push(n), isRunning: () => isRunning, copy: (text) => void copied.push(text), paste, hasQuestion, waitMs: 40, tryMs: 1 })
}
const file = (): Promise<string> => readFile(join(root, 'tickets/t1/review.json'), 'utf8')
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-review-'))
  ;[told, outcome, isRunning, clock, copied] = [[], 'ok', true, 1000, []]
  paste = vi.fn(() => outcome)
  hasQuestion = vi.fn(async () => false)
  start()
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5 })
})

describe('a comment', () => {
  it('is on disk with each letter, is there after a start, and goes with an empty text', async () => {
    for (const text of ['W', 'Wh', 'Why']) expect(await desk.comment('t1', input({ text }))).toEqual({ ok: true })
    expect(await file()).toContain('"Why"')
    start()
    expect((await desk.notes('t1')).comments).toMatchObject([{ id: ID, text: 'Why', start: 2, lines: ['two'] }])
    await desk.comment('t1', input({ text: ' ' }))
    expect((await desk.notes('t1')).comments).toEqual([])
    expect(told.at(-1)).toEqual({ ticketId: 't1', comments: [], texts: {}, reviews: [] })
  })

  it('keeps what a newer version of the app has written beside it', async () => {
    await desk.comment('t1', input())
    const saved = JSON.parse(await file()) as Record<string, unknown>
    await writeFile(join(root, 'tickets/t1/review.json'), JSON.stringify({ ...saved, later: { a: 1 } }))
    start()
    await desk.comment('t1', input({ id: OTHER }))
    expect(JSON.parse(await file())).toMatchObject({ later: { a: 1 } })
  })

  it('that could not be saved is told of all the same', async () => {
    await desk.comment('t1', input())
    await chmod(join(root, 'tickets/t1'), 0o500)
    await expect(desk.comment('t1', input({ text: 'Why not?' }))).rejects.toThrow()
    await chmod(join(root, 'tickets/t1'), 0o700)
    expect(told.at(-1)?.comments[0]?.text).toBe('Why not?')
  })
})

describe('a copy', () => {
  it('is what main has saved, with its place and the words of its lines, and never what the window says', async () => {
    await desk.comment('t1', input())
    expect(await desk.copy('t1', ID)).toEqual({ ok: true })
    expect(copied).toEqual(['a.ts, line 2:\n> two\nWhy?'])
    expect(await desk.copy('t1', OTHER)).toMatchObject({ ok: false })
    expect(copied).toHaveLength(1)
  })
})

describe('into the terminal', () => {
  it('go all that are open on these lines, as one draft, and are not open after that', async () => {
    await desk.comment('t1', input())
    await desk.comment('t1', input({ id: OTHER, on: 'https://github.com/demo/shop/pull/7', text: 'Of another' }))
    expect(await desk.toClaude('t1', 'ticket', read)).toEqual({ ok: true })
    expect(paste).toHaveBeenCalledTimes(1)
    expect(paste.mock.calls[0]![1]).toContain('a.ts, line 3:\n> two\nWhy?')
    expect(paste.mock.calls[0]![1]).not.toContain('Of another')
    expect(paste.mock.calls[0]![1]).not.toMatch(/[\r\n]$/)
    expect(told.at(-1)?.comments.map((c) => c.toClaudeAt !== undefined)).toEqual([true, false])
    expect(await desk.toClaude('t1', 'ticket', read)).toMatchObject({ ok: false })
    expect(paste).toHaveBeenCalledTimes(1)
  })

  it('one that is changed, or asked for again, is open again', async () => {
    await desk.comment('t1', input())
    await desk.toClaude('t1', 'ticket', read)
    await desk.again('t1', ID)
    await desk.toClaude('t1', 'ticket', read)
    await desk.comment('t1', input({ text: 'Why so?' }))
    await desk.toClaude('t1', 'ticket', read)
    expect(paste).toHaveBeenCalledTimes(3)
  })

  it('nothing is typed while a question is open, and the comments stay open', async () => {
    await desk.comment('t1', input())
    hasQuestion.mockResolvedValue(true)
    expect(await desk.toClaude('t1', 'ticket', read)).toEqual({ ok: false, reason: 'Claude Code may have a question open. Answer it in the terminal first.' })
    expect(paste).not.toHaveBeenCalled()
    expect((await desk.notes('t1')).comments[0]).not.toHaveProperty('toClaudeAt')
  })

  it('a session that has just begun is waited for, and a question that comes meanwhile ends that', async () => {
    await desk.comment('t1', input())
    outcome = 'not-ready'
    paste.mockImplementationOnce(() => 'not-ready').mockImplementationOnce(() => 'not-ready').mockImplementationOnce(() => 'ok')
    expect(await desk.toClaude('t1', 'ticket', read)).toEqual({ ok: true })
    expect(paste).toHaveBeenCalledTimes(3)
    await desk.again('t1', ID)
    hasQuestion.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    expect(await desk.toClaude('t1', 'ticket', read)).toMatchObject({ ok: false, reason: expect.stringContaining('question') as string })
    expect(paste).toHaveBeenCalledTimes(4)
  })

  it('and not for ever; nor for one that does not run, or asks whether to trust the folder', async () => {
    await desk.comment('t1', input())
    outcome = 'not-ready'
    expect(await desk.toClaude('t1', 'ticket', read)).toMatchObject({ ok: false, reason: expect.stringContaining('Try again') as string })
    outcome = 'trust-question'
    expect(await desk.toClaude('t1', 'ticket', read)).toMatchObject({ ok: false, reason: expect.stringContaining('trust question') as string })
    isRunning = false
    expect(await desk.toClaude('t1', 'ticket', read)).toMatchObject({ ok: false, reason: expect.stringContaining('Resume') as string })
  })

  it('nor behind a request for a plan that was not sent: the comments stay open, and that is said at once', async () => {
    await desk.comment('t1', input())
    outcome = 'text-in-prompt'
    expect(await desk.toClaude('t1', 'ticket', read)).toEqual({ ok: false, reason: TEXT_IN_PROMPT })
    expect(paste).toHaveBeenCalledTimes(1)
    expect((await desk.notes('t1')).comments[0]).not.toHaveProperty('toClaudeAt')
  })

  it('a second press while the first is on its way types nothing twice, and a letter that comes meanwhile goes along', async () => {
    await desk.comment('t1', input())
    let isReady = false
    paste.mockImplementation(() => (isReady ? 'ok' : 'not-ready'))
    const first = desk.toClaude('t1', 'ticket', read)
    expect(await desk.toClaude('t1', 'ticket', read)).toMatchObject({ ok: false })
    await desk.comment('t1', input({ text: 'Why now?' }))
    isReady = true
    expect(await first).toEqual({ ok: true })
    expect(paste.mock.calls.at(-1)![1]).toContain('Why now?')
  })

  it('go with the name that their file has now, and are looked for there', async () => {
    await desk.comment('t1', input({ path: 'old.ts' }))
    const asked: string[] = []
    expect(await desk.toClaude('t1', 'ticket', (path) => (asked.push(path), read()), (path) => (path === 'old.ts' ? 'new.ts' : path))).toEqual({ ok: true })
    expect(asked).toEqual(['new.ts'])
    expect(paste.mock.calls[0]![1]).toContain('new.ts, line 3:\n> two\nWhy?')
  })

  it('a file that cannot be read keeps no comment back', async () => {
    await desk.comment('t1', input())
    expect(await desk.toClaude('t1', 'ticket', () => Promise.reject(new Error('git is gone')))).toEqual({ ok: true })
    expect(paste.mock.calls[0]![1]).toContain('a.ts, line 2:\n> two')
  })
})
