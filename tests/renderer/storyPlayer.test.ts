import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Cue } from '@shared/storyScene'
import { AT_REST, createPlayer, holdTime, litAt, type Player, type PlayerState } from '../../src/renderer/src/dashboard/change/storyPlayer'

const cues: Cue[] = [
  { part: 'before', step: 'both-0', say: 'It fails.' },
  { part: 'before', step: 'before-0', say: 'It stops.' },
  { part: 'now', say: 'Again.' },
  { part: 'now', step: 'after-0', say: 'It goes on.' },
  { part: 'places', place: 0, say: 'A: safe.' },
  { part: 'places', isRest: true, say: 'And more.' }
]

let states: PlayerState[]
let player: Player
const now = (): PlayerState => states.at(-1)!
beforeEach(() => {
  vi.useFakeTimers()
  states = []
  player = createPlayer((s) => states.push(s))
})
afterEach(() => vi.useRealTimers())

describe('the player', () => {
  it('goes from moment to moment, on the way and there, and rests at the end with no clock left', () => {
    player.play(() => cues)
    expect(now()).toEqual({ ...AT_REST, cue: 0, isTravelling: true })
    vi.advanceTimersByTime(750)
    expect(now()).toEqual({ ...AT_REST, cue: 0, isTravelling: false })
    vi.advanceTimersByTime(1500)
    expect(now()).toEqual({ ...AT_REST, cue: 1, isTravelling: true })
    vi.runAllTimers()
    // What only says something has no way to go.
    expect(states).toContainEqual({ ...AT_REST, cue: 2, isTravelling: false })
    expect(states).not.toContainEqual({ ...AT_REST, cue: 2, isTravelling: true })
    expect(now()).toEqual(AT_REST)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('begins at a part, and a new play takes the place of the one that runs', () => {
    player.play(() => cues)
    player.play(() => cues, { part: 'places' })
    expect(now()).toEqual({ ...AT_REST, cue: 4, isTravelling: true })
    expect(vi.getTimerCount()).toBe(1)
  })

  it('waits without a clock, and goes on from where it was, on the way and there', () => {
    player.play(() => cues)
    vi.advanceTimersByTime(300)
    player.wait()
    expect(now()).toEqual({ cue: 0, isTravelling: true, isWaiting: true })
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(60_000)
    player.goOn()
    expect(now()).toEqual({ cue: 0, isTravelling: true, isWaiting: false })
    vi.advanceTimersByTime(449)
    expect(now().isTravelling).toBe(true)
    vi.advanceTimersByTime(1)
    expect(now()).toEqual({ ...AT_REST, cue: 0 })
    vi.advanceTimersByTime(1000)
    player.wait()
    player.wait()
    player.goOn()
    player.goOn()
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(499)
    expect(now().cue).toBe(0)
    vi.advanceTimersByTime(1)
    expect(now().cue).toBe(1)
  })

  it('has nothing to wait for or to go on with at rest', () => {
    player.wait()
    player.goOn()
    expect([states, vi.getTimerCount()]).toEqual([[], 0])
  })

  it('tells of its end when it ran to it, and not when it was stopped or begun anew', () => {
    const ended = vi.fn()
    player = createPlayer((s) => states.push(s), ended)
    player.play(() => cues)
    player.stop()
    player.play(() => cues)
    player.play(() => cues)
    expect(ended).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(ended).toHaveBeenCalledTimes(1)
  })

  it('takes words that came meanwhile, without beginning anew', () => {
    let latest = cues
    player.play(() => latest)
    vi.advanceTimersByTime(750)
    latest = cues.slice(0, 2)
    vi.advanceTimersByTime(1500)
    expect(now().cue).toBe(1)
    vi.advanceTimersByTime(750 + 1500)
    expect(now()).toEqual(AT_REST)
  })

  it('stops at once', () => {
    player.play(() => cues)
    player.stop()
    expect(now()).toEqual(AT_REST)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('steps through without any way when the user wants less motion', () => {
    player.play(() => cues, { isCalm: true })
    vi.runAllTimers()
    expect(states.some((s) => s.isTravelling)).toBe(false)
    expect(states.map((s) => s.cue)).toEqual([0, 1, 2, 3, 4, 5, null])
  })

  it('rests at once with nothing to play', () => {
    player.play(() => [])
    expect(states).toEqual([AT_REST])
  })

  it('leaves time to read a long caption, and not for ever', () => {
    expect(holdTime({ part: 'now', say: 'x'.repeat(100) })).toBe(4800)
    expect(holdTime({ part: 'now', say: 'x'.repeat(400) })).toBe(6000)
  })
})

describe('what is lit', () => {
  it('is all that came before, and the step itself once the dot is there', () => {
    expect([...litAt(cues, { cue: 1, isTravelling: true })!.steps]).toEqual(['both-0'])
    expect([...litAt(cues, { cue: 1, isTravelling: false })!.steps]).toEqual(['both-0', 'before-0'])
  })

  it('has the places one by one, and those without a moment of their own together', () => {
    const at = (cue: number): boolean[] => [0, 1, 7].map((i) => litAt(cues, { cue, isTravelling: false })!.hasPlace(i))
    expect([at(3), at(4), at(5)]).toEqual([[false, false, false], [true, false, false], [true, true, true]])
  })

  it('is everything at rest', () => {
    expect(litAt(cues, AT_REST)).toBeNull()
  })
})
