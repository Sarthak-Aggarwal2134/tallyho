// What one run of Claude Code took, from its own output. Every run in the background goes by here: `startHeadless()` has a meter for each,
// and the conversation beside a ticket one for each of its processes. A meter never throws, and nobody waits for it.
import * as z from 'zod'
import type { AppRun, RunKind } from '@shared/appUsage'
import { MODEL_PATTERN } from '@shared/modelChoice'
import { NO_TOKENS, priceOf, type Tokens } from '@shared/prices'

const count = z.number().int().min(0).catch(0)
const usage = z.object({
  input_tokens: count,
  output_tokens: count,
  cache_read_input_tokens: count,
  cache_creation_input_tokens: count,
  cache_creation: z.object({ ephemeral_5m_input_tokens: count }).optional().catch(undefined)
})
const answerLine = z.object({ type: z.literal('assistant'), message: z.object({ id: z.string(), model: z.string().catch(''), usage }) })
const ofModel = z.object({ inputTokens: count, outputTokens: count, cacheReadInputTokens: count, cacheCreationInputTokens: count, costUSD: z.number().min(0).optional().catch(undefined) })
const endLine = z.object({
  type: z.literal('result'),
  is_error: z.boolean().optional().catch(undefined),
  total_cost_usd: z.number().min(0).optional().catch(undefined),
  modelUsage: z.record(z.string(), ofModel).optional().catch(undefined)
})

let listener: ((run: AppRun) => void) | undefined
/** Who keeps them. One at a time. */
export const onAppRun = (cb: ((run: AppRun) => void) | undefined): void => void (listener = cb)

type Sum = Tokens & { usd: number | undefined }
const total = (t: Tokens): number => t.input + t.output + t.read + t.written
const KINDS = ['input', 'output', 'read', 'written', 'writtenShort'] as const
const joined = (a: Tokens, b: Tokens, by: (a: number, b: number) => number): Tokens => Object.fromEntries(KINDS.map((k) => [k, by(a[k], b[k])])) as unknown as Tokens

export interface Meter {
  take(line: string): void
  /** The process is gone. What it took since its last answer counts too. */
  end(how: AppRun['end']): void
}

export function startMeter(kind: RunKind, now: () => number = Date.now): Meter {
  let began: number | undefined = now()
  /** Of each message its numbers: one message comes in several lines, each with the numbers so far. */
  let messages = new Map<string, { model: string; tokens: Tokens }>()
  /** What Claude Code said at the end of the last answer: it counts on for as long as the process lives. */
  let before: Sum = { ...NO_TOKENS, usd: 0 }
  let isFirst = true

  function put(sum: Sum, model: string | undefined, end: AppRun['end']): void {
    const at = began ?? now()
    began = undefined
    messages = new Map()
    // It ended before a model was asked, as a check of Teams without a sign-in does.
    if (total(sum) === 0) return
    const { input, output, read, written, usd } = sum
    listener?.({ at, ms: Math.max(0, now() - at), kind, ...(model !== undefined && MODEL_PATTERN.test(model) && { model }), input, output, read, written, ...(usd !== undefined && { usd }), end })
  }

  function counted(): { sum: Sum; model?: string } {
    let sum: Sum = { ...NO_TOKENS, usd: 0 }
    for (const { model, tokens } of messages.values()) {
      const usd = priceOf(model, tokens)
      sum = { ...joined(sum, tokens, (a, b) => a + b), usd: sum.usd === undefined || usd === undefined ? undefined : sum.usd + usd }
    }
    const model = [...messages.values()].at(-1)?.model
    return { sum, ...(model !== undefined && { model }) }
  }

  function said({ modelUsage = {}, total_cost_usd: all, is_error }: z.infer<typeof endLine>): void {
    const end = is_error ? 'failed' : 'done'
    const models = Object.entries(modelUsage)
    const own = counted()
    if (models.length === 0) {
      // Its own price counts. Not in a conversation beside a ticket: there it has that of the ticket's session in it.
      const usd = isFirst && kind !== 'side' && all !== undefined ? all : own.sum.usd
      isFirst = false
      return put({ ...own.sum, usd }, own.model, end)
    }
    isFirst = false
    const add = (key: 'inputTokens' | 'outputTokens' | 'cacheReadInputTokens' | 'cacheCreationInputTokens'): number => models.reduce((n, [, m]) => n + m[key], 0)
    const now: Sum = {
      input: add('inputTokens'), output: add('outputTokens'), read: add('cacheReadInputTokens'), written: add('cacheCreationInputTokens'), writtenShort: 0,
      usd: models.some(([, m]) => m.costUSD === undefined) ? undefined : models.reduce((n, [, m]) => n + m.costUSD!, 0)
    }
    const since: Sum = { ...joined(now, before, (a, b) => Math.max(0, a - b)), usd: now.usd === undefined || before.usd === undefined ? own.sum.usd : Math.max(0, now.usd - before.usd) }
    before = now
    put(since, own.model ?? models.toSorted(([, a], [, b]) => (b.costUSD ?? 0) - (a.costUSD ?? 0))[0]![0], end)
  }

  /** Behind everything that can go wrong in it stands somebody else's run. */
  function safely(fn: () => void): void {
    if (!listener) return
    try {
      fn()
    } catch (err) {
      console.error('Usage of the app', err)
    }
  }

  return {
    take: (line) =>
      safely(() => {
        began ??= now()
        // Inside a text a quote has a `\` before it, so words of a message are none of these.
        if (!line.includes('"usage"') && !line.includes('"modelUsage"') && !line.includes('"total_cost_usd"')) return
        const json: unknown = JSON.parse(line)
        const answer = answerLine.safeParse(json).data?.message
        if (answer) {
          const { usage: u, id, model } = answer
          const short = Math.min(u.cache_creation?.ephemeral_5m_input_tokens ?? 0, u.cache_creation_input_tokens)
          const tokens: Tokens = { input: u.input_tokens, output: u.output_tokens, read: u.cache_read_input_tokens, written: u.cache_creation_input_tokens, writtenShort: short }
          // One that Claude Code has written itself, as an error, took nothing.
          if (total(tokens) > 0) messages.set(id, { model, tokens: joined(messages.get(id)?.tokens ?? NO_TOKENS, tokens, Math.max) })
          return
        }
        const end = endLine.safeParse(json).data
        if (end) said(end)
      }),
    end: (how) =>
      safely(() => {
        const { sum, model } = counted()
        put(sum, model, how)
      })
  }
}
