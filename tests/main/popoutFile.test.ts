import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UnreadableFileError } from '../../src/main/store/files'
import { openPopoutFile } from '../../src/main/windows/popoutFile'

let root: string
const file = (): string => join(root, 'popouts.json')
const read = async (): Promise<unknown> => JSON.parse(await readFile(file(), 'utf8'))
beforeEach(async () => void (root = await mkdtemp(join(tmpdir(), 'td-popouts-'))))
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

describe('which windows there were', () => {
  it('is nothing at first, and then what was saved last, for this user alone', async () => {
    const onError = vi.fn()
    const f = await openPopoutFile(root, onError)
    expect(f.kept).toEqual([])
    f.save([{ place: 1, ticketId: 'A', isOnTop: false }])
    f.save([{ place: 1, ticketId: 'A', isOnTop: true }, { place: 2, ticketId: 'B', isOnTop: false }])
    await vi.waitFor(async () => expect((await openPopoutFile(root, onError)).kept).toEqual([{ place: 1, ticketId: 'A', isOnTop: true }, { place: 2, ticketId: 'B', isOnTop: false }]))
    expect((await stat(file())).mode & 0o077).toBe(0)
    expect(onError).not.toHaveBeenCalled()
  })

  it.each([['damaged', '{"windows": ['], ['of another form', '{"windows": [{"place": "left"}]}'], ['naming a path', '{"windows": [{"place": 1, "ticketId": "../../etc"}]}']])('in a file that is %s stays unread, and the file as it is', async (_what, text) => {
    await writeFile(file(), text)
    const onError = vi.fn()
    const f = await openPopoutFile(root, onError)
    expect(f.kept).toEqual([])
    expect(onError.mock.calls[0]![0]).toBeInstanceOf(UnreadableFileError)
    f.save([{ place: 1, ticketId: 'A' }])
    await new Promise((r) => setTimeout(r, 30))
    expect(await readFile(file(), 'utf8')).toBe(text)
  })

  it('has what each window shows, and a size for each face of a place', async () => {
    const f = await openPopoutFile(root, vi.fn())
    expect(f.sizes).toEqual({})
    f.save([{ place: 1, ticketId: 'A', face: 'ticket' }], { 1: { ticket: { width: 1200, height: 800 } } })
    await vi.waitFor(async () => expect(await read()).toEqual({ windows: [{ place: 1, ticketId: 'A', face: 'ticket' }], sizes: { 1: { ticket: { width: 1200, height: 800 } } } }))
    const again = await openPopoutFile(root, vi.fn())
    expect([again.kept, again.sizes]).toEqual([[{ place: 1, ticketId: 'A', face: 'ticket' }], { 1: { ticket: { width: 1200, height: 800 } } }])
    // Back to the terminal alone: nothing is left of the other face, or an older app and this one would disagree.
    again.save([{ place: 1, ticketId: 'A' }], again.sizes)
    await vi.waitFor(async () => expect(JSON.stringify(await read())).not.toContain('"face"'))
    expect(await read()).toMatchObject({ windows: [{ place: 1, ticketId: 'A' }] })
  })

  it('sizes that say nothing are left out, and the windows are read all the same', async () => {
    await writeFile(file(), JSON.stringify({ windows: [{ place: 1, ticketId: 'A' }], sizes: { 1: { ticket: { width: 'wide' } } } }))
    const f = await openPopoutFile(root, vi.fn())
    expect([f.kept, f.sizes]).toEqual([[{ place: 1, ticketId: 'A' }], {}])
  })

  it('an app from before there were faces reads it: the form of a window is the same, with one field more', async () => {
    const f = await openPopoutFile(root, vi.fn())
    f.save([{ place: 1, ticketId: 'A', isOnTop: false, face: 'ticket' }], {})
    await vi.waitFor(async () => expect(await read()).toMatchObject({ windows: [{ place: 1, ticketId: 'A', isOnTop: false }] }))
  })

  it('keeps the fields of a newer version', async () => {
    await writeFile(file(), JSON.stringify({ format: 7, windows: [{ place: 1, ticketId: 'A', colour: 'red' }, { place: 2, ticketId: 'B' }] }))
    const f = await openPopoutFile(root, vi.fn())
    f.save([{ place: 1, ticketId: 'A', isOnTop: true }])
    await vi.waitFor(async () => expect(await read()).toEqual({ format: 7, windows: [{ place: 1, ticketId: 'A', isOnTop: true, colour: 'red' }] }))
  })
})
