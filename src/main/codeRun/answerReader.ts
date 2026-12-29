// Reads the output of a run whose answer has a form, line by line. First of all it holds the run to what it may be (claude/toolWatch.ts): nothing is
// believed before a line has said that it has the three tools that read, the one that was lent to it (codeTool/codeLoan.ts), and no other MCP server. Its
// answer is the one that Claude Code itself has held to the form (`structured_output` of the last line, headless docs), never what stands in a call. Why
// there is none is said in one sentence, in the words of whoever started it (`AnswerWords`).
import { CODE_TOOL } from '@shared/codeTool'
import { plainText } from '@shared/sanitize'
import { shorten } from '@shared/text'
import { failureOf, resultLine, type HeadlessEnd } from '../claude/headless'
import { createToolWatch, doingOf, isJson, listOf, type Json } from '../claude/toolWatch'

/** Claude Code adds this tool by itself when the answer has a form, and names it in its first line (Agent SDK, structured outputs). */
const ANSWERS = 'StructuredOutput'
const DOING = { Read: 'Reads', Grep: 'Searches for', Glob: 'Looks for', code: 'Looks up' }
const MAX_SAID_CHARS = 300

/** `stop`: the run must end now. */
export type AnswerNews = { is: 'stop'; why: string } | { is: 'doing'; what: string }

export interface AnswerReader {
  take(line: string): AnswerNews | undefined
  /** Once the run is over: what Claude answered, unchecked, or what the user can do. */
  end(how: HeadlessEnd): { answer: unknown } | { failure: string }
  /** How it ended, what it did and what it cost, in numbers alone. It is shown nowhere. */
  forLog(): string
}

/** Why there is no answer, each as one sentence that says what to do. */
export interface AnswerWords {
  /** What the run is, as in "The drawing used another tool". */
  who: string
  noForm: string
  busy: string
  limit: string
  signIn: string
  /** What it was given is too long for Claude. */
  tooLong: string
  model: string
  old: string
  /** It went on for longer than it may. */
  tooSlow: string
  /** Before the words of Claude Code itself. */
  failed: string
}
/** By Claude Code's own words, or by the name that it gives an error (Agent SDK, SDKAssistantMessageError). The first that fits counts. */
const KNOWN: ReadonlyArray<[words: RegExp, error: string | undefined, say: keyof AnswerWords]> = [
  [/not your usage limit|overloaded/i, 'overloaded', 'busy'],
  [/hit your .*limit|usage limit|limit reached/i, 'rate_limit', 'limit'],
  [/\/login|not logged in|invalid api key|failed to authenticate/i, 'authentication_failed', 'signIn'],
  [/prompt is too long|input is too long/i, undefined, 'tooLong'],
  [/issue with the selected model/i, 'model_not_found', 'model'],
  [/unknown option/i, undefined, 'old']
]

/** Of each model that answered (`modelUsage`, Agent SDK reference): what it was told, what it wrote, and what came out of the cache and went into it. */
function tokensOf(usage: unknown): string[] {
  if (!isJson(usage)) return []
  return Object.entries(usage).flatMap(([model, its]) => {
    if (!isJson(its)) return []
    const of = (key: string): string => (typeof its[key] === 'number' ? its[key].toLocaleString('en-US') : '?')
    return [`${plainText(model).slice(0, 60)}: ${of('inputTokens')} tokens in, ${of('outputTokens')} out, ${of('cacheReadInputTokens')} from the cache, ${of('cacheCreationInputTokens')} into it`]
  })
}

/** `hasCode`: it was started with the tool that asks the code index. */
export function createAnswerReader(words: AnswerWords, { hasCode = false }: { hasCode?: boolean } = {}): AnswerReader {
  const watch = createToolWatch(words.who, { answers: ANSWERS, hasCode })
  let isChecked = false
  let stopped: string | undefined
  /** What Claude Code calls the error that stands in Claude's place. */
  let error: string | undefined
  let last: Json | undefined
  /** How often each tool was called, and which files were read. */
  const [calls, files] = [new Map<string, number>(), new Set<string>()]
  let readAgain = 0

  const stop = (why: string): AnswerNews => {
    stopped = why
    return { is: 'stop', why }
  }

  function whyNone(said: string): string {
    const [, , known] = KNOWN.find(([its]) => its.test(said)) ?? KNOWN.find(([, name]) => name !== undefined && name === error) ?? []
    return known !== undefined ? words[known] : `${words.failed}: ${shorten(plainText(said.slice(0, 10 * MAX_SAID_CHARS)), MAX_SAID_CHARS)}`
  }

  return {
    take(text) {
      if (stopped !== undefined) return undefined
      let line: unknown
      try {
        line = JSON.parse(text)
      } catch {
        return undefined
      }
      if (!isJson(line)) return undefined
      const { type } = line
      if (type === 'system') {
        if (line['subtype'] !== 'init') return undefined
        const why = watch.tooMuch(line)
        isChecked = why === undefined
        return why === undefined ? undefined : stop(why)
      }
      // One that failed can have failed before it had anything.
      const isFailure = type === 'result' && (line['subtype'] !== 'success' || line['is_error'] === true)
      if (!isChecked && !isFailure && ['stream_event', 'assistant', 'user', 'result'].includes(type as string)) return stop(watch.tooMuch({})!)
      if (type === 'result') {
        last = line
        return undefined
      }
      const blocks = type === 'assistant' && isJson(line['message']) ? listOf(line['message']['content']) : []
      for (const b of blocks) {
        if (b['type'] !== 'tool_use' || !watch.isAllowed(b['name'])) continue
        calls.set(b['name'] as string, (calls.get(b['name'] as string) ?? 0) + 1)
        const path = b['name'] === 'Read' && isJson(b['input']) ? b['input']['file_path'] : undefined
        if (typeof path !== 'string') continue
        if (files.has(path)) readAgain++
        files.add(path)
      }
      const ran = watch.ranOther(line, blocks)
      if (ran !== undefined) return stop(ran)
      if (typeof line['error'] === 'string') error = line['error']
      const call = blocks.findLast((b) => b['type'] === 'tool_use' && b['name'] !== ANSWERS && watch.isAllowed(b['name']))
      return call && { is: 'doing', what: doingOf(call, DOING) }
    },
    end(how) {
      if (stopped !== undefined) return { failure: stopped }
      if (how.processError !== undefined) return { failure: `Claude Code could not be started, try again: ${shorten(plainText(how.processError), MAX_SAID_CHARS)}` }
      if (how.killed) return { failure: how.killed === 'timeout' ? words.tooSlow : 'It was stopped.' }
      if (last?.['subtype'] === 'error_max_structured_output_retries') return { failure: words.noForm }
      const said = failureOf(how, resultLine.safeParse(last).data)
      if (said !== undefined) return { failure: whyNone(said) }
      const answer = last?.['structured_output']
      return answer === undefined || answer === null ? { failure: words.noForm } : { answer }
    },
    forLog() {
      const did = [...calls].filter(([name]) => name !== ANSWERS).map(([name, n]) => `${n} ${name === CODE_TOOL ? 'code' : name}${name === 'Read' && readAgain > 0 ? ` (${readAgain} of a file again)` : ''}`)
      if (!last) return ['no last line', ...did].join(', ')
      const { subtype, total_cost_usd: usd, num_turns: turns } = last
      const refused = listOf(last['permission_denials']).map((d) => d['tool_name'])
      return [
        plainText(String(subtype)).slice(0, 80),
        ...(typeof turns === 'number' ? [`${turns} turns`] : []),
        ...did,
        ...tokensOf(last['modelUsage']),
        ...(typeof usd === 'number' ? [`${usd.toFixed(4)} USD at list price`] : []),
        ...(refused.length > 0 ? [`refused: ${plainText(refused.join(', ')).slice(0, 200)}`] : [])
      ].join(', ')
    }
  }
}
