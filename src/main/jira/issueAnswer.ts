// What the Jira connector answered to the one call that creates an issue, read strictly. Nobody has seen its answer to one that was
// made, so only a key that Jira gives in a field of that name counts. Whatever else comes back may have been made. Pure.
import { isIssueOf, type JiraProject } from '@shared/newTicket'
import { plainText } from '@shared/sanitize'
import { shorten } from '@shared/text'
import { textsOf } from '../claude/headless'
import { objectsIn, speaksOfError } from '../search/answers'
import { refusalIn } from './jiraCloud'

/** `refused`: in Jira's words. `isHintAlone`: only the connector's hint says so, and Jira has to be asked before anybody relies on it. */
export type IssueAnswer = { is: 'made'; key: string; status?: string } | { is: 'refused'; said: string; isHintAlone?: true } | { is: 'unsure' }

/** An input that its schema does not take, in the words of an MCP server or of Claude Code: the call was not made. */
const BAD_INPUT = /input ?validation ?error|invalid arguments for tool/i
/** Its own words when only something beside the issue went wrong, as its sprint. */
const EXISTS = /do not create|already (?:been )?created|was created|created (?:successfully|but)/i

const clean = (s: string): string => shorten(plainText(s), 300)

const KEYS = /[A-Z][A-Z0-9_]+-[0-9]+/g

/** `known`: keys that the user's tickets had before the click, or that he wrote himself. None of these is a new one. */
export function readIssueAnswer(answer: { isError: boolean; content: unknown }, of: { project: JiraProject; known: ReadonlySet<string> }): IssueAnswer {
  const texts = textsOf(answer.content)
  const objects = texts.flatMap(objectsIn) as Array<Record<string, unknown>>
  const keys = new Set(objects.flatMap((o) => (typeof o['key'] === 'string' && isIssueOf(of.project, o['key']) ? [o['key']] : [])))
  const [key] = keys
  if (!answer.isError && key !== undefined && keys.size === 1 && !of.known.has(key)) return { is: 'made', key }
  if (keys.size > 0 || !(answer.isError || speaksOfError(texts))) return { is: 'unsure' }
  const said = texts.join(' ')
  // An error that names a new issue of the project may well speak of the one that it made.
  const isNamed = (said.match(KEYS) ?? []).some((k) => isIssueOf(of.project, k) && !of.known.has(k))
  if (isNamed || EXISTS.test(said)) return { is: 'unsure' }
  const refusal = refusalIn(said)
  if (refusal) return { is: 'refused', said: refusal.said }
  const hint = objects.map((o) => o['repairHint']).find((h) => typeof h === 'string')
  const isInput = BAD_INPUT.test(said)
  if (hint === undefined && !/\brepairHint\b/.test(said) && !isInput) return { is: 'unsure' }
  const words = objects.flatMap((o) => ['message', 'error'].map((name) => o[name])).filter((w) => typeof w === 'string')
  return { is: 'refused', said: clean([words[0], hint].filter((w) => w !== undefined).join(' ') || said), ...(!isInput && { isHintAlone: true as const }) }
}
