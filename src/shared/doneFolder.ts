// What becomes of the folder of a ticket that the user has marked done: the setting, and what main and the window say of it alike.

/** `remove`: it goes when nothing is lost by it. `ask`: only after a yes. */
export const DONE_FOLDER = ['remove', 'ask', 'leave'] as const
export type DoneFolderChoice = (typeof DONE_FOLDER)[number]

/** So long the removal waits, and until then Undo costs nothing. */
export const DONE_WAIT_MS = 10_000

/** What Undo does not bring back: names of files and folders that git ignores. Not there when there is nothing to say. */
interface Without {
  without?: readonly string[]
}
export type DoneFolder =
  /** It goes in a moment. */
  | ({ is: 'waits' } & Without)
  /** `runs`: the clean-up command of the repo, which a yes allows too. */
  | ({ is: 'asks'; runs?: string } & Without)
  /** The app is at it, which can take minutes with a clean-up command. */
  | ({ is: 'going' } & Without)
  | ({ is: 'gone' } & Without)
  | { is: 'stays'; why: string }
  /** It is being made again. */
  | { is: 'comes-back' }
  /** The ticket is open again, and its folder could not be made. */
  | { is: 'not-back'; why: string }

const inWords = (n: number, words: (n: number) => string): string => (n === 0 ? '' : words(n))
const folders = (n: number): string => (n === 1 ? '1 folder' : `${n} folders`)

/** A reason of main, which is made to stand behind "Not removed:", as a sentence of its own. */
export const staysWords = (reason: string): string => (/^(has|is|contains) /.test(reason) ? `it ${reason}` : reason)
/** It can delete what is not in the folder, such as a database: so it is named before anybody says yes. */
const cleanupWords = (commands: readonly string[]): string => (commands.length === 0 ? '' : ` Your clean-up ${commands.length === 1 ? 'command' : 'commands'} ${listed(commands.map((c) => `“${c}”`))} ${commands.length === 1 ? 'runs' : 'run'} there first.`)
const listed = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)
const withoutOf = (state: DoneFolder): readonly string[] => ('without' in state ? (state.without ?? []) : [])
const NAMED = 2
/** Before it goes, and as long as Undo is there. */
const withoutWords = (names: readonly string[], it: string): string =>
  names.length === 0 ? '' : ` Undo brings ${it} back without ${listed(names.length > NAMED + 1 ? [...names.slice(0, NAMED), `${names.length - NAMED} more`] : names)}.`
const sentence = (words: string): string => (/[.!?]$/.test(words) ? words : `${words}.`)

/** One line about one ticket. `who`: how it is called where the ticket itself is not on screen. */
export function doneFolderWords(state: DoneFolder, who?: string): string {
  return `${wordsOf(state, who)}${withoutWords(withoutOf(state), 'it')}`
}
function wordsOf(state: DoneFolder, who: string | undefined): string {
  const [done, open] = who === undefined ? ['Done.', 'Open again.'] : [`${who} is done.`, `${who} is open again.`]
  switch (state.is) {
    case 'waits':
      return `${done} Its folder is removed in ${DONE_WAIT_MS / 1000} seconds, the branch stays.`
    case 'asks':
      return `${done} Remove its folder too?${cleanupWords(state.runs === undefined ? [] : [state.runs])} The branch stays.`
    case 'going':
      return `${done} Its folder is being removed, the branch stays.`
    case 'gone':
      return `${done} Its folder is removed, the branch stays.`
    case 'stays':
      return `${done} Its folder stays: ${sentence(staysWords(state.why))}`
    case 'comes-back':
      return `${open} Its folder is being put back.`
    case 'not-back':
      return `${open} Its folder is not back: ${sentence(state.why)}`
  }
}

/** One line for all, where several were marked done one after the other. */
export function doneFoldersWords(states: readonly DoneFolder[]): string {
  const count = (...is: Array<DoneFolder['is']>): number => states.filter((s) => is.includes(s.is)).length
  const n = states.length - count('comes-back', 'not-back')
  const parts = [
    inWords(count('waits', 'going'), (k) => `${folders(k)} ${k === 1 ? 'goes' : 'go'} in a moment`),
    inWords(count('gone'), (k) => `${folders(k)} ${k === 1 ? 'is' : 'are'} removed`),
    inWords(count('stays'), (k) => `${folders(k)} ${k === 1 ? 'stays' : 'stay'}`),
    inWords(count('asks'), (k) => `${folders(k)} could be removed too`),
    inWords(count('comes-back'), (k) => `${folders(k)} ${k === 1 ? 'is' : 'are'} being put back`),
    inWords(count('not-back'), (k) => `${folders(k)} ${k === 1 ? 'is' : 'are'} not back`)
  ].filter((part) => part !== '')
  const commands = [...new Set(states.flatMap((s) => (s.is === 'asks' && s.runs !== undefined ? [s.runs] : [])))]
  return `${n > 0 ? `${n} ${n === 1 ? 'ticket is' : 'tickets are'} done. ` : ''}${parts.join(', ')}.${cleanupWords(commands)} The branches stay.${withoutWords([...new Set(states.flatMap(withoutOf))], 'them')}`
}
