import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFileCheck, FILE_CHECK_LIMIT_MS } from '../../src/main/sessions/droppedFiles'

describe('on disk', () => {
  let root: string
  beforeEach(async () => void (root = await mkdtemp(join(tmpdir(), 'td-drop-'))))
  afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

  it('finds files and folders, and says when any one of them is gone', async () => {
    const check = createFileCheck()
    const [file, folder] = [join(root, 'a.txt'), join(root, 'b')]
    await writeFile(file, 'x')
    await mkdir(folder)
    expect(await check([file, folder])).toBe('there')
    expect(await check([file, join(root, 'gone'), folder])).toBe('missing')
    expect(await check([`${file}\0`])).toBe('missing')
  })
})

describe('on a volume that does not answer', () => {
  /** Looks that end only when the test says so. */
  function stalled() {
    const asked: string[] = []
    const free: Array<() => void> = []
    const look = (path: string): Promise<void> => {
      asked.push(path)
      return path.startsWith('/slow') ? new Promise((r) => free.push(r)) : Promise.resolve()
    }
    return { asked, free, look }
  }
  const settled = async (p: Promise<unknown>): Promise<unknown> => {
    await vi.advanceTimersByTimeAsync(0)
    return Promise.race([p, Promise.resolve('waiting')])
  }
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('gives up after 3 seconds, counted from the drop, however many files there are', async () => {
    expect(FILE_CHECK_LIMIT_MS).toBe(3000)
    const { look } = stalled()
    const answer = createFileCheck(look)(['/slow/1', '/slow/2', '/slow/3'])
    await vi.advanceTimersByTimeAsync(2999)
    expect(await settled(answer)).toBe('waiting')
    await vi.advanceTimersByTimeAsync(1)
    expect(await answer).toBe('unreachable')
  })

  it('looks at two files at once at most, in all drops together: each one that hangs holds a thread that the app needs', async () => {
    const { asked, free, look } = stalled()
    const check = createFileCheck(look)
    const first = check(['/slow/1', '/slow/2', '/slow/3'])
    await vi.advanceTimersByTimeAsync(2000)
    const second = check(['/fast/1', '/fast/2'])
    await vi.advanceTimersByTimeAsync(1000)
    expect(await first).toBe('unreachable')
    expect(asked).toEqual(['/slow/1', '/slow/2'])
    // One answers after all: what was given up is not looked at any more, and the next drop goes on.
    free[0]?.()
    expect(await settled(second)).toBe('there')
    expect(asked).toEqual(['/slow/1', '/slow/2', '/fast/1', '/fast/2'])
  })
})
