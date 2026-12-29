// What the answer of a connector or of Jira says beside its hits. An empty one is "nothing found" only when nothing here speaks
// against that (slackHits.ts, jiraHits.ts).

/** How deep an answer is looked into: a connector wraps its lists in objects of its own. */
const DEPTH = 6
/** In a text that is no JSON, such as a notice beside the answer. */
const ERROR_WORDS = /\b(?:errors?|failed|failure|rate.?limit(?:ed)?)\b/i

/** Undefined for a text that is no JSON. */
function parsed(text: string): { json: unknown } | undefined {
  try {
    return { json: JSON.parse(text) }
  } catch {
    return undefined
  }
}

/** Each object of a JSON text, the outermost first. What stands inside of a string is none. */
export function objectsIn(text: string): object[] {
  let level: unknown[] = [parsed(text)?.json]
  const found: object[] = []
  for (let i = 0; i < DEPTH; i++) {
    const objects = level.filter((o) => typeof o === 'object' && o !== null)
    found.push(...objects)
    level = objects.flatMap((o) => Object.values(o) as unknown[])
  }
  return found
}

/** Not an empty text, list or object, and not `false` or `null`. */
const saysSomething = (value: unknown): boolean => (typeof value === 'object' && value !== null ? Object.keys(value).length > 0 : Boolean(value))
const isError = ([name, value]: [string, unknown]): boolean => (/error/i.test(name) && saysSomething(value)) || (/^(?:ok|success)$/i.test(name) && value === false)

/** Whether an answer without hits speaks of an error, in a field or in words beside it. */
export const speaksOfError = (texts: readonly string[]): boolean =>
  texts.some((text) => objectsIn(text).some((o) => Object.entries(o).some(isError)) || (!parsed(text) && ERROR_WORDS.test(text)))

/** The connector's own words for it (seen on 25 Dec 2026). They name no key, but a query of the app never has more than one. */
const NO_SUCH_ISSUE = 'JQL validation failed: Issue does not exist or you do not have permission to see it.'

/**
 * Whether an error is Jira's sentence that there is no issue with this key, and nothing else: another message beside it, or one for a
 * field, says that more went wrong. The connector can have Jira's answer in a text of its own, where each quote has a backslash.
 * `field`: the one that the query asks for by that key.
 */
export function saysNoSuchKey(said: string, key: string, field = 'key'): boolean {
  const text = said.replace(/\\+u0027/gi, "'").replaceAll('\\', '')
  const messages = [...text.matchAll(/"message"\s*:\s*"([^"]*)"/g)].map(([, m]) => m)
  if (messages.length > 0 && messages.every((m) => m === NO_SUCH_ISSUE) && !text.includes('"errorMessages"')) return true
  const sentence = `An issue with key '${key}' does not exist for field '${field}'`
  if (!text.includes(sentence) || /"errors"\s*:\s*\{\s*"/.test(text)) return false
  return [...text.matchAll(/"errorMessages"\s*:\s*\[([^\]]*)\]/g)].every(([, list = '']) => list.replace(sentence, '').replace(/["\s.]/g, '') === '')
}
