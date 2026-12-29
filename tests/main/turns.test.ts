import { expect, it } from 'vitest'
import { createTurns } from '../../src/main/diff/turns'

it('so many at once, those in a hurry before all that wait, and one that fails keeps nobody back', async () => {
  const turn = createTurns(2)
  const [order, ends]: [string[], Array<() => void>] = [[], []]
  let [now, most] = [0, 0]
  const work = (name: string) => async (): Promise<string> => {
    order.push(name)
    most = Math.max(most, ++now)
    await new Promise<void>((r) => ends.push(r))
    now--
    if (name === 'b') throw new Error('no')
    return name
  }
  const all = [turn(work('a')), turn(work('b')), turn(work('c')), turn(work('d')), turn(work('open'), true)]
  const settled = Promise.allSettled(all)
  for (let i = 0; i < all.length; i++) {
    await new Promise((r) => setTimeout(r))
    ends[i]!()
  }
  expect((await settled).map((r) => (r.status === 'fulfilled' ? r.value : 'failed'))).toEqual(['a', 'failed', 'c', 'd', 'open'])
  expect(order).toEqual(['a', 'b', 'open', 'c', 'd'])
  expect(most).toBe(2)
})
