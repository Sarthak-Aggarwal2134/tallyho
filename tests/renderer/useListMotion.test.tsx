import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import type { Ticket } from '@shared/ticket'
import { useUi } from '../../src/renderer/src/store'
import { TicketList } from '../../src/renderer/src/tickets/TicketList'
import { useListMotion } from '../../src/renderer/src/util/useListMotion'

const ROW = 50
const HEAD = 30
const ITEMS = '[data-row-id], [data-group-id]'

interface Played {
  id: string
  el: Element
  frames: Keyframe[]
  options: KeyframeAnimationOptions
  cancelled: boolean
  finished: boolean
  /** The browser's event at the end of a glide that nothing took back. */
  finish(): void
}

let played: Played[] = []
/** What the hook did, in order. */
let log: string[] = []
/** How far every running glide has come: 0 has just started, 0.5 is half way. */
let progress = 0
let listHeight = 700
let scrolled = 0
let visibility: DocumentVisibilityState = 'visible'

const idOf = (el: Element): string => el.getAttribute('data-row-id') ?? `# ${el.getAttribute('data-group-id')}`
const offsetOf = (frame: Keyframe | undefined): [number, number] => {
  const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(String(frame?.transform))
  return [Number(m?.[1] ?? 0), Number(m?.[2] ?? 0)]
}

/** Rows of 50 px and group labels of 30 px, one under the other in page order, as moved by the glides on them now. */
function fakeRect(this: Element): DOMRect {
  const list = document.querySelector('.ticket-groups')
  if (this === list) return new DOMRect(0, 0, 232, listHeight)
  const items = [...document.querySelectorAll(ITEMS)]
  const at = items.indexOf(this)
  if (at < 0) return new DOMRect()
  log.push(`read ${idOf(this)}`)
  const height = (el: Element): number => (el.hasAttribute('data-row-id') ? ROW : HEAD)
  const top = items.slice(0, at).reduce((sum, el) => sum + height(el), -scrolled)
  const running = played.filter((p) => p.el === this && !p.cancelled && !p.finished).map((p) => offsetOf(p.frames[0]))
  const [dx, dy] = running.reduce(([x, y], [ox, oy]) => [x + ox * (1 - progress), y + oy * (1 - progress)], [0, 0])
  return new DOMRect(dx, top + dy, 232, height(this))
}

function fakeAnimate(this: Element, frames: Keyframe[], options: KeyframeAnimationOptions): Animation {
  const animation = { onfinish: null as (() => void) | null, cancel: () => void (p.cancelled = true) }
  const finish = (): void => {
    p.finished = true
    animation.onfinish?.()
  }
  const p: Played = { id: idOf(this), el: this, frames, options, cancelled: false, finished: false, finish }
  played.push(p)
  log.push(`animate ${p.id}`)
  return animation as unknown as Animation
}

const reduceMotion = (on: boolean): void => {
  window.matchMedia = ((query: string) => ({ matches: on && query.includes('prefers-reduced-motion: reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
}

beforeEach(() => {
  played = []
  log = []
  progress = 0
  listHeight = 700
  scrolled = 0
  visibility = 'visible'
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(fakeRect)
  Element.prototype.animate = fakeAnimate as unknown as Element['animate']
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
  document.documentElement.style.setProperty('--spring-snappy', 'linear(0, 0.5, 1)')
  document.documentElement.style.setProperty('--spring-snappy-ms', '350ms')
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  Reflect.deleteProperty(Element.prototype, 'animate')
  Reflect.deleteProperty(document, 'visibilityState')
  Reflect.deleteProperty(window, 'matchMedia')
  document.documentElement.removeAttribute('style')
})

type Groups = Record<string, string[]>

/** Groups as TicketList draws them: each its own list, so a row that changes group is a new element. */
function List({ groups, onPick }: { groups: Groups; onPick?(id: string): void }) {
  const ref = useRef<HTMLDivElement>(null)
  useListMotion(ref, Object.entries(groups).flatMap(([g, ids]) => [g, ...ids]))
  return (
    <div ref={ref} className="ticket-groups">
      {Object.entries(groups).map(([g, ids]) => (
        <section key={g}>
          <h3 data-group-id={g}>{g}</h3>
          <ul>
            {ids.map((id) => (
              <li key={id} data-row-id={id}>
                <button type="button" onClick={() => onPick?.(id)}>
                  {id}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

/** Each moved item with the offset it starts from: "b 0,-80". */
const glides = (): string[] => played.filter((p) => 'transform' in (p.frames[0] ?? {})).map((p) => `${p.id} ${offsetOf(p.frames[0]).join()}`)
const fades = (): string[] => played.filter((p) => 'opacity' in (p.frames[0] ?? {})).map((p) => p.id)
const names = (n: number, prefix = 'r'): string[] => Array.from({ length: n }, (_, i) => `${prefix}${i}`)

describe('useListMotion', () => {
  it('a row that changes group glides from its old place, by transform, and nothing stays on it', () => {
    const { rerender } = render(<List groups={{ 'Needs you': ['a'], Working: ['b', 'c'] }} />)
    expect(played).toEqual([])
    const old = document.querySelector('[data-row-id="c"]')
    // Labels at 0 and 80; a 30, b 110, c 160. After: c under a at 80, the Working label at 130, b at 160.
    rerender(<List groups={{ 'Needs you': ['a', 'c'], Working: ['b'] }} />)
    expect(glides()).toEqual(['c 0,80', '# Working 0,-50', 'b 0,-50'])
    const c = played[0]
    expect(c?.el).toBe(document.querySelector('[data-row-id="c"]'))
    expect(c?.el).not.toBe(old)
    expect(c?.frames.at(-1)).toEqual({ transform: 'none' })
    // The spring of motion.css, once, with nothing held before or after it.
    expect(c?.options).toEqual({ duration: 350, easing: 'linear(0, 0.5, 1)' })
    expect(c?.el.getAttribute('style')).toBeNull()
    expect(fades()).toEqual([])
  })

  /** The rows that pass over the others as a raised card. */
  const lifted = (): string[] => [...document.querySelectorAll('[data-gliding]')].map(idOf)

  it('a row that changes group passes over the others as a raised card, until it arrives', () => {
    const { rerender } = render(<List groups={{ A: ['a'], B: ['b', 'c'] }} />)
    rerender(<List groups={{ A: ['a', 'c'], B: ['b'] }} />)
    // b and the label only make room.
    expect(lifted()).toEqual(['c'])
    played.forEach((p) => p.finish())
    expect(lifted()).toEqual([])

    rerender(<List groups={{ A: ['a'], B: ['b', 'c'] }} />)
    expect(lifted()).toEqual(['c'])
  })

  it('a row that is still on its way stays a card when another change comes, and lands from there', () => {
    const { rerender } = render(<List groups={{ A: ['a'], B: ['b', 'c'], C: ['d', 'e'] }} />)
    rerender(<List groups={{ A: ['a', 'd'], B: ['b', 'c'], C: ['e'] }} />)
    expect(lifted()).toEqual(['d'])
    progress = 0.5
    // Mid-way, c goes up too. d only makes room for it, but is still over the rows between.
    rerender(<List groups={{ A: ['c', 'a', 'd'], B: ['b'], C: ['e'] }} />)
    expect(lifted()).toEqual(['c', 'd'])
    played.filter((p) => !p.cancelled).forEach((p) => p.finish())
    expect(lifted()).toEqual([])
    // Once it has landed, it is a row like the others.
    rerender(<List groups={{ A: ['b', 'c', 'a', 'd'], B: [], C: ['e'] }} />)
    expect(lifted()).toEqual(['b'])
  })

  it('a row that moves within its group is a card too, and the rows it passes are not', () => {
    const { rerender } = render(<List groups={{ A: ['x'], B: ['a', 'b', 'c', 'd'] }} />)
    const land = (): void => played.forEach((p) => p.finish())
    const moved = (b: string[]): string[] => {
      rerender(<List groups={{ A: ['x'], B: b }} />)
      const cards = lifted()
      land()
      return cards
    }
    expect(moved(['d', 'a', 'b', 'c'])).toEqual(['d'])
    // Down again: a start that failed gives the ticket its old time back.
    expect(moved(['a', 'b', 'c', 'd'])).toEqual(['d'])
    expect(moved(['c', 'd', 'a', 'b'])).toEqual(['c', 'd'])
    // Two neighbours change places: the one that goes up.
    expect(moved(['c', 'a', 'd', 'b'])).toEqual(['a'])
    // Rows that only make room pass nobody.
    expect(moved(['c', 'a', 'b'])).toEqual([])
  })

  it('a new row fades and settles in; the rows it pushes down glide', () => {
    const { rerender } = render(<List groups={{ Working: ['a', 'b'] }} />)
    rerender(<List groups={{ Working: ['new', 'a', 'b'] }} />)
    expect(fades()).toEqual(['new'])
    expect(glides()).toEqual(['new 0,-8', 'a 0,-50', 'b 0,-50'])
  })

  it('a group label that appears fades in on its place, where the label it pushes away still is', () => {
    const { rerender } = render(<List groups={{ Working: ['a', 'b'] }} />)
    rerender(<List groups={{ 'Needs you': ['b'], Working: ['a'] }} />)
    // b was at 80 and is at 30; the Working label and a make room for the new group.
    expect(glides()).toEqual(['b 0,50', '# Working 0,-80', 'a 0,-80'])
    expect(fades()).toEqual(['# Needs you'])
  })

  it('a list that was empty, and the first one, are simply there', () => {
    const { rerender } = render(<List groups={{}} />)
    rerender(<List groups={{ Working: ['a', 'b'] }} />)
    expect(played).toEqual([])
  })

  it('the same order in a new array moves nothing and measures nothing', () => {
    const { rerender } = render(<List groups={{ Working: ['a', 'b'] }} />)
    log = []
    rerender(<List groups={{ Working: ['a', 'b'] }} />)
    expect(log).toEqual([])
  })

  it('12 rows still glide, 13 do not', () => {
    const twelve = names(12)
    const { rerender } = render(<List groups={{ Working: twelve }} />)
    rerender(<List groups={{ Working: [...twelve].reverse() }} />)
    expect(glides()).toHaveLength(12)

    cleanup()
    played = []
    const thirteen = names(13)
    const again = render(<List groups={{ Working: thirteen }} />)
    again.rerender(<List groups={{ Working: ['last', ...thirteen.slice(0, 12)] }} />)
    expect(played).toEqual([])
  })

  it('rows that nobody sees move are neither animated nor counted', () => {
    // A long list in a small window: its label and 5 rows are in sight.
    listHeight = 280
    const many = names(40)
    const { rerender } = render(<List groups={{ Working: ['a'], Other: many }} />)
    rerender(<List groups={{ Working: [], Other: ['a', ...many] }} />)
    expect(glides()).toEqual(['# Other 0,50', 'a 0,-30'])
    played = []
    rerender(<List groups={{ Working: ['r39'], Other: ['a', ...many.slice(0, 39)] }} />)
    // r39 comes from far below into sight, and r3 is seen leaving it. The other 35 pushed down were never in sight.
    expect(glides()).toEqual(['r39 0,2030', '# Other 0,-50', 'a 0,-50', 'r0 0,-50', 'r1 0,-50', 'r2 0,-50', 'r3 0,-50'])
  })

  it('a row that stays where it is on screen does not move, although the list grew above it', () => {
    scrolled = 200
    listHeight = 200
    const { rerender } = render(<List groups={{ Working: names(12) }} />)
    // The browser keeps what is on screen in place: it scrolls by the height of the new row while React puts it in.
    const insert = Element.prototype.insertBefore
    vi.spyOn(Element.prototype, 'insertBefore').mockImplementation(function (this: Element, node, child) {
      if (node instanceof Element && node.getAttribute('data-row-id') === 'new') scrolled += ROW
      return insert.call(this, node, child) as typeof node
    })
    rerender(<List groups={{ Working: ['new', ...names(12)] }} />)
    expect(scrolled).toBe(250)
    expect(played).toEqual([])
  })

  it('reads every place before it moves anything', () => {
    const { rerender } = render(<List groups={{ 'Needs you': ['a'], Working: ['b', 'c'] }} />)
    log = []
    rerender(<List groups={{ 'Needs you': ['c', 'a'], Working: ['b'] }} />)
    const kinds = log.map((l) => l.split(' ')[0])
    expect(kinds).toContain('animate')
    expect(kinds.lastIndexOf('read')).toBeLessThan(kinds.indexOf('animate'))
  })

  it('a second change mid-way starts from where the row is now', () => {
    const { rerender } = render(<List groups={{ A: ['a', 'b'], B: ['c'] }} />)
    // c from 160 to 30.
    rerender(<List groups={{ A: ['c', 'a', 'b'], B: [] }} />)
    expect(glides()[0]).toBe('c 0,130')
    const first = [...played]
    played = [...first]
    progress = 0.5
    // c is seen at 95 now, and goes back to 160: a new element in another list.
    rerender(<List groups={{ A: ['a', 'b'], B: ['c'] }} />)
    expect(first.every((p) => p.cancelled)).toBe(true)
    const second = played.slice(first.length).map((p) => `${p.id} ${offsetOf(p.frames[0]).join()}`)
    // a was half way from 30 to 80, and goes back up from 55.
    expect(second).toEqual(['a 0,25', 'b 0,25', '# B 0,25', 'c 0,-65'])
  })

  it('moves nothing, and measures nothing, with reduce motion or in a hidden window', () => {
    for (const hush of [() => reduceMotion(true), () => void (visibility = 'hidden')]) {
      reduceMotion(false)
      visibility = 'visible'
      const { rerender, unmount } = render(<List groups={{ A: ['a'], B: ['b'] }} />)
      hush()
      log = []
      rerender(<List groups={{ A: ['b', 'a', 'new'], B: [] }} />)
      expect(log).toEqual([])
      expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['b', 'a', 'new'])
      unmount()
    }
  })

  it('the final order, clicks and focus never wait for a glide', () => {
    const onPick = vi.fn()
    const { rerender } = render(<List groups={{ A: ['a', 'b', 'c'] }} onPick={onPick} />)
    const b = screen.getByRole('button', { name: 'b' })
    b.focus()
    rerender(<List groups={{ A: ['b', 'c', 'a'] }} onPick={onPick} />)
    expect(glides()).not.toEqual([])
    expect(screen.getAllByRole('button').map((x) => x.textContent)).toEqual(['b', 'c', 'a'])
    expect(document.activeElement).toBe(b)
    fireEvent.click(screen.getByRole('button', { name: 'c' }))
    expect(onPick).toHaveBeenCalledWith('c')
  })

  it('takes its glides back when the list goes', () => {
    const { rerender, unmount } = render(<List groups={{ A: ['a', 'b'] }} />)
    rerender(<List groups={{ A: ['b', 'a'] }} />)
    unmount()
    expect(played).toHaveLength(2)
    expect(played.every((p) => p.cancelled)).toBe(true)
  })
})

describe('the ticket list', () => {
  const ticket = (id: string, updatedAt: number): Ticket => ({ id, source: 'manual', key: id.toUpperCase(), title: `Title ${id}`, createdAt: 1, updatedAt, done: false })
  const prompt: TdEvent = { kind: 'prompt', at: 1, sessionId: 's', text: 'x', fromHelper: false }

  it('a ticket that starts working glides to its group, and the chosen row is scrolled to before that', () => {
    useUi.setState(useUi.getInitialState(), true)
    Element.prototype.scrollIntoView = function (this: Element) {
      log.push(`scroll ${idOf(this)}`)
    }
    try {
      useUi.getState().setTickets([ticket('a', 3), ticket('b', 2), ticket('c', 1)])
      useUi.getState().select('c')
      render(<TicketList onNew={() => undefined} />)
      expect(played).toEqual([])
      log = []
      act(() => useUi.getState().setEvents('c', [prompt]))
      // Before: the label at 0, a 30, b 80, c 130. After: c at 30 under Working, then the label at 80, a 110, b 160.
      expect(glides()).toEqual(['c 0,100', '# other 0,-80', 'a 0,-80', 'b 0,-80'])
      expect(log.indexOf('scroll c')).toBeGreaterThan(-1)
      expect(log.indexOf('scroll c')).toBeLessThan(log.findIndex((l) => l.startsWith('animate')))
    } finally {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    }
  })
})
