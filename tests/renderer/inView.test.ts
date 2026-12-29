import { afterEach, describe, expect, it, vi } from 'vitest'
import { bringIn, pageOf, shareInView } from '../../src/renderer/src/dashboard/change/inView'

/** An element from `top` to `bottom`, in px of the window. */
const from = (top: number, bottom: number): HTMLElement => {
  const el = document.createElement('div')
  el.getBoundingClientRect = () => new DOMRect(0, top, 100, bottom - top)
  return el
}
afterEach(() => vi.unstubAllGlobals())

describe('how much of it is in view', () => {
  const page = from(100, 400)

  it('is the part between the edges of the page', () => {
    expect([from(100, 200), from(350, 450), from(400, 500), from(0, 100)].map((el) => shareInView(el, page, null))).toEqual([1, 0.5, 0, 0])
  })

  it('counts what the page can show of something higher', () => {
    expect([from(100, 1000), from(250, 1000), from(-500, 1000)].map((el) => shareInView(el, page, null))).toEqual([1, 0.5, 1])
  })

  it('leaves out what lies under the caption that stays at the top', () => {
    const bar = from(100, 150)
    expect([from(100, 200), from(150, 250), from(150, 1000)].map((el) => shareInView(el, page, bar))).toEqual([0.5, 1, 1])
  })

  it('ends with the window, however far the page goes', () => {
    vi.stubGlobal('innerHeight', 200)
    expect(shareInView(from(150, 250), page, null)).toBe(0.5)
  })

  it('has nothing to say of what has no height, and is none where there is no room', () => {
    expect([shareInView(from(0, 0), page, null), shareInView(from(100, 200), from(100, 100), null)]).toEqual([1, 0])
  })
})

describe('bringing it in', () => {
  const page = from(100, 400)
  const bar = from(100, 150)
  const by = (el: HTMLElement): unknown => {
    page.scrollBy = vi.fn()
    bringIn(el, page, bar)
    return vi.mocked(page.scrollBy).mock.calls[0]?.[0]
  }

  it('scrolls no more than it takes, and to its beginning when it is higher than the page', () => {
    expect(by(from(150, 300))).toBeUndefined()
    expect(by(from(350, 450))).toEqual({ top: 62, behavior: 'smooth' })
    expect(by(from(0, 50))).toEqual({ top: -162, behavior: 'smooth' })
    expect(by(from(300, 900))).toEqual({ top: 138, behavior: 'smooth' })
  })

  it('jumps with less motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    expect(by(from(350, 450))).toEqual({ top: 62, behavior: 'instant' })
  })
})

it('a bar that stays at the bottom covers nothing that is brought in', () => {
  const [page, bar] = [from(100, 400), from(340, 390)]
  const by = (el: HTMLElement): unknown => {
    page.scrollBy = vi.fn()
    bringIn(el, page, bar, 'below')
    return vi.mocked(page.scrollBy).mock.calls[0]?.[0]
  }
  expect(by(from(120, 320))).toBeUndefined()
  // With room for the pointer that hangs out of it.
  expect(by(from(300, 380))).toEqual({ top: 72, behavior: 'smooth' })
  expect(by(from(60, 160))).toEqual({ top: -52, behavior: 'smooth' })
  // Higher than the room: its beginning.
  expect(by(from(200, 700))).toEqual({ top: 88, behavior: 'smooth' })
})

it('finds the page that scrolls, else the whole one', () => {
  const [outer, inner, el] = [document.createElement('div'), document.createElement('div'), document.createElement('p')]
  outer.style.overflowY = 'auto'
  document.body.append(outer)
  outer.append(inner)
  inner.append(el)
  expect(pageOf(el)).toBe(outer)
  outer.style.overflowY = 'visible'
  expect(pageOf(el)).toBe(document.documentElement)
})
