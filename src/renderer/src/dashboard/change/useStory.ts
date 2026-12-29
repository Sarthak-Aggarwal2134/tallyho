import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { MAX_PLAYED, type Cue, type Part } from '@shared/storyScene'
import { selectFlipFace, selectIsSplit, selectLayout, useUi } from '../../store'
import { isPhone } from '../../shell/usePhone'
import { isWindowHidden } from '../../util/endlessMotion'
import { reducesMotion } from '../../util/useMediaQuery'
import { bringIn, onUserMove, pageOf, shareInView } from './inView'
import { AT_REST, createPlayer, type PlayerState } from './storyPlayer'

/** The stories that somebody has seen, for as long as this window lives. Exported for tests, which empty it. */
export const seenStories = new Set<string>()

/** The film begins by itself once so much of the scene is in view, and goes on while so much of the step or place is that it is about. */
const TO_BEGIN = 0.85
const TO_GO_ON = 0.5

export interface StoryFilm {
  state: PlayerState
  /** The user has asked for it, so the captions may be read out. */
  isAsked: boolean
  /** A story came while the user was reading, and has not been played. */
  isUnseen: boolean
  /** For every click in the story, on its buttons too: somebody has seen it. */
  see(): void
  play(part?: Part): void
  stop(): void
}

/** What the film is about at a moment. A lying scene is seen as a whole, a standing one step by step. */
function goalOf(story: HTMLElement, cue: Cue | undefined): Element | null {
  const steps = story.querySelector('.scene-steps')
  if (cue?.part === 'places') return story.querySelector(`[data-place="${cue.place ?? (cue.isRest ? MAX_PLAYED : 0)}"]`) ?? steps
  if (!cue || story.querySelector('.scene.is-lying')) return steps
  return story.querySelector(`[data-step="${cue.step ?? 'after-0'}"]`) ?? steps
}
const barOf = (story: HTMLElement): Element | null => story.querySelector('.story-stays')

/**
 * Plays the film of a story once, as soon as somebody can see it, and after that only when asked. Out of view it waits, and the page
 * follows it until the user scrolls. It has been seen once it ran to its end, was stopped, or was clicked in.
 * `story`: the section that it plays in. `id`: of the story, with its ticket. `cues`: of the situation that is chosen. `cameLater`: the
 * story was not there yet when the tab was opened.
 */
export function useStory(story: RefObject<HTMLElement | null>, id: string, cues: readonly Cue[], cameLater: boolean): StoryFilm {
  const [state, setState] = useState<PlayerState>(AT_REST)
  /** How often the user has asked for it. */
  const [asks, setAsks] = useState(0)
  const [, look] = useState(0)
  const latest = useRef({ id, cues, state })
  useLayoutEffect(() => {
    latest.current = { id, cues, state }
  })
  const see = useCallback(() => {
    if (seenStories.has(latest.current.id)) return
    seenStories.add(latest.current.id)
    look((n) => n + 1)
  }, [])
  const player = useMemo(() => createPlayer(setState, see), [see])
  const follows = useRef(true)
  // Behind the columns, or the terminal in Flip, the page is laid out and cannot be seen.
  const isShown = useUi((s) => !selectIsSplit(s) && (isPhone() || selectLayout(s) !== 'flip' || selectFlipFace(s) === 'dashboard'))

  /** Lets the film begin, wait or go on, by what is in view now. */
  const check = useCallback(() => {
    const el = story.current
    const { cues, state } = latest.current
    if (!el || (state.cue === null && (cameLater || seenStories.has(latest.current.id)))) return
    const [page, bar] = [pageOf(el), barOf(el)]
    const steps = el.querySelector('.scene-steps')
    const canSee = isShown && !isWindowHidden()
    if (state.cue === null) {
      if (!canSee || !document.hasFocus() || !steps || shareInView(steps, page, bar) < TO_BEGIN) return
      // With less motion the finished picture is all there is to see.
      if (reducesMotion()) return see()
      follows.current = true
      return player.play(() => latest.current.cues)
    }
    const goal = goalOf(el, cues[state.cue])
    // Somebody who stays with the scene hears of the places there.
    const isInView = !goal || shareInView(goal, page, bar) >= TO_GO_ON || (steps !== null && shareInView(steps, page, bar) >= TO_BEGIN)
    if (canSee && isInView) player.goOn()
    else player.wait()
  }, [story, cameLater, isShown, player, see])

  useEffect(() => {
    const el = story.current
    if (!el) return
    const page = pageOf(el)
    // A moment later, as React tries each effect twice while the app is being built.
    const first = setTimeout(check)
    const letGo = onUserMove(page, el.querySelector('.story-top'), () => (follows.current = false))
    const at = page === document.documentElement ? window : page
    at.addEventListener('scroll', check, { passive: true })
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(check) : undefined
    for (const it of [page, el]) observer?.observe(it)
    return () => {
      clearTimeout(first)
      letGo()
      at.removeEventListener('scroll', check)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
      observer?.disconnect()
    }
  }, [story, id, check])

  // Each new moment is brought in, and waits until it is there.
  const cue = state.cue
  useLayoutEffect(() => {
    const el = story.current
    if (!el || cue === null) return
    const goal = goalOf(el, latest.current.cues[cue])
    if (goal && follows.current) bringIn(goal, pageOf(el), barOf(el))
    check()
  }, [story, cue, asks, check])

  // Another story, or none any more: it goes to its end.
  useEffect(() => () => player.stop(), [id, player])

  const play = useCallback(
    (part?: Part) => {
      setAsks((n) => n + 1)
      follows.current = true
      player.play(() => latest.current.cues, { ...(part && { part }), isCalm: reducesMotion() })
    },
    [player]
  )
  return { state, isAsked: asks > 0, isUnseen: cameLater && !seenStories.has(id), see, play, stop: player.stop }
}
