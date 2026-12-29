// One look of the small model: a run of Claude Code that has no tool and no MCP server, gets the tickets with its question, and gives one answer in a
// given form. It is held to that by what it says of itself (claude/toolWatch.ts), and to a Haiku: where an organisation does not allow that one Claude
// Code takes another by itself (model-config docs), which would cost many times as much.
import { mkdir } from 'node:fs/promises'
import type { Match } from '@shared/matches'
import { plainText } from '@shared/sanitize'
import { shorten } from '@shared/text'
import { buildMatchArgs, buildSideEnv, withEffort } from '../claude/args'
import type { Capabilities } from '../claude/capabilities'
import { failureOf, resultLine, startHeadless, type HeadlessEnd, type HeadlessRun } from '../claude/headless'
import { createToolWatch, isJson, listOf, type Json } from '../claude/toolWatch'
import { MATCH_PROMPT, MATCH_SCHEMA, readMatches, type MatchList } from './matchPrompt'

const ITS = { model: 'haiku', effort: 'medium' } as const
const ANSWERS = 'StructuredOutput'
export const LOOK_MS = 2 * 60_000

export const NO_HAIKU = 'Your Claude Code has no Haiku, the small model that this is made for. So only the fixed rules look, and no other model is used.'
const SAID = {
  noClaude: 'Claude Code was not found on this Mac.',
  old: 'This Claude Code is too old for it: update it.',
  unusable: 'Claude’s answer could not be used.',
  stopped: 'It was stopped.',
  long: 'Claude needed more than two minutes, so the app ended it.',
  limit: 'Your Claude limit is reached.',
  signedOut: 'Claude Code is not signed in: start it in a terminal, and sign in with /login.',
  busy: 'Claude is busy just now.'
}

/** `hasNoHaiku`: nothing is to be tried again by itself. `wasAnswer`: Claude has answered, and would with the same list in the same way. */
export type Looked = { found: Match[] } | { problem: string; hasNoHaiku?: true; wasAnswer?: true }
export interface MatchRunner {
  /** Never rejects. `signal`: ends it, also before it has begun. */
  look(list: MatchList, signal: AbortSignal): Promise<Looked>
  /** For a quit: ends what runs, and starts nothing any more. */
  stop(): Promise<unknown> | undefined
}
export interface MatchRunDeps {
  claude(): Promise<{ binary: string | null; caps: Capabilities | null }>
  /** An empty folder of its own. */
  cwd: string
  /** How a run ended and what it cost, and no word of a ticket. */
  log(message: string): void
  env?: NodeJS.ProcessEnv
  start?: typeof startHeadless
  timeoutMs?: number
}

const isHaiku = (model: unknown): boolean => typeof model === 'string' && /haiku/i.test(model)

function whyNone(said: string, error: string | undefined): { problem: string; hasNoHaiku?: true } {
  if (/issue with the selected model/i.test(said) || error === 'model_not_found') return { problem: NO_HAIKU, hasNoHaiku: true }
  if (/not your usage limit|overloaded/i.test(said) || error === 'overloaded') return { problem: SAID.busy }
  if (/hit your .*limit|usage limit|limit reached/i.test(said) || error === 'rate_limit') return { problem: SAID.limit }
  if (/\/login|not logged in|invalid api key|failed to authenticate/i.test(said) || error === 'authentication_failed') return { problem: SAID.signedOut }
  if (/unknown option/i.test(said)) return { problem: SAID.old }
  return { problem: `Claude Code could not look: ${shorten(plainText(said.slice(0, 3000)), 200)}` }
}

/** Reads the output line by line. `take` says whether the run must end now. */
function createReader() {
  const watch = createToolWatch('look for matches', { answers: ANSWERS, tools: [] })
  let isChecked = false
  let hasHaiku = false
  let stopped: { problem: string; hasNoHaiku?: true } | undefined
  let error: string | undefined
  let last: Json | undefined
  const stop = (why: typeof stopped): boolean => {
    stopped = why
    return true
  }
  /** One that is named and is no Haiku. What stands in Claude's place after an error names none that there is. */
  const isOther = (model: unknown): boolean => {
    if (isHaiku(model)) hasHaiku = true
    return typeof model === 'string' && !isHaiku(model) && model !== '<synthetic>'
  }
  return {
    take(text: string): boolean {
      if (stopped) return false
      let line: unknown
      try {
        line = JSON.parse(text)
      } catch {
        return false
      }
      if (!isJson(line)) return false
      const { type } = line
      if (type === 'system') {
        if (line['subtype'] !== 'init') return false
        const problem = watch.tooMuch(line)
        if (problem !== undefined) return stop({ problem })
        isChecked = true
        return isOther(line['model']) && stop({ problem: NO_HAIKU, hasNoHaiku: true })
      }
      const isFailure = type === 'result' && (line['subtype'] !== 'success' || line['is_error'] === true)
      if (!isChecked && !isFailure && ['assistant', 'user', 'result'].includes(type as string)) return stop({ problem: watch.tooMuch({})! })
      if (type === 'result') {
        last = line
        if (isJson(line['modelUsage'])) Object.keys(line['modelUsage']).forEach(isOther)
        return false
      }
      const message = type === 'assistant' && isJson(line['message']) ? line['message'] : {}
      if (isOther(message['model'])) return stop({ problem: NO_HAIKU, hasNoHaiku: true })
      const problem = watch.ranOther(line, listOf(message['content']))
      if (typeof line['error'] === 'string') error = line['error']
      return problem !== undefined && stop({ problem })
    },
    end(how: HeadlessEnd): { answer: unknown } | Exclude<Looked, { found: Match[] }> {
      if (stopped) return stopped
      if (how.processError !== undefined) return { problem: 'Claude Code could not be started.' }
      if (how.killed) return { problem: how.killed === 'timeout' ? SAID.long : SAID.stopped }
      if (last?.['subtype'] === 'error_max_structured_output_retries') return { problem: SAID.unusable, wasAnswer: true }
      const said = failureOf(how, resultLine.safeParse(last).data)
      if (said !== undefined) return whyNone(said, error)
      return hasHaiku ? { answer: last?.['structured_output'] } : { problem: 'Claude Code did not say which model has looked, so its answer does not count.' }
    },
    forLog(): string {
      const usd = last?.['total_cost_usd']
      return `Matches: ${last ? plainText(String(last['subtype'])).slice(0, 80) : 'no last line'}${typeof usd === 'number' ? `, ${usd.toFixed(4)} USD at list price` : ''}`
    }
  }
}

export function createMatchRunner(d: MatchRunDeps): MatchRunner {
  let running: HeadlessRun | undefined
  let isStopped = false

  async function look(list: MatchList, signal: AbortSignal): Promise<Looked> {
    const { binary, caps } = await d.claude()
    if (binary === null) return { problem: SAID.noClaude }
    if (!caps?.sideChat) return { problem: SAID.old }
    await mkdir(d.cwd, { recursive: true, mode: 0o700 })
    if (isStopped || signal.aborted) return { problem: SAID.stopped }
    const reader = createReader()
    const run = (d.start ?? startHeadless)({
      kind: 'matches',
      binary,
      args: buildMatchArgs({ systemPrompt: MATCH_PROMPT, schema: MATCH_SCHEMA, ...ITS }),
      cwd: d.cwd,
      // What the user has written for Claude about their code is of no use here, and would be paid for each time (env-vars docs).
      env: { ...withEffort(buildSideEnv(d.env ?? process.env), ITS.effort), CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1' },
      input: list.text,
      timeoutMs: d.timeoutMs ?? LOOK_MS,
      isGuarded: true,
      onLine: (line) => void (reader.take(line) && run.cancel())
    })
    running = run
    signal.addEventListener('abort', run.cancel, { once: true })
    const how = await run.done
    signal.removeEventListener('abort', run.cancel)
    running = undefined
    d.log(reader.forLog())
    const end = reader.end(how)
    if ('problem' in end) return end
    const found = readMatches(end.answer, list)
    return found ? { found } : { problem: SAID.unusable, wasAnswer: true }
  }

  return {
    look: (list, signal) => look(list, signal).catch((): Looked => ({ problem: 'Claude Code could not be started.' })),
    stop() {
      isStopped = true
      running?.cancel()
      return running?.done
    }
  }
}
