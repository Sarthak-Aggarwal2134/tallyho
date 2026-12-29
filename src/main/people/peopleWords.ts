// Why there is no list, or none now: each one plain sentence that says what to do.
import type { AnswerWords } from '../codeRun/answerReader'
import type { RunWords } from '../codeRun/runDesk'
import type { TypedWords } from '../diff/typist'

export const MINUTES = 8
const NOTHING = 'Nothing of it is shown or kept.'

export const WORDS: RunWords = {
  name: 'What people get',
  cannot: {
    noFolder: 'This ticket has no folder yet, so there is no change to follow.',
    noRepo: 'This ticket works without a repository, so there is no change to follow.',
    gone: "The ticket's folder is not there: resume the ticket to bring it back, then try again.",
    noClaude: 'Claude Code was not found on this Mac: install it, then try again.',
    noVersion: 'Claude Code could not be asked for its version: try again.',
    old: 'This Claude Code is too old for this: update it, then try again.',
    nothing: 'Nothing has changed on this ticket yet, so there is nothing to follow.',
    takenBack: 'The change that Claude read is not there any more, and nothing else is changed on this ticket.',
    noGit: 'Git could not say what changed in the folder of this ticket: look at the lines below.'
  },
  busy: 'Claude is reading the changes of other tickets: wait for one of them, or stop it, then try again.',
  away: "The ticket's folder is being removed or made again: try again when that is done.",
  moved: 'The ticket got another folder in the middle, so the app stopped. Nothing of it is kept: try again.',
  news: 'The ticket changed while the app looked at its code, so it stopped. Nothing was spent: try again.',
  stopped: 'Stopped. Nothing of it is kept.',
  notStarted: 'Claude could not be started: try again.',
  notFinished: `The answer of Claude could not be read. ${NOTHING}`,
  notSaved: '"What people get" could not be saved. It stays here until the app is closed.'
}
export const tooLarge = (files: number): string => `Too large to follow in one go: ${files} changed files of code.`

export const NO_FORM = `Claude gave no answer that the app could use: it was not in the right form. ${NOTHING}`
export const NONE_CLEAR = (rows: number): string => `Claude gave no answer that the app could use: ${rows === 1 ? 'its one situation was' : `none of its ${rows} situations was`} clear enough to show. ${NOTHING}`
export const NONE_FOLLOWED = 'Claude did not follow these situations again. They stay as they were.'

export const ANSWER_WORDS: AnswerWords = {
  who: 'run',
  noForm: NO_FORM,
  busy: 'Claude is busy just now: try again in a few minutes.',
  limit: 'Your Claude limit is reached: try again once it has renewed.',
  signIn: 'Claude Code is not signed in: start it in a terminal, sign in with /login, then try again.',
  tooLong: 'This change is too long to be read in one go: split it over two tickets, then try each.',
  model: 'Claude Code cannot use the model that reads the change: update Claude Code, then try again.',
  old: 'This Claude Code is too old for this: update it, then try again.',
  tooSlow: `Claude needed more than ${MINUTES} minutes, so the app ended it. ${NOTHING}`,
  failed: 'Claude Code could not read the change, try again'
}

export const TELL_WORDS: TypedWords = {
  notRunning: 'Resume the session first, then tell Claude.',
  onItsWay: 'A situation is on its way into the terminal already.',
  nothing: 'This situation has changed meanwhile: look at it again.'
}
