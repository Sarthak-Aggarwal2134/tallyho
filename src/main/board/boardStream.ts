// What a drawing says while it runs, and why there is no board: the reader of codeRun/answerReader.ts, in the words of the board.
import { createAnswerReader, type AnswerNews, type AnswerReader, type AnswerWords } from '../codeRun/answerReader'

export type BoardNews = AnswerNews
export type BoardReader = AnswerReader

export const TOO_LONG_MINUTES = 8
export const NO_FORM = 'Claude gave no answer in the right form: draw the board again.'
const WORDS: AnswerWords = {
  who: 'drawing',
  noForm: NO_FORM,
  busy: 'Claude is busy just now: draw the board again in a few minutes.',
  limit: 'Your Claude limit is reached: draw the board again once it has renewed.',
  signIn: 'Claude Code is not signed in: start it in a terminal, sign in with /login, then draw the board again.',
  tooLong: 'This change is too long to be drawn at once: split it over two tickets, then draw each.',
  model: 'Claude Code cannot use the model that draws the boards: update Claude Code, then draw the board again.',
  old: 'This Claude Code is too old to draw a board: update it, then draw again.',
  tooSlow: `Claude needed more than ${TOO_LONG_MINUTES} minutes, so the app ended it: draw the board again.`,
  failed: 'Claude Code could not draw the board, try again'
}

/** `hasCode`: it was started with the tool that asks the code index. */
export const createBoardReader = (o: { hasCode?: boolean } = {}): BoardReader => createAnswerReader(WORDS, o)
