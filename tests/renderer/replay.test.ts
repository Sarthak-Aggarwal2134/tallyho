import { describe, expect, it } from 'vitest'
import { createReplay } from '../../src/renderer/src/terminal/replay'

function setup() {
  const out: string[] = []
  return { out, replay: createReplay((s) => out.push(s)) }
}

describe('createReplay', () => {
  it('writes the snapshot, drops buffered chunks it already contains, and writes the rest in order', () => {
    const { out, replay } = setup()
    replay.push('a', 1)
    replay.push('b', 2)
    replay.push('c', 3)
    replay.snapshot('ab', 2)
    expect(out).toEqual(['ab', 'c'])
  })

  it('writes live chunks straight through once ready and ignores stale ones', () => {
    const { out, replay } = setup()
    replay.snapshot('', 5)
    replay.push('old', 5)
    replay.push('new', 6)
    expect(out).toEqual(['new'])
  })

  it('gives the snapshot alone to the one that fills', () => {
    const [out, filled]: string[][] = [[], []]
    const replay = createReplay((s) => out!.push(s), (s) => filled!.push(s))
    replay.push('c', 3)
    replay.snapshot('ab', 2)
    replay.push('d', 4)
    expect([filled, out]).toEqual([['ab'], ['c', 'd']])
  })

  it('flushes everything if the snapshot could not be fetched', () => {
    const { out, replay } = setup()
    replay.push('a', 1)
    replay.fail()
    replay.push('b', 2)
    expect(out).toEqual(['a', 'b'])
  })
})
