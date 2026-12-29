import type { StartProblem } from '@shared/ipc'

/** One note for the window's corner. */
export interface Note {
  /** Its own, so that the next one is announced too, also with the same words. */
  id: number
  text: string
  /** A start, a change in Jira or the reading of the tickets failed: such a note is never left out. News is none, nor what main says about a paste. */
  isError: boolean
  /** The start or resume that failed: the note goes once that is solved. */
  about?: { ticketId: string; problem: StartProblem }
  /** The checks of Microsoft Teams have stopped: it leads to the Watcher panel, and goes once they go on. */
  isTeamsStop?: true
}

export const MAX_NOTES = 20

let lastId = 0
export const teamsStopNote = (): Note => ({ ...noteOf('The checks of Microsoft Teams have stopped. The Watcher panel says why.', { isError: true }), isTeamsStop: true })

export const noteOf = (text: string, { isError = false, about }: { isError?: boolean; about?: Note['about'] } = {}): Note => ({ id: ++lastId, text, isError, ...(about && { about }) })

/**
 * The notes that are there, and a new one behind them. The first is the one that is shown. The same words twice in a row are one note.
 * Beyond the limit the oldest goes that is no error, but not the first: somebody may be reading it.
 */
export function withNote(notes: Note[], note: Note): Note[] {
  if (notes.at(-1)?.text === note.text) return notes
  const all = [...notes, note]
  const gone = all.length > MAX_NOTES ? all.find((n, i) => i > 0 && !n.isError) : undefined
  return gone ? all.filter((n) => n !== gone) : all
}
