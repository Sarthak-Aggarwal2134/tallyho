// What was typed in a window with the whole ticket is there after a restart.
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { KeptReply } from '@shared/pageWords'
import { notKept, openUnsentFile } from '../../src/main/side/unsentFile'
import { UnreadableFileError } from '../../src/main/store/files'

const reply = (text: string): KeptReply => ({ text, place: { channelId: 'C0EXAMPLE1', threadTs: '1766700010.000100' }, since: '1' })
let root: string
const file = (): string => join(root, 'unsent.json')
beforeEach(async () => void (root = await mkdtemp(join(tmpdir(), 'td-unsent-'))))
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

describe('the words of windows that are gone with the app', () => {
  it('are what was typed last, for this user alone, once a quit has waited for them', async () => {
    const onError = vi.fn()
    const f = await openUnsentFile(root, onError)
    expect([f.kept, f.saved()]).toEqual([{}, undefined])
    for (const text of ['D', 'De', 'Dear']) f.save({ A: [reply(text)] })
    await f.saved()
    expect(f.saved()).toBeUndefined()
    expect((await openUnsentFile(root, onError)).kept).toEqual({ A: [reply('Dear')] })
    expect((await stat(file())).mode & 0o077).toBe(0)
    f.save({})
    await f.saved()
    expect((await openUnsentFile(root, onError)).kept).toEqual({})
    expect(onError).not.toHaveBeenCalled()
  })

  it('what is the same is not written again, and nothing is written where there was never a word', async () => {
    const f = await openUnsentFile(root, vi.fn())
    f.save({})
    expect(f.saved()).toBeUndefined()
    await expect(stat(file())).rejects.toThrow()
  })

  it.each([['damaged', '{"replies": '], ['of another form', '{"replies": {"A": [{"text": 7}]}}'], ['naming a path', '{"replies": {"../x": []}}']])('a file that is %s stays as it is', async (_what, text) => {
    await writeFile(file(), text)
    const onError = vi.fn()
    const f = await openUnsentFile(root, onError)
    expect(f.kept).toEqual({})
    expect(onError.mock.calls[0]![0]).toBeInstanceOf(UnreadableFileError)
    f.save({ A: [reply('x')] })
    expect(f.saved()).toBeUndefined()
    expect(await readFile(file(), 'utf8')).toBe(text)
  })

  it('then he is told what that means for what he types from now on', async () => {
    await writeFile(file(), 'x')
    const onError = vi.fn()
    await openUnsentFile(root, onError)
    expect(notKept(onError.mock.calls[0]![0] as UnreadableFileError)).toBe(
      "unsent.json is damaged or from a newer version of the app, so nothing was changed in it. Until it is put right or taken away, an answer for Slack that you type in a ticket's own window and do not send is gone when the app quits."
    )
  })

  it('keeps the fields of a newer version', async () => {
    await writeFile(file(), JSON.stringify({ format: 7, replies: {} }))
    const f = await openUnsentFile(root, vi.fn())
    f.save({ A: [reply('x')] })
    await f.saved()
    expect(JSON.parse(await readFile(file(), 'utf8'))).toMatchObject({ format: 7, replies: { A: [{ text: 'x' }] } })
  })
})
