// What somebody types into the search, taken apart: the same for the tickets in the window and for a search in all of Slack or Jira.
import { plainText } from './sanitize'
import type { TicketSource } from './ticket'

/** Teams is one of them, though a ticket of it has the source of one from Slack. */
export type SearchSource = TicketSource | 'teams'

export interface SearchWords {
  /** Only what is from there: `slack:`, `teams:`, `jira:` or `manual:` stood at the beginning. */
  source?: SearchSource
  /** Each is to be found, in any order and place. One that was typed in quotes can have spaces. */
  words: string[]
}

const SOURCE = /^\s*(slack|teams|jira|manual):/i
/** In quotes, also while the second mark is still to come, or up to the next space. */
const WORD = /["\u201C\u201D\u201E]([^"\u201C\u201D\u201E]*)(?:["\u201C\u201D\u201E]|$)|[^\s"\u201C\u201D\u201E]+/g

export function parseSearch(typed: string): SearchWords {
  const source = SOURCE.exec(typed)?.[1]?.toLowerCase() as SearchSource | undefined
  const words = [...plainText(typed.replace(SOURCE, '')).matchAll(WORD)].map((m) => (m[1] ?? m[0]).trim()).filter((w) => w !== '')
  return { ...(source !== undefined && { source }), words: [...new Set(words)] }
}

/** What stands in the field with another filter, or with none: the words stay as they were typed. */
export function sourceSearch(typed: string, source: SearchSource | undefined): string {
  const rest = typed.replace(SOURCE, '').trimStart()
  return source === undefined ? rest : `${source}: ${rest}`
}
