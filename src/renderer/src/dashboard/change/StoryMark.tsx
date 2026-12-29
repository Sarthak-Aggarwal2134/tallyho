// "Story" carries a mark while the board or every function hides a story that the user has not opened.
import type { JSX } from 'react'
import { scenePicture } from '@shared/storyScene'
import type { ChangeStory } from '@shared/summary'
import { createOpened, OpenedMark } from '../openedMark'
import { useSummary } from '../useSummary'

const opened = createOpened('td.storiesOpened')

/** The user sees it, whether it plays or not. */
export const noteOpened = (ticketId: string, story: ChangeStory): void => opened.note(ticketId, story)

/** Keyed by ticket id by its parent, and there only while the story is not shown. */
export function StoryMark({ ticketId }: { ticketId: string }): JSX.Element | null {
  const { summary } = useSummary(ticketId)
  const story = summary?.story
  const canPlay = story?.scenes.some((s) => scenePicture(s, new Set(), []) !== null)
  return !story || !canPlay || opened.has(ticketId, story) ? null : <OpenedMark />
}
