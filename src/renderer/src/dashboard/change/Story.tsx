import { useEffect, useMemo, useRef, useState, type JSX } from 'react'
import type { ChangePicture } from '@shared/changePicture'
import { plainText } from '@shared/sanitize'
import { cuesOf, lastWords, MAX_PLAYED, scenePicture, type Part, type PlayedPlace, type ScenePicture } from '@shared/storyScene'
import type { ChangeStory } from '@shared/summary'
import { noRepeat } from '../../terminal/presses'
import { Places } from './Places'
import { Scene } from './Scene'
import { useStory } from './useStory'

const PARTS: Record<Part, string> = { before: 'Before', now: 'Now', places: 'What else feels it' }

/** The situations of a story that can be drawn. */
export function useScenes(story: ChangeStory | undefined, picture: ChangePicture | null, roots: readonly string[]): ScenePicture[] {
  // Read again after each turn, and most of the time the same.
  const key = JSON.stringify([story?.scenes ?? [], picture?.changed.map((c) => c.path) ?? [], roots])
  return useMemo(() => {
    const [scenes, changed, folders] = JSON.parse(key) as [ChangeStory['scenes'], string[], string[]]
    const files = new Set(changed)
    return scenes.flatMap((s) => scenePicture(s, files, folders) ?? [])
  }, [key])
}

/**
 * The story of the change: situations to choose from, the caption with the parts, the scene, and the places that it leads to.
 * `id` names this version of it. `cameLater`: it came while the tab was open, as the first one or as another. `isLow`: the page is low.
 * `onClose`: it is the invented example, which says so all the time, begins at once as somebody asked for it, and can be closed. Its
 * `headline` stands in it, as that of the ticket's own story stands above the page.
 */
export function Story({
  id,
  scenes,
  picture,
  cameLater = false,
  isLow,
  headline,
  onClose
}: {
  id: string
  scenes: readonly ScenePicture[]
  picture: ChangePicture
  cameLater?: false | 'first' | 'another'
  isLow: boolean
  headline?: string
  onClose?: () => void
}): JSX.Element {
  const isExample = onClose !== undefined
  const story = useRef<HTMLElement>(null)
  const playButton = useRef<HTMLButtonElement>(null)
  const [chosen, setChosen] = useState(0)
  const [asks, setAsks] = useState(0)
  const at = Math.min(chosen, scenes.length - 1)
  const scene = scenes[at]!
  const { checked } = picture
  const places = useMemo(() => (checked ?? []).map((c): PlayedPlace => ({ name: plainText(c.place), effect: c.effect })), [checked])
  const ledTo = useMemo(() => (checked ?? []).map((c) => ({ effect: c.effect, files: c.cards })), [checked])
  const cues = useMemo(() => cuesOf(scene, places), [scene, places])
  const { state, isAsked, isUnseen, see, play, stop } = useStory(story, id, cues, cameLater !== false)

  // Another situation plays once it is the one that is drawn: for that click alone, and not when a new story comes.
  const latest = useRef(play)
  useEffect(() => {
    latest.current = play
  })
  useEffect(() => {
    if (asks > 0) latest.current()
  }, [asks])
  useEffect(() => {
    if (isExample) latest.current()
  }, [isExample])

  const cue = state.cue === null ? undefined : cues[state.cue]
  // The caption keeps the height of the longest one, so that the scene below it stands still.
  const last = lastWords(cues, places)
  const longest = [last, ...cues.map((c) => c.say)].reduce((a, b) => (b.length > a.length ? b : a))
  const parts = (['before', 'now', 'places'] as const).filter((p) => cues.some((c) => c.part === p))
  return (
    <section ref={story} className={`story${cue ? ' is-playing' : ''}${isExample ? ' is-example' : ''}`} aria-label={isExample ? 'Example of a story' : 'The story of the change'} onClickCapture={see}>
      {headline !== undefined && <h3>Example: {headline}</h3>}
      <div className={`story-top${isLow ? ' story-stays' : ''}`}>
        <div className="story-pick">
          {scenes.length > 1 ? (
            <div role="group" aria-label="Situation">
              <span className="story-hint" aria-hidden="true">
                What happens when…
              </span>
              {scenes.map((s, i) => (
                <button
                  key={i}
                  type="button"
                  aria-pressed={i === at}
                  onClick={() => {
                    setChosen(i)
                    setAsks((n) => n + 1)
                  }}
                >
                  {s.when || `Situation ${i + 1}`}
                </button>
              ))}
            </div>
          ) : (
            <p className="story-when">{scene.when}</p>
          )}
          {isUnseen && (
            <button
              type="button"
              className="story-new"
              onClick={() => {
                play()
                // This button goes, and the keyboard with it.
                playButton.current?.focus()
              }}
            >
              {cameLater === 'first' ? 'Claude has told the story, play it' : 'New version of the story, play it'}
            </button>
          )}
          <span className="story-hint story-by">{isExample ? 'Invented, not from this ticket' : 'Told by Claude'}</span>
        </div>
        <div className={`story-bar${isLow ? '' : ' story-stays'}`}>
          {isExample && <span className="story-example">Example</span>}
          {/* It is read out only once the user has asked for the film. */}
          <p className="story-say" aria-live={isAsked ? 'polite' : 'off'} data-longest={longest}>
            <span key={cue?.say ?? ''}>{cue?.say ?? last}</span>
          </p>
          <div className="story-parts" role="group" aria-label="Part of the story">
            {parts.map((p) => (
              <button key={p} type="button" aria-current={cue?.part === p ? 'step' : undefined} onClick={() => play(p)}>
                {PARTS[p]}
              </button>
            ))}
          </div>
          <button ref={playButton} type="button" className="btn btn-primary story-play" onClick={() => (cue ? stop() : play())}>
            {cue ? 'Stop' : 'Play again'}
          </button>
          {isExample && (
            <button type="button" className="btn story-close" aria-label="Close the example" onKeyDown={noRepeat} onClick={onClose}>
              Close
            </button>
          )}
        </div>
      </div>
      <Scene picture={scene} cues={cues} state={state} places={ledTo} maxJoined={MAX_PLAYED} isLow={isLow}>
        {(isLit, joined) => (
          <div className="story-places">
            <h2 className="sr-only">What else feels it</h2>
            <Places checked={checked} isLit={isLit} joined={joined} {...(isExample && { label: 'Places of the example' })} />
          </div>
        )}
      </Scene>
    </section>
  )
}
