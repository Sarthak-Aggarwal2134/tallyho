import { createContext } from 'react'
import type { BoardPlace } from '@shared/board'
import type { BoxId } from './storyParts'

/** Where in the code: a step of the path, or a place without one. */
export type LookAt = { step: number } | BoardPlace
interface Look {
  /** Which box is open. */
  open: BoxId | null
  /** Opens one, at a place in the code when one was pressed there. The same one once more: it closes. */
  onOpen(id: BoxId, at?: LookAt): void
  /** Whether a part has room (useFit.ts). */
  fit(part: string): boolean
}
export const StoryLook = createContext<Look>({ open: null, onOpen: () => undefined, fit: () => true })
