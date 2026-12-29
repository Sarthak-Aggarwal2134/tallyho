import { afterEach, describe, expect, it, vi } from 'vitest'
import { takeSingleInstanceLock } from '../../src/main/singleInstance'

/** Electron's part of the lock: one holder per data folder; asking for it again tells the holder. */
function dataFolder() {
  let holder: (() => void) | undefined
  return () => {
    let onSecond = (): void => undefined
    const app = {
      quit: vi.fn(),
      requestSingleInstanceLock: vi.fn(() => {
        if (holder) {
          holder()
          return false
        }
        holder = () => onSecond()
        return true
      }),
      on: vi.fn((_event: 'second-instance', listener: () => void) => void (onSecond = listener))
    }
    return app
  }
}

afterEach(() => vi.restoreAllMocks())

describe('two copies of the app never share a data folder', () => {
  it('the first copy takes the lock; the second quits and brings the first window to the front', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const open = dataFolder()
    const first = open()
    const showFirst = vi.fn()
    expect(takeSingleInstanceLock(first, showFirst)).toBe(true)
    expect(first.quit).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()
    expect(showFirst).not.toHaveBeenCalled()

    const second = open()
    const showSecond = vi.fn()
    expect(takeSingleInstanceLock(second, showSecond)).toBe(false)
    expect(second.quit).toHaveBeenCalledOnce()
    // In a terminal (`npm run dev` beside the open app) this line is all there is to see.
    expect(log.mock.calls).toEqual([['Tallyho is already open; its window was brought to the front.']])
    expect(second.requestSingleInstanceLock).toHaveBeenCalledOnce()
    expect(showFirst).toHaveBeenCalledOnce()
    expect(showSecond).not.toHaveBeenCalled()
  })

  it('a copy with another data folder (a test run) starts beside it', () => {
    expect(takeSingleInstanceLock(dataFolder()(), vi.fn())).toBe(true)
    expect(takeSingleInstanceLock(dataFolder()(), vi.fn())).toBe(true)
  })
})
