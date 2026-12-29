// The onboarding tour's card and spotlight (spec §5.12). One fixed layer over the window: a scrim with a cut-out around
// the step's element, an accent ring round it, and the card beside it. When the element is not on screen (no ticket
// yet, a folded terminal, Flip's other face) or the window is phone-width, the card is centred with a picture instead: a large one in the tour.
// It only points: it never selects, unfolds, switches or saves anything but `onboarding.tourSeen`. It may scroll Settings, the one page
// that is longer than the window, to the place it points at.
// It does not listen to the store: it watches the page, and looks again only when its element can have moved.
import { memo, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { openerNow } from '../shell/Toast'
import { usePhone } from '../shell/usePhone'
import { Wordmark } from '../shell/Wordmark'
import { selectHasNone, useUi } from '../store'
import { REDUCED_MOTION_QUERY, useMediaQuery } from '../util/useMediaQuery'
import { questionIsNext } from '../watcher/slackQuestion'
import { awayWords, type Feature } from './features'
import { Keys } from './Keys'
import { backToGuide } from './useGuide'
import type { Step } from './tourSteps'
import { useTour, type Tour as TourControls } from './useTour'
import { usePageScheme } from './usePageScheme'

/** Room between the element and its ring; between the ring and the card; and the card and the window's edges. */
const PAD = 6
const GAP = 10
const MARGIN = 16
/** A ring keeps this far inside the window, so one round the status bar or the rail is not cut off by the edge. */
const INSET = 3
/** A card inside its target (no side has room) keeps this far from the target's top-right corner and from the lit part. */
const INSIDE = 16
const RADIUS = 10
/** The card's size until it has been measured. */
const CARD_GUESS: Size = { width: 320, height: 200 }
/** How long one scrim fades into the next, as in tour.css. */
const FADE_MS = 180
/** The old scrim goes when its fade is over. Should the browser never say so, it goes after this long: more than a stall. */
const FADE_LIMIT_MS = 1000

const FOCUSABLE = 'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
/** The tour's keys. While it shows they are its alone: the page behind never hears them. */
const TOUR_KEYS = new Set(['Escape', 'ArrowRight', 'ArrowLeft', 'Enter', 'Tab'])

export interface Size {
  width: number
  height: number
}

export interface Box extends Size {
  top: number
  left: number
}

/** On screen: laid out, not hidden or inert (Flip's hidden face is both), and at least partly inside the window. */
function shownRect(el: Element): DOMRect | null {
  if (el.closest('[inert]') || getComputedStyle(el).visibility === 'hidden') return null
  const r = el.getBoundingClientRect()
  if (r.width <= 0 || r.height <= 0) return null
  if (r.bottom <= 0 || r.right <= 0 || r.top >= window.innerHeight || r.left >= window.innerWidth) return null
  return r
}

type Place = Pick<Step, 'anchor' | 'also' | 'holds'>

const tagged = (anchor: string): Element[] => [...document.querySelectorAll(`[data-tour="${anchor}"]`)]
const shown = (els: Element[]): DOMRect[] => els.map(shownRect).filter((r): r is DOMRect => r !== null)
/** Every element of this place that is on screen, in page order, and then what is lit with it. */
function placeRects({ anchor, also, holds }: Place): DOMRect[] {
  const its = shown(tagged(anchor).filter((el) => holds === undefined || el.querySelector(holds) !== null))
  return its.length > 0 && also !== undefined ? [...its, ...shown(tagged(also))] : its
}

/** The first element tagged with this anchor that is on screen; null when the anchor is missing or hidden. */
export function anchorRect(anchor: string): DOMRect | null {
  return placeRects({ anchor })[0] ?? null
}

/** The ring's box: the element with room round it, kept inside the window, with its edges on whole pixels. */
function hole(r: DOMRect): Box {
  const top = Math.round(Math.max(INSET, r.top - PAD))
  const left = Math.round(Math.max(INSET, r.left - PAD))
  const bottom = Math.round(Math.min(window.innerHeight - INSET, r.bottom + PAD))
  const right = Math.round(Math.min(window.innerWidth - INSET, r.right + PAD))
  return { top, left, width: right - left, height: bottom - top }
}

const sameBoxes = (a: Box[], b: Box[]): boolean =>
  a.length === b.length && a.every((x, i) => x.top === b[i]?.top && x.left === b[i]?.left && x.width === b[i]?.width && x.height === b[i]?.height)

/** The window with a rounded hole round each box, filled even-odd, as a `clip-path`. */
function scrimPath(holes: Box[], view: Size): string {
  const n = (v: number): number => Math.round(v)
  const cuts = holes.map(({ top: y, left: x, width: w, height: h }) => {
    const r = Math.min(RADIUS, w / 2, h / 2)
    const arc = (dx: number, dy: number): string => `A${n(r)} ${n(r)} 0 0 1 ${n(dx)} ${n(dy)}`
    return `M${n(x + r)} ${n(y)}H${n(x + w - r)}${arc(x + w, y + r)}V${n(y + h - r)}${arc(x + w - r, y + h)}H${n(x + r)}${arc(x, y + h - r)}V${n(y + r)}${arc(x + r, y)}Z`
  })
  return `path(evenodd, "M0 0H${n(view.width)}V${n(view.height)}H0Z${cuts.join('')}")`
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(v, hi))

interface Spot {
  top: number
  left: number
}

/** Where the card could go beside one target, in order of preference: below, above, right, left; only spots inside the window. */
function besides(target: Box, card: Size, view: Size): Spot[] {
  const fitsY = (y: number): boolean => y >= MARGIN && y + card.height <= view.height - MARGIN
  const fitsX = (x: number): boolean => x >= MARGIN && x + card.width <= view.width - MARGIN
  const alongX = clamp(target.left, MARGIN, view.width - MARGIN - card.width)
  const alongY = clamp(target.top, MARGIN, view.height - MARGIN - card.height)
  const below = target.top + target.height + GAP
  const above = target.top - GAP - card.height
  const right = target.left + target.width + GAP
  const left = target.left - GAP - card.width
  return [
    ...(fitsY(below) ? [{ top: below, left: alongX }] : []),
    ...(fitsY(above) ? [{ top: above, left: alongX }] : []),
    ...(fitsX(right) ? [{ top: alongY, left: right }] : []),
    ...(fitsX(left) ? [{ top: alongY, left }] : [])
  ]
}

const overlaps = (s: Spot, card: Size, b: Box): boolean =>
  s.left < b.left + b.width && s.left + card.width > b.left && s.top < b.top + b.height && s.top + card.height > b.top

export interface Placement {
  x: number
  y: number
  /** Beside the target; inside it, docked to its top-right corner (no side had room); or in the middle of the window. */
  mode: 'beside' | 'inset' | 'centre'
}

/**
 * Beside the target (below, above, right, left: the first with room) and clear of `avoid`. When no side has room (a
 * terminal that fills the window), inside the target at its top-right corner, away from Claude's prompt line at the
 * bottom. When the target is too small to hold the card as well, in the middle of the window.
 */
export function placeCard(target: Box, card: Size, view: Size, avoid: Box[] = [target]): Placement {
  const beside = besides(target, card, view).find((s) => !avoid.some((b) => overlaps(s, card, b)))
  if (beside) return { x: beside.left, y: beside.top, mode: 'beside' }
  if (target.width >= card.width + 2 * INSIDE && target.height >= card.height + 2 * INSIDE) {
    return { x: target.left + target.width - INSIDE - card.width, y: target.top + INSIDE, mode: 'inset' }
  }
  return centred(card, view)
}

const centred = (card: Size, view: Size): Placement => ({ x: (view.width - card.width) / 2, y: (view.height - card.height) / 2, mode: 'centre' })

/** A step with two targets lights both: beside any of them clear of all, else as `placeCard` places it by the first. */
function placeAmong(targets: Box[], card: Size, view: Size): Placement {
  const [first] = targets
  if (!first) return centred(card, view)
  for (const t of targets) {
    const p = placeCard(t, card, view, targets)
    if (p.mode === 'beside') return p
  }
  return placeCard(first, card, view)
}

/**
 * The part of a target left lit when the card sits inside it: what lies below the card or what lies left of it,
 * whichever is larger. The card's own corner stays dimmed, so it never hides the part it points at.
 */
function litAround(target: Box, card: Box): Box {
  const top = card.top + card.height + INSIDE
  const below: Box = { top, left: target.left, width: target.width, height: target.top + target.height - top }
  const left: Box = { top: target.top, left: target.left, width: card.left - INSIDE - target.left, height: target.height }
  return below.width * below.height >= left.width * left.height ? below : left
}

const windowSize = (): Size => ({ width: window.innerWidth, height: window.innerHeight })

/** What the tour last saw, and for which step. */
interface Sight {
  step: number
  phone: boolean
  holes: Box[]
  view: Size
  /** The card's own size. */
  size: Size
  /**
   * The ring and the card glide there: only from step to step. A target that moves by itself, or a window that becomes
   * narrow, is followed at once, because the cut-out jumps too.
   */
  glides: boolean
}

const sameSize = (a: Size, b: Size): boolean => a.width === b.width && a.height === b.height

/** Looks at the page; null when everything is where `was` has it. */
function look(place: Place, phone: boolean, card: HTMLElement | null, was: Sight): Pick<Sight, 'holes' | 'view' | 'size'> | null {
  const holes = phone ? [] : placeRects(place).map(hole)
  const view = windowSize()
  // The size it is laid out with. Its rect would have the rounding of its transform in it, and every glide would look like a change.
  const size = card && card.offsetWidth > 0 && card.offsetHeight > 0 ? { width: card.offsetWidth, height: card.offsetHeight } : was.size
  return sameBoxes(was.holes, holes) && sameSize(was.view, view) && sameSize(was.size, size) ? null : { holes, view, size }
}

/** Settings is longer than the window: its part comes into view before it is looked at. Nothing else is scrolled. */
function bringIntoView(anchor: string): void {
  document.querySelector(`.settings [data-tour="${anchor}"]`)?.scrollIntoView?.({ block: 'center' })
}

/** What can move an element without resizing it: anything added or taken away, a text that wraps, a fold, a face turned, a dragged edge. */
const PAGE_CHANGES: MutationObserverInit = { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-tour', 'inert', 'class', 'style'] }

/** The tour's own changes move nothing on the page, and a terminal keeps its box whatever Claude Code prints in it. */
function canMoveTarget({ target }: MutationRecord): boolean {
  const el = target instanceof Element ? target : target.parentElement
  return !el?.closest('.tour, .xterm')
}

/** Where the step's element is: looked up after the tour's own renders, and in the next frame when it can have moved. */
function useSpotlight(step: number, place: Place, phone: boolean, card: RefObject<HTMLDivElement | null>): Sight {
  const [sight, setSight] = useState<Sight>(() => ({ step, phone, holes: [], view: windowSize(), size: CARD_GUESS, glides: false }))
  const latest = useRef(sight)
  latest.current = sight

  useLayoutEffect(() => {
    if (!phone) bringIntoView(place.anchor)
  }, [place, phone])

  // Before paint. Again after what it changes: without its picture, the card has another size.
  useLayoutEffect(() => {
    const was = latest.current
    const now = look(place, phone, card.current, was)
    if (now || was.step !== step || was.phone !== phone) {
      setSight({ ...was, ...now, step, phone, glides: was.step !== step || (was.glides && was.phone === phone) })
    }
  })

  useEffect(() => {
    let frame = 0
    const lookSoon = (): void => {
      if (frame === 0) frame = requestAnimationFrame(lookNow)
    }
    const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(lookSoon) : null
    let watched: Element[] = []
    /** The elements with the step's mark come and go. */
    const watchTargets = (): void => {
      const targets = [place.anchor, ...(place.also === undefined ? [] : [place.also])].flatMap(tagged)
      for (const el of watched) if (!targets.includes(el)) sizes?.unobserve(el)
      for (const el of targets) if (!watched.includes(el)) sizes?.observe(el)
      watched = targets
    }
    const lookNow = (): void => {
      frame = 0
      if (!phone) watchTargets()
      const was = latest.current
      const now = look(place, phone, card.current, was)
      if (now) setSight({ ...was, ...now, glides: false })
    }
    const page = new MutationObserver((changes) => {
      if (changes.some(canMoveTarget)) lookSoon()
    })
    window.addEventListener('resize', lookSoon)
    // On a phone the card points at nothing, so nothing on the page matters to it.
    if (!phone) {
      watchTargets()
      page.observe(document.getElementById('root') ?? document.body, PAGE_CHANGES)
      // Capture: a scroll inside the sidebar or a panel moves the element too.
      window.addEventListener('scroll', lookSoon, true)
    }
    return () => {
      cancelAnimationFrame(frame)
      sizes?.disconnect()
      page.disconnect()
      window.removeEventListener('resize', lookSoon)
      window.removeEventListener('scroll', lookSoon, true)
    }
  }, [step, place, phone, card])

  return sight
}

interface Cut {
  /** One per scrim, so that each is an element of its own, painted once. */
  id: number
  step: number
  path: string | undefined
}

/**
 * The dimmer, cut out round the step's element. On a new step the old scrim fades out while a new one fades in: a cut-out
 * is never moved. On a step in the middle of that, the scrim that was coming is the one that goes: never more than two.
 */
function Scrims({ step, path }: { step: number; path: string | undefined }) {
  const still = useMediaQuery(REDUCED_MOTION_QUERY)
  const leavingRef = useRef<HTMLDivElement>(null)
  /** `from`: how far into the fade the two begin, 0 to 1. */
  const [{ now, old, from }, setCuts] = useState<{ now: Cut; old: Cut | null; from: number }>({ now: { id: 0, step, path }, old: null, from: 0 })
  // Set while rendering, so that the new cut-out is never on the page without the old one.
  if (now.step !== step && now.path !== path) {
    // A scrim that is still leaving is dropped now, and the new one takes over as strong as that was. At that point of the
    // fade the other one is as strong as it is now, so neither the page nor the element that was skipped lights up.
    const dropped = leavingRef.current
    setCuts({ now: { id: now.id + 1, step, path }, old: still ? null : now, from: dropped ? Number(getComputedStyle(dropped).opacity) : 0 })
  }
  // The target moved, or two centred steps follow each other: the same scrim.
  else if (now.step !== step || now.path !== path) setCuts({ now: { ...now, step, path }, old, from })

  const drop = (gone: Cut): void => setCuts((c) => (c.old?.id === gone.id ? { ...c, old: null } : c))
  useEffect(() => {
    if (!old) return
    const timer = setTimeout(() => drop(old), FADE_LIMIT_MS)
    return () => clearTimeout(timer)
  }, [old])

  const leaving = still ? null : old
  const animationDelay = `${-from * FADE_MS}ms`
  return (
    <>
      {leaving && (
        <div key={leaving.id} ref={leavingRef} className="tour-scrim is-leaving" style={{ clipPath: leaving.path, animationDelay }} onAnimationEnd={() => drop(leaving)} aria-hidden="true" />
      )}
      <div key={now.id} className={`tour-scrim${leaving ? ' is-entering' : ''}`} style={{ clipPath: now.path, ...(leaving && { animationDelay }) }} aria-hidden="true" />
    </>
  )
}

/** What the app shows by itself once the tour is over. */
function afterTour(): string | undefined {
  if (questionIsNext()) return 'Next, the app asks whether it may look into your Slack.'
  return selectHasNone(useUi.getState()) ? 'Next comes your first ticket.' : undefined
}

const at = (x: number, y: number): string => `translate(${Math.round(x)}px, ${Math.round(y)}px)`

/** Shown while the tour is open; App renders it once, after everything else. On its own (`memo`): App's news is not the tour's. */
export const Tour = memo(function Tour() {
  const tour = useTour()
  return tour.open ? <TourCard tour={tour} /> : null
})

function TourCard({ tour }: { tour: TourControls }) {
  const phone = usePhone()
  const scheme = usePageScheme()
  const { steps } = tour
  const index = Math.min(tour.step, steps.length - 1)
  const step = steps[index] as Step
  const last = index === steps.length - 1
  /** One feature of the guide: there is nothing to go on to, but the way back. */
  const isOne = tour.walk === 'one'
  const cardRef = useRef<HTMLDivElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)
  const { holes: found, view, size, glides, step: seenStep } = useSpotlight(index, step, phone, cardRef)
  const beside = placeAmong(found, size, view)
  // A tab with no room beside it for the picture: the picture says more than the tab, and must not lie over what is lit.
  const isCovered = step.isDoor === true && beside.mode !== 'beside'
  const holes = isCovered ? [] : found
  const { x, y, mode } = isCovered ? centred(size, view) : beside
  const large = found.length === 0 || step.isDoor ? step.pictures?.[scheme] : undefined
  // Inside its target, the card keeps its corner dimmed: only the rest of the target is lit.
  const lit = mode === 'inset' && holes[0] ? [litAround(holes[0], { top: y, left: x, ...size }), ...holes.slice(1)] : holes

  // The key handler is attached once; it reads the latest controls and step through these.
  const live = useRef({ tour, last })
  live.current = { tour, last }

  // Focus goes to Next, stays in the card, and goes back to where it was when the tour closes. The app can take it
  // meanwhile (the terminal focuses itself when a notification click selects a ticket); keys typed there would reach
  // Claude Code, so it comes straight back.
  // Asked while it is drawn for the first time: a note that had it is gone with this very drawing.
  const [opener] = useState(openerNow)
  useEffect(() => {
    nextRef.current?.focus()
    const hold = (e: FocusEvent): void => {
      if (e.target instanceof Node && !cardRef.current?.contains(e.target)) nextRef.current?.focus()
    }
    document.addEventListener('focusin', hold)
    return () => {
      document.removeEventListener('focusin', hold)
      if (opener?.isConnected) opener.focus()
    }
  }, [])

  // A button that went away under the focus (Back on the first step) hands it to Next.
  useEffect(() => {
    if (!cardRef.current?.contains(document.activeElement)) nextRef.current?.focus()
  }, [index])

  useEffect(() => {
    const focusables = (): HTMLElement[] => Array.from(cardRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
    /** Tab at either end of the card goes round, and from outside it comes in; true when it moved the focus itself. */
    const wrap = (e: KeyboardEvent, inCard: boolean): boolean => {
      const items = focusables()
      const first = items[0]
      const end = items[items.length - 1]
      if (!first || !end) return false
      const to = !inCard ? first : e.shiftKey && e.target === first ? end : !e.shiftKey && e.target === end ? first : null
      to?.focus()
      return to !== null
    }
    const onKey = (e: KeyboardEvent): void => {
      if (!TOUR_KEYS.has(e.key)) return
      // Captured before the page's own listeners and stopped here: Esc must not also close a helper card behind the tour.
      e.stopPropagation()
      // Still held down since the button that led here: it would click through every step.
      if (e.key === 'Enter' && e.repeat) return e.preventDefault()
      const { tour: t, last: atEnd } = live.current
      const inCard = e.target instanceof Node && cardRef.current?.contains(e.target) === true
      // Enter on Back, Skip or Next is that button's own click; Tab between the card's buttons is the browser's own.
      if (e.key === 'Enter' && inCard && e.target instanceof HTMLButtonElement) return
      if (e.key === 'Tab' && !wrap(e, inCard)) return
      e.preventDefault()
      if (e.key === 'Escape') t.skip()
      else if (e.key === 'ArrowRight') t.next()
      else if (e.key === 'ArrowLeft') t.back()
      else if (e.key === 'Enter') {
        if (atEnd) t.finish()
        else t.next()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [])

  const count = steps.filter((s) => !s.isEnd).length
  const next = step.isEnd && tour.walk === 'tour' ? afterTour() : undefined
  const away = holes.length === 0 && step.away !== undefined ? awayWords(step as Feature, phone) : undefined
  return (
    // One layer over the whole window: clicks on the page behind, cut-out included, do nothing and keep the focus here.
    <div className={`tour${glides ? ' is-gliding' : ''}`} onMouseDown={(e) => !cardRef.current?.contains(e.target as Node) && e.preventDefault()}>
      <Scrims step={seenStep} path={lit.length > 0 ? scrimPath(lit, view) : undefined} />
      {lit.map((h, i) => (
        <div key={i} className="tour-ring" style={{ transform: at(h.left, h.top), width: h.width, height: h.height }} aria-hidden="true" />
      ))}
      <div
        ref={cardRef}
        className={`tour-card${large ? ' is-wide' : ''}`}
        style={{ transform: at(x, y) }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby={[step.keys && 'tour-keys', 'tour-body', away && 'tour-away'].filter(Boolean).join(' ')}
      >
        {large && <img className="tour-picture is-large" src={large} alt="" />}
        {!large && holes.length === 0 && step.image && <img className="tour-picture" src={step.image} alt="" />}
        <div className="tour-text" aria-live="polite">
          {tour.walk === 'tour' && index === 0 && <Wordmark />}
          {!isOne && !step.isEnd && (
            <p className="tour-count">
              <span className="sr-only">Step </span>
              {`${index + 1} of ${count}`}
            </p>
          )}
          <h2 id="tour-title" className="tour-title">
            {step.title}
          </h2>
          {step.keys && (
            <p id="tour-keys" className="tour-keys">
              <Keys of={step.keys} />
            </p>
          )}
          <p id="tour-body" className="tour-body">
            {(phone && step.bodyNarrow) || step.body}
          </p>
          {next && <p className="tour-away">{next}</p>}
          {away && (
            <p id="tour-away" className="tour-away">
              {away}
            </p>
          )}
        </div>
        <div className="tour-actions">
          {!step.isEnd && (
            <button type="button" className="btn btn-ghost btn-small" onClick={isOne ? backToGuide : tour.skip}>
              {isOne ? 'Back to the guide' : 'Skip'}
            </button>
          )}
          <span className="tour-spacer" />
          {!isOne && (
            <button type="button" className="btn btn-small" disabled={index === 0} onClick={tour.back}>
              Back
            </button>
          )}
          <button ref={nextRef} type="button" className="btn btn-primary btn-small" onClick={last ? tour.finish : tour.next}>
            {last ? 'Done' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  )
}
