// Which parts of a view have room, by a stand-in for the layout: each part is so high, and what always stands there shrinks when it must.
import { afterEach, describe, expect, it } from 'vitest'
import { fitIn } from '../../src/renderer/src/dashboard/board/story/useFit'

const ORDER = ['note', 'foot', 'band', 'large', 'last']
afterEach(() => document.body.replaceChildren())

/** `parts`: by their name the height of each. `base`: of what always stands there, for each step of tightness. */
function view(parts: Record<string, number>, base: [number, number, number] = [100, 80, 60], snug = base[0]): HTMLElement {
  const el = document.createElement('div')
  el.className = 'tale-in'
  for (const name of Object.keys(parts)) {
    const part = document.createElement('p')
    part.setAttribute('data-fit', name.replace('!', ''))
    // "!": at an end.
    part.className = name.includes('!') ? 'is-end' : 'part'
    el.append(part)
  }
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => (el.classList.contains('is-cut') ? base[2] : el.classList.contains('is-small') ? base[1] : el.classList.contains('is-snug') ? snug : base[0]) + [...el.children].reduce((n, c, i) => n + (c.classList.contains('is-in') ? Object.values(parts)[i]! : 0), 0) })
  document.body.append(el)
  return el
}
const fit = (el: HTMLElement, height: number): [string, string[]] => {
  const { tight, shown } = fitIn(el, height, ORDER)
  return [tight, [...shown]]
}

describe('what has room', () => {
  const parts = { 'note a': 10, 'note b': 30, 'foot x': 20, 'foot y': 20, 'band z': 50 }

  it('is all of it, or part by part in the order in which it matters, and a later one that fits still comes', () => {
    expect(fit(view(parts), 230)).toEqual(['', ['note a', 'note b', 'foot x', 'foot y', 'band z']])
    expect(fit(view(parts), 229)).toEqual(['', ['note a', 'note b', 'foot x', 'foot y']])
    expect(fit(view(parts), 160)).toEqual(['', ['note a', 'note b', 'foot x']])
    // The second note has no room, but one of the foot has.
    expect(fit(view(parts), 130)).toEqual(['', ['note a', 'foot x']])
    expect(fit(view(parts), 100)).toEqual(['', []])
  })

  it('comes to the ends first', () => {
    expect(fit(view({ 'note a': 20, '!note b': 20 }), 120)).toEqual(['', ['note b']])
  })

  it('is less tight wherever that is enough, and as tight as it goes where nothing is', () => {
    expect(fit(view(parts), 99)).toEqual(['is-small', ['note a']])
    expect(fit(view(parts), 79)).toEqual(['is-small is-cut', ['note a']])
    // And without room even for that, all of it stands there, and the page scrolls.
    expect(fit(view(parts), 10)).toEqual(['is-over', ['note a', 'note b', 'foot x', 'foot y', 'band z']])
    // But no word gets larger where there is no room.
    expect(fit(view({ 'note a': 10, 'large l': 0 }), 10)).toEqual(['is-over', ['note a']])
  })

  it('is as tight as one step more before a part folds, and only when that brings one back', () => {
    // 100, or 90 with the step: the last part has room by it.
    const el = view(parts, [100, 80, 60], 90)
    expect(fit(el, 230)).toEqual(['', ['note a', 'note b', 'foot x', 'foot y', 'band z']])
    expect(fit(el, 220)).toEqual(['is-snug', ['note a', 'note b', 'foot x', 'foot y', 'band z']])
    expect(fit(el, 179)).toEqual(['is-snug', ['note a', 'note b', 'foot x', 'foot y']])
    expect(fit(el, 169)).toEqual(['', ['note a', 'note b', 'foot x']])
    // The last line of the page is no reason for it.
    expect(fit(view({ 'note a': 10, 'last l': 10 }, [100, 80, 60], 90), 115)).toEqual(['', ['note a']])
    // And neither are larger words: they would stand in smaller boxes then.
    expect(fit(view({ 'note a': 10, 'large l': 10 }, [100, 80, 60], 90), 115)).toEqual(['', ['note a']])
  })

  it('is tried once more when all of the others are there: two parts side by side need less than one with the heading of the other below it', () => {
    const el = view({ 'note a': 0, 'foot b': 0 })
    const has = (at: number): boolean => el.children[at]!.classList.contains('is-in')
    Object.defineProperty(el, 'scrollHeight', { get: () => 100 + (has(0) && has(1) ? 50 : has(0) ? 60 : has(1) ? 55 : 10) })
    expect(fit(el, 160)).toEqual(['', ['note a', 'foot b']])
    expect(fit(el, 155)).toEqual(['', ['foot b', 'note a']])
    expect(fit(el, 154)).toEqual(['', []])
  })

  it('is measured without a trace: React has put the classes there, and finds them again', () => {
    const el = view(parts)
    el.className = 'tale-in is-small'
    el.children[2]!.className = 'part is-in'
    const before = el.outerHTML
    fit(el, 130)
    expect(el.outerHTML).toBe(before)
  })
})
