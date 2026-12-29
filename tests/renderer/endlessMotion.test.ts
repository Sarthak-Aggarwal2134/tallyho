import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { watchEndlessMotion } from '../../src/renderer/src/util/endlessMotion'

let observed: Element[] = []
let report: (target: Element, isIntersecting: boolean) => void = () => undefined

class FakeIntersectionObserver {
  constructor(callback: IntersectionObserverCallback) {
    report = (target, isIntersecting) => callback([{ target, isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
  }
  observe(target: Element): void {
    observed.push(target)
  }
}

let visibility: DocumentVisibilityState = 'visible'
function setVisibility(next: DocumentVisibilityState): void {
  visibility = next
  document.dispatchEvent(new Event('visibilitychange'))
}

/** An element whose `name` animation starts, as the browser reports it: on the element, also for its ::after. */
function start(name: string, iterations: number): HTMLElement {
  const el = document.createElement('span')
  el.getAnimations = (options) => {
    // The ring is the element's ::after, which only a subtree query returns.
    if (!options?.subtree) return []
    return [{ animationName: name, effect: { getComputedTiming: () => ({ iterations }) } } as unknown as Animation]
  }
  document.body.append(el)
  el.dispatchEvent(Object.assign(new Event('animationstart', { bubbles: true }), { animationName: name, pseudoElement: '::after' }))
  return el
}

const windowMarked = (): boolean => document.documentElement.hasAttribute('data-window-hidden')

beforeAll(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
  visibility = 'hidden'
  watchEndlessMotion()
})
beforeEach(() => {
  observed = []
})
afterEach(() => {
  document.body.innerHTML = ''
})

describe('watchEndlessMotion', () => {
  it('marks the page while the window is hidden, also when it starts hidden', () => {
    expect(windowMarked()).toBe(true)
    setVisibility('visible')
    expect(windowMarked()).toBe(false)
    setVisibility('hidden')
    expect(windowMarked()).toBe(true)
    setVisibility('visible')
  })

  it('marks an element with an endless animation while it is out of sight', () => {
    const dot = start('live-pulse', Infinity)
    expect(observed).toEqual([dot])
    report(dot, true)
    expect(dot.hasAttribute('data-offscreen')).toBe(false)
    report(dot, false)
    expect(dot.hasAttribute('data-offscreen')).toBe(true)
    report(dot, true)
    expect(dot.hasAttribute('data-offscreen')).toBe(false)
  })

  it('leaves animations that end by themselves alone', () => {
    start('open-in', 1)
    expect(observed).toEqual([])
  })
})
