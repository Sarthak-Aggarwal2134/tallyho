// The one search that a click asks for, as a call with each of its fields. The prompt shows it and the guard holds every call against
// it, so both have it from here (searchGuard.ts). What was typed is data: nothing of it can become a filter, an operator or a second
// search, as only letters, digits and a few marks between them ever leave.
import { ISSUE_KEY_PATTERN } from '@shared/jiraMoves'
import { JIRA_HIT_FIELDS } from '@shared/watcherTools'
import { MAX_HITS, type OutsideSource } from '@shared/outsideSearch'

export interface SearchCall {
  source: OutsideSource
  tool: string
  input: Record<string, unknown>
  /** It is the question for what is under this issue, and no search for words. */
  epic?: string
}

/** What can be a word. A mark counts only between two of its letters, and a colon, a quote, a backslash or a star never. */
const PART = /[\p{L}\p{M}\p{N}]+(?:[-_.'/][\p{L}\p{M}\p{N}]+)*/gu
const PLAIN = /^[\p{L}\p{M}\p{N}]+$/u
const LINK_START = /^https?:\/\//i
/** `file.ts:42`, and with a column too: a word, and one or two numbers. */
const PLACE = /^(\S*?[^\s:]):(\d+)(?::(\d+))?$/
const parts = (word: string): string[] => PLACE.exec(word)?.slice(1).filter((part) => part !== undefined) ?? [word]

/**
 * The words as both searches take them. Letters and digits stand alone, and are found in their other forms too; anything else is a
 * phrase in quotes. Slack's filters need a colon (`from:me`), and Jira's operators are in capitals (`OR`); neither is left. Both
 * searches take small letters and capitals for the same.
 */
export const outsideWords = (words: readonly string[]): string[] => {
  const typed = words.flatMap((w) => parts(w.replace(LINK_START, '').replaceAll('\u2019', "'")))
  const cleaned = typed.map((w) => (w.normalize('NFC').toLowerCase().match(PART) ?? []).join(' ')).filter((w) => w !== '')
  return [...new Set(cleaned)].map((w) => (PLAIN.test(w) ? w : `"${w}"`))
}

export const slackCall = (tool: string, words: readonly string[]): SearchCall => ({
  source: 'slack',
  tool,
  input: { keywords: [...words], content_types: 'messages', include_context: false, response_format: 'detailed', sort: 'timestamp', sort_dir: 'desc', limit: MAX_HITS }
})

/** The key, when one issue key is all that was typed. In capitals, as Jira writes it: `utf-8` and `covid-19` are words. */
export const issueKeyIn = (words: readonly string[]): string | undefined => {
  const [word = ''] = words
  return words.length === 1 && ISSUE_KEY_PATTERN.test(word) && outsideWords(words)[0] === `"${word.toLowerCase()}"` ? word : undefined
}

/**
 * The quotes of a phrase stand in a text of the query, so each has a backslash (Atlassian's page on the text field). That field does
 * not cover the key of an issue, so `key` is asked for beside it.
 */
export const jqlFor = (words: readonly string[], key?: string): string => `${key === undefined ? '' : `key = "${key}" OR `}text ~ "${words.join(' ').replaceAll('"', '\\"')}" ORDER BY updated DESC`
const JQL = /^(?:key = "([A-Z][A-Z0-9_]+-[0-9]+)" OR )?text ~ "((?:[^"\\]|\\")+)" ORDER BY updated DESC$/
/** Whether a query has the form of the one above: words, and a key only beside the very same word. */
export function isJqlOfApp(jql: string): boolean {
  const [, key, text] = JQL.exec(jql) ?? []
  return text !== undefined && (key === undefined || text === `\\"${key.toLowerCase()}\\"`)
}

/** What stands right below an issue. By Atlassian's words `parent` took the place of "Epic Link" in company-managed projects too (February 2024). Not tried on a real one. */
export const epicJql = (key: string): string => `parent = "${key}" ORDER BY updated DESC`
/** One page of the connector, half of what it can give: Claude Code leaves an answer of over 50,000 characters in a file. */
export const EPIC_PAGE = 50
/** `site`: that of the epic. */
export const epicCall = (tool: string, site: string, key: string): SearchCall => ({
  source: 'jira',
  epic: key,
  tool,
  input: { cloudId: site, jql: epicJql(key), fields: [...JIRA_HIT_FIELDS, 'assignee'], maxResults: EPIC_PAGE }
})

/** `site`: the address of the Jira site, such as team.atlassian.net. */
export const jiraCall = (tool: string, site: string, words: readonly string[], key?: string): SearchCall => ({
  source: 'jira',
  tool,
  input: { cloudId: site, jql: jqlFor(words, key), fields: [...JIRA_HIT_FIELDS], maxResults: MAX_HITS }
})
