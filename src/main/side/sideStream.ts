// Reads the output of a side conversation, line by line. First of all it holds the run to what it may be: each line in which Claude
// Code says what it has must name no tool but the three that read and the one that was lent to it (codeTool/codeLoan.ts), and no other MCP server. Nothing is read before such a line has come.
// And an answer is only ever the turn of its own question: Claude Code can begin others by itself, and it names the question in the
// first line of an answer and in its last (Agent SDK reference, `user_message_uuid`).
import { plainParagraphs, plainText } from '@shared/sanitize'
import { shorten } from '@shared/text'
import { createToolWatch, doingOf, isJson, listOf, type Json } from '../claude/toolWatch'
import { takePanel, type Panel } from './sidePanel'

/** Of one answer, as it is shown and kept. */
export const MAX_ANSWER_CHARS = 30_000
/** Of one answer, as it comes. One that goes on after this is ended. */
const MAX_RAW_CHARS = 200_000
const MAX_SAID_CHARS = 300

export interface Used {
  usd: number
  tokens: number
}

/** `stop`: the process must end now, and `why` is shown. `over`: the answer has ended; without `failure` it is a good one. */
export type SideNews = { is: 'words' } | { is: 'doing' } | { is: 'stop'; why: string } | { is: 'over'; failure?: string; used?: Used }

export interface SideReader {
  /** For the next question, by the id that goes to Claude Code with it. Without one no turn may begin. */
  begin(question: string): void
  take(line: string): SideNews[]
  /** As it is shown. */
  answer(): { text: string; panel?: Panel }
  doing(): string | undefined
  /** Claude has begun to answer, so what was before the question has been read. */
  hasBegun(): boolean
}

const NOT_ASKED = 'Claude Code began with something else than this question, so the app ended it. Ask again.'

const DOING = { Read: 'Reading', Grep: 'Searching for', Glob: 'Looking for', code: 'Looking up' }

/** Claude Code puts an error in Claude's place. The last line has it too. */
const isError = (line: Json): boolean => line['isApiErrorMessage'] === true || typeof line['error'] === 'string' || (isJson(line['message']) && line['message']['model'] === '<synthetic>')

/** Tabs would each be one space otherwise, and code would lose its shape. */
const plain = (text: string): string => plainParagraphs(text.replace(/\t/g, '  '))

/** One message of an answer. The same words come in pieces and then whole: the whole ones count. */
interface Message {
  id: string
  pieces: Map<number, string>
  whole: string[]
}

/** The questions that a line says it belongs to. */
const namedIn = (line: Json): unknown[] => [line['user_message_uuid'], ...(Array.isArray(line['user_message_uuids']) ? line['user_message_uuids'] : [])].filter((id) => typeof id === 'string')

/** `hasCode`: it was started with the tool that asks the code index. */
export function createSideReader({ hasCode = false }: { hasCode?: boolean } = {}): SideReader {
  const watch = createToolWatch('side conversation', { hasCode })
  let isChecked = false
  /** What is asked, until its answer has ended. */
  let question: string | undefined
  /** The turn that runs has said that it is the question's. */
  let isOwn = false
  let messages: Message[] = []
  let doing: string | undefined
  /** What the last line said when no message has words. */
  let atEnd = ''
  let size = 0
  let before: Used = { usd: 0, tokens: 0 }

  function messageOf(id: unknown): Message {
    const known = typeof id === 'string' ? messages.find((m) => m.id === id) : messages.at(-1)
    if (known) return known
    // A message that was broken off, and is begun again under another name: its pieces would be there twice.
    for (const m of messages) for (const at of [...m.pieces.keys()].slice(m.whole.length)) m.pieces.delete(at)
    const next: Message = { id: typeof id === 'string' ? id : '', pieces: new Map(), whole: [] }
    messages.push(next)
    return next
  }

  function addWords(): SideNews[] {
    if (size > MAX_RAW_CHARS) return [{ is: 'stop', why: 'The answer did not end, so the app ended it.' }]
    doing = undefined
    return [{ is: 'words' }]
  }

  function piece(e: Json): SideNews[] {
    if (e['type'] === 'message_start') messageOf(isJson(e['message']) ? e['message']['id'] : undefined)
    const delta = isJson(e['delta']) ? e['delta'] : {}
    if (e['type'] !== 'content_block_delta' || delta['type'] !== 'text_delta' || typeof delta['text'] !== 'string') return []
    const { pieces } = messageOf(undefined)
    const at = typeof e['index'] === 'number' ? e['index'] : 0
    pieces.set(at, (pieces.get(at) ?? '') + delta['text'])
    size += delta['text'].length
    return addWords()
  }

  function whole(line: Json, blocks: Json[]): SideNews[] {
    const message = isJson(line['message']) ? line['message'] : {}
    if (isError(line)) return []
    return blocks.flatMap((b): SideNews[] => {
      if (b['type'] === 'tool_use') {
        if (!watch.isAllowed(b['name'])) return []
        doing = doingOf(b, DOING)
        return [{ is: 'doing' }]
      }
      if (b['type'] !== 'text' || typeof b['text'] !== 'string') return []
      const { whole, pieces } = messageOf(message['id'])
      size += Math.max(0, b['text'].length - ([...pieces.values()][whole.length]?.length ?? 0))
      whole.push(b['text'])
      return addWords()
    })
  }

  /** What was used since the last answer: it counts on while the process lives. `total_cost_usd` has the main session's as well. */
  function usedOf(modelUsage: unknown): Used | undefined {
    if (!isJson(modelUsage)) return undefined
    const all = listOf(Object.values(modelUsage))
    if (all.length === 0) return undefined
    const sum = (...keys: string[]): number => all.reduce((n, m) => keys.reduce((k, key) => k + (typeof m[key] === 'number' ? m[key] : 0), n), 0)
    const now: Used = { usd: sum('costUSD'), tokens: sum('inputTokens', 'outputTokens', 'cacheReadInputTokens', 'cacheCreationInputTokens') }
    const used = { usd: now.usd - before.usd, tokens: now.tokens - before.tokens }
    before = now
    return used
  }

  /** Whether a line of a turn is one of the question's own. */
  function belongs(line: Json): boolean {
    if (question === undefined) return false
    const named = namedIn(line)
    if (named.length > 0) isOwn = named.includes(question)
    return isOwn
  }

  function over(line: Json): SideNews[] {
    question = undefined
    isOwn = false
    const said = typeof line['result'] === 'string' ? line['result'] : ''
    const used = usedOf(line['modelUsage'])
    doing = undefined
    if (line['subtype'] === 'success' && line['is_error'] !== true) {
      atEnd = said
      return [{ is: 'over', ...(used && { used }) }]
    }
    const errors = Array.isArray(line['errors']) ? line['errors'].filter((e) => typeof e === 'string').join('; ') : ''
    const why = shorten(plainText(errors || said || String(line['subtype'])), MAX_SAID_CHARS)
    return [{ is: 'over', failure: `Claude Code could not answer: ${why}`, ...(used && { used }) }]
  }

  return {
    begin(id) {
      question = id
      isOwn = false
      messages = []
      doing = undefined
      atEnd = ''
      size = 0
    },
    take(text) {
      let line: unknown
      try {
        line = JSON.parse(text)
      } catch {
        return []
      }
      if (!isJson(line)) return []
      const { type } = line
      if (type === 'system') {
        if (line['subtype'] !== 'init') return []
        // Each turn begins with this line.
        const why = watch.tooMuch(line) ?? (question === undefined ? NOT_ASKED : undefined)
        isChecked = why === undefined
        return why === undefined ? [] : [{ is: 'stop', why }]
      }
      const isFailure = type === 'result' && (line['subtype'] !== 'success' || line['is_error'] === true)
      if (!isChecked && !isFailure && ['stream_event', 'assistant', 'user', 'result'].includes(type as string)) return [{ is: 'stop', why: watch.tooMuch({})! }]
      const notAsked: SideNews[] = [{ is: 'stop', why: NOT_ASKED }]
      // One that failed can have failed before the question was looked at.
      if (type === 'result') return belongs(line) || (isFailure && question !== undefined && namedIn(line).length === 0) ? over(line) : notAsked
      const event = type === 'stream_event' && isJson(line['event']) ? line['event'] : undefined
      const blocks = event ? listOf([event['content_block']]) : type === 'assistant' && isJson(line['message']) ? listOf(line['message']['content']) : []
      const ran = watch.ranOther(line, blocks)
      if (ran !== undefined) return [{ is: 'stop', why: ran }]
      // Of a helper: there is none, and its words would be no answer.
      if (typeof line['parent_tool_use_id'] === 'string') return []
      if (event ? event['type'] !== 'ping' : type === 'assistant' && !isError(line)) {
        if (!belongs(line)) return notAsked
      }
      return event ? piece(event) : whole(line, blocks)
    },
    answer() {
      const texts = messages.flatMap(({ pieces, whole }) => {
        const inPieces = [...pieces.entries()].sort(([a], [b]) => a - b).map(([, t]) => t)
        return Array.from({ length: Math.max(inPieces.length, whole.length) }, (_, i) => plain(whole[i] ?? inPieces[i]!).trimEnd()).filter((t) => t !== '')
      })
      const { text: last, panel } = takePanel(texts.pop() ?? plain(atEnd))
      const words = [...texts, last].filter((t) => t !== '')
      return { text: shorten(words.join('\n\n'), MAX_ANSWER_CHARS), ...(panel && { panel }) }
    },
    doing: () => doing,
    hasBegun: () => isOwn
  }
}
