// The way from a part of the page to the chat beside it.
import { createContext, useContext } from 'react'

export interface AskPart {
  /** `about`: the part, as it is headed there. */
  ask(about: string, question: string): void
  /** Takes the keyboard from a button that goes. */
  toChat(): void
}
/** Null where nothing can be asked: the chat says why, and its buttons go from the page. */
export const AskPartContext = createContext<AskPart | null>(null)
export const useAskPart = (): AskPart | null => useContext(AskPartContext)
