// Where the story would play when there is none: why, and the way to one.
import { useRef, useState, type JSX } from 'react'
import { scenePicture } from '@shared/storyScene'
import { useLeadsToApp } from '../../popout/onlyReads'
import { useUi } from '../../store'
import { noRepeat } from '../../terminal/presses'
import { AskClaude } from '../AskClaude'
import { EXAMPLE_PICTURE, EXAMPLE_STORY } from './exampleStory'
import { Story } from './Story'

const EXAMPLE_SCENES = EXAMPLE_STORY.scenes.flatMap((s) => scenePicture(s, new Set(EXAMPLE_PICTURE.changed.map((c) => c.path)), []) ?? [])

/** `hasChange`: git lists a file of the ticket. Without one there is nothing to tell a story of. `isLow`: the page is low. */
export function StoryEntrance({ ticketId, hasChange, isLow }: { ticketId: string; hasChange: boolean; isLow: boolean }): JSX.Element {
  const ticket = useUi((s) => s.tickets[ticketId])
  const leadsToApp = useLeadsToApp()
  const [isOpen, setOpen] = useState(false)
  const example = useRef<HTMLButtonElement>(null)
  return (
    <div className="story-entrance">
      <p className="story-none">Claude has not told the story of this change yet. Once it has, it plays here.</p>
      {hasChange && ticket?.sessionId !== undefined && ticket.startMode !== 'no-copy' &&
        (leadsToApp ? (
          <button type="button" className="btn btn-primary" onKeyDown={noRepeat} onClick={() => leadsToApp('graph')}>
            Ask Claude in the app
          </button>
        ) : (
          <AskClaude ticketId={ticketId} name="Ask Claude for the story" then="it has told the story, it plays here" />
        ))}
      <button ref={example} type="button" className="btn" aria-expanded={isOpen} onKeyDown={noRepeat} onClick={() => setOpen(!isOpen)}>
        {isOpen ? 'Close the example' : 'See an example'}
      </button>
      {isOpen && (
        <div className="story-invented">
          <Story
            id="example"
            headline={EXAMPLE_STORY.headline}
            scenes={EXAMPLE_SCENES}
            picture={EXAMPLE_PICTURE}
            isLow={isLow}
            onClose={() => {
              setOpen(false)
              example.current?.focus()
            }}
          />
        </div>
      )}
    </div>
  )
}
