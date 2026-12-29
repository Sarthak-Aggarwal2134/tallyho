import { useLayoutEffect, useRef, type RefObject } from 'react'
import { isWindowHidden } from './endlessMotion'
import { reducesMotion } from './useMediaQuery'

/** With more rows than this on the move at once nobody can follow one, so the list just changes. */
const MAX_ROWS = 12
/** A new row settles in from this far above its place. */
const SETTLE_PX = 8

interface Item {
  id: string
  el: HTMLElement
  /** A ticket's row, not a group's label. */
  isRow: boolean
}

function itemsOf(list: HTMLElement): Item[] {
  return Array.from(list.querySelectorAll<HTMLElement>('[data-row-id], [data-group-id]'), (el) => {
    const row = el.getAttribute('data-row-id')
    return { id: row === null ? `group ${el.getAttribute('data-group-id')}` : `row ${row}`, el, isRow: row !== null }
  })
}

/** Where an element of the list stands, without the glide that may still be taking it there. */
export function restingRect(el: Element): DOMRect {
  const r = el.getBoundingClientRect()
  // A glide is a plain shift: matrix(1, 0, 0, 1, x, y).
  const [x = 0, y = 0] = /^matrix\((.+)\)$/.exec(getComputedStyle(el).transform)?.[1]?.split(',').slice(4).map(Number) ?? []
  return new DOMRect(r.x - x, r.y - y, r.width, r.height)
}

const mayMove = (): boolean =>
  !isWindowHidden() &&
  // Missing in tests.
  typeof Element.prototype.animate === 'function' &&
  !reducesMotion()

interface Place {
  el: HTMLElement
  /** Where it is seen now. */
  rect: DOMRect
  /** Its number in the list, from the top. */
  at: number
  /** It is passing other rows right now. */
  passing: boolean
}
type Places = Map<string, Place>

const placesOf = (list: HTMLElement): Places =>
  new Map(itemsOf(list).map(({ id, el }, at) => [id, { el, rect: el.getBoundingClientRect(), at, passing: el.hasAttribute('data-gliding') }]))

interface Run {
  el: HTMLElement
  was: number
  length: number
  next?: Run
}

/**
 * The rows that kept their order: the longest run of them, so that the others are the few that passed. `rows` are in their
 * new order, `was` is their old place. Of two rows that changed places, the one now below counts as having kept its order.
 */
function keptOrder(rows: ReadonlyArray<{ el: HTMLElement; was: number }>): Set<HTMLElement> {
  const runs: Run[] = []
  let longest: Run | undefined
  for (const { el, was } of rows.toReversed()) {
    let next: Run | undefined
    for (const below of runs) if (below.was > was && below.length > (next?.length ?? 0)) next = below
    const run: Run = { el, was, length: (next?.length ?? 0) + 1, next }
    runs.push(run)
    if (run.length > (longest?.length ?? 0)) longest = run
  }
  const kept = new Set<HTMLElement>()
  for (let run = longest; run; run = run.next) kept.add(run.el)
  return kept
}

/** Starts the glides from the places in `was` to where React has put everything now. Returns what takes each back. */
function glide(list: HTMLElement, was: Places): Array<() => void> {
  // A list that fills for the first time is not news.
  if (was.size === 0) return []
  const box = list.getBoundingClientRect()
  const inSight = (r: DOMRect): boolean =>
    r.bottom > Math.max(box.top, 0) && r.top < Math.min(box.bottom, window.innerHeight) && r.right > Math.max(box.left, 0) && r.left < Math.min(box.right, window.innerWidth)

  const items = itemsOf(list)
  const moves: Array<{ item: Item; dx: number; dy: number; from?: Place }> = []
  for (const item of items) {
    const to = item.el.getBoundingClientRect()
    const from = was.get(item.id)
    if (!from) {
      if (inSight(to)) moves.push({ item, dx: 0, dy: item.isRow ? -SETTLE_PX : 0 })
      continue
    }
    const dx = from.rect.left - to.left
    const dy = from.rect.top - to.top
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 1 || !(inSight(from.rect) || inSight(to))) continue
    moves.push({ item, dx, dy, from })
  }
  if (moves.filter((m) => m.item.isRow).length > MAX_ROWS) return []

  // Each group is a list of its own, so React made a new element for a row that changed group. Among the others, order tells.
  const stayed = items.flatMap(({ id, el, isRow }) => {
    const from = was.get(id)
    return isRow && from?.el === el ? [{ el, was: from.at }] : []
  })
  const kept = keptOrder(stayed)

  // Rows carry text, so they take the snappy spring. Its values are motion.css's; the browser refuses an empty one with an
  // error, which must not reach the list.
  const root = getComputedStyle(document.documentElement)
  const duration = parseFloat(root.getPropertyValue('--spring-snappy-ms')) || 350
  const easing = root.getPropertyValue('--spring-snappy').trim() || 'ease-out'
  return moves.map(({ item: { el, isRow }, dx, dy, from }) => {
    // On its own, so that a second change, which takes the glides back, does not cut it short.
    if (!from) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration, easing: 'ease-out' })
    if (dx === 0 && dy === 0) return () => undefined
    const animation = el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration, easing })
    if (!from || !isRow || (kept.has(el) && !from.passing)) return () => animation.cancel()
    // It passes other rows, or was still passing some when this change came: motion.css makes it a solid card over them, so
    // that no text runs through its own.
    el.setAttribute('data-gliding', '')
    const land = (): void => el.removeAttribute('data-gliding')
    animation.onfinish = land
    return () => {
      land()
      animation.cancel()
    }
  })
}

/**
 * Rows of a list glide to their new places when `order` changes, and new ones fade in. A row that passes others is a card
 * over them. Rows carry `data-row-id`; a group's label carries `data-group-id` and does the same, but is not counted.
 * `order` names both, so that a row that only changes group counts too.
 *
 * React's order stands at once: a glide is a `transform` on top of it, gone when it ends or is taken back, and it holds up
 * no click, no focus and no screen reader. Nothing moves with reduce motion, in a hidden window, or when more than
 * MAX_ROWS rows would be seen moving.
 */
export function useListMotion(ref: RefObject<HTMLElement | null>, order: readonly string[]): void {
  const key = JSON.stringify(order)
  const shown = useRef<string | null>(null)
  const before = useRef<Places | null>(null)

  // Read while rendering, the last moment before React changes the page: a row that changes group is a new element there,
  // and the old one is gone with its place and its glide. Places are as seen on screen, so a row that is gliding goes on
  // from where it is, and one that the browser's scroll anchoring keeps in place does not move.
  if (shown.current !== null && shown.current !== key) before.current = ref.current && mayMove() ? placesOf(ref.current) : null

  useLayoutEffect(() => {
    const was = before.current
    before.current = null
    shown.current = key
    if (!was || !ref.current) return
    const glides = glide(ref.current, was)
    // Runs before the new places are read at the next change, and when the list goes.
    return () => glides.forEach((takeBack) => takeBack())
  }, [ref, key])
}
