import { describe, expect, it } from 'vitest'
import type { Notice } from '@shared/alerts'
import type { TdEvent } from '@shared/events'
import { defaultNotifications } from '@shared/settings'
import { ALERT_WINDOW_MS, createAlertFeed, createAlertService, FLICKER_MS } from '../../src/main/alerts/alertService'

/**
 * Plays random sessions of one ticket through the real feed, and knows what no event says: which question a person has not
 * answered yet, and when the last work is over. That side is independent of the code.
 *
 * What the helpers do after an API error is a guess of the status (status.ts), and the notices follow the status. So the error
 * itself is always due, but until the next turn it is not judged whether the end of the last helper is told as a finish. Esc
 * and /clear only come while no helper works.
 */
interface Agent {
  id: string
  /** Its command: on screen as a question since then, or running. */
  call?: { id: string; askedAt?: number }
}

async function play(seed: number, steps: number): Promise<string | undefined> {
  let state = seed * 2_654_435_761 + 1
  const random = (n: number): number => {
    state = Math.imul(state ^ (state >>> 15), 2_246_822_519) + 0x9e37_79b9
    return ((state ^ (state >>> 13)) >>> 0) % n
  }
  const pick = <T,>(list: readonly T[]): T => list[random(list.length)]!

  let now = 0
  let front = random(2) === 0
  let frontAt = 0 // when the app was last in front
  let timers: Array<{ fn: () => void; at: number }> = []
  const glows: Array<Notice & { at: number }> = []
  const banners: Array<{ title: string; at: number }> = []
  const log: string[] = []
  let failure: string | undefined
  const fail = (what: string): void => void (failure ??= `seed ${seed}, ${now} ms: ${what}, after: ${log.join('; ')}`)

  const service = createAlertService({
    glow: (batch) => glows.push(...batch.map((n) => ({ ...n, at: now }))),
    notify: (n) => {
      if (front) fail(`a banner in front: ${n.title}`)
      banners.push({ title: n.title, at: now })
    },
    beep: () => undefined,
    setBadge: () => undefined,
    front: () => undefined,
    isInFront: () => front,
    settings: () => defaultNotifications,
    now: () => now,
    setTimer: (fn, ms) => {
      const timer = { fn, at: now + ms }
      timers.push(timer)
      return () => void (timers = timers.filter((t) => t !== timer))
    }
  })
  const feed = createAlertFeed({ store: { readEvents: async () => [], get: async () => ({ key: 'TD-1' }) }, service })

  const main: Agent = { id: 'main' }
  let helpers: Agent[] = []
  let turnOpen = false
  let guessed = false // the turn failed while helpers worked, and no other has begun
  let erredAt: number | undefined // until Main works again, or the person clears the conversation
  let ids = 0
  let clearedAt = 0 // a new conversation starts afresh: its first question is told at once
  const by = (a: Agent) => (a === main ? {} : { agentId: a.id, agentType: 'general-purpose' })

  const toldAt: number[] = []
  /** Never two notices of questions within 10 s in one conversation. */
  function noteQuestions(): void {
    for (const { at } of glows.filter((n) => n.kind === 'needs-you').slice(toldAt.length)) {
      const last = toldAt.at(-1)
      if (last !== undefined && last >= clearedAt && at - last < FLICKER_MS) fail(`questions were told at ${last} and ${at} ms`)
      toldAt.push(at)
    }
  }

  /** `over`: with this event the last work is over, so exactly one notice says so. */
  async function send(what: string, e: Record<string, unknown>, over?: 'finished' | 'failed'): Promise<void> {
    log.push(`${now} ${what}`)
    const before = glows.length
    await feed.onEvent('t', { at: now, sessionId: 's', ...e } as TdEvent)
    const told = glows.slice(before).filter((n) => n.kind === 'finished').map((n) => (n.failed ? 'failed' : 'finished'))
    noteQuestions()
    if (guessed && over !== 'failed' && told.join() === 'finished') return
    if (told.join() !== (over ?? '') && !(guessed && over === 'finished')) fail(`"${over ?? 'nothing'}" was due, told was "${told.join() || 'nothing'}"`)
  }
  function pass(ms: number): void {
    const until = now + ms
    for (let due; (due = timers.filter((t) => t.at <= until).sort((a, b) => a.at - b.at)[0]); ) {
      timers = timers.filter((t) => t !== due)
      now = due.at
      due.fn()
      noteQuestions()
    }
    now = until
    if (front) frontAt = now
    // One banner about errors within 5 s is enough for a turn that fails twice.
    const erred = erredAt
    const hadBanner = (at: number): boolean => banners.some((n) => n.title.includes('error') && Math.abs(n.at - at) <= ALERT_WINDOW_MS)
    if (erred !== undefined && now >= erred + ALERT_WINDOW_MS && frontAt < erred && !hadBanner(erred)) fail(`the error from ${erred} ms had no banner`)
    for (const a of [main, ...helpers]) {
      const asked = a.call?.askedAt
      if (asked === undefined) continue
      const toldSince = (list: Array<{ at: number }>, within: number): boolean => list.some((n) => n.at >= asked && n.at <= asked + within)
      if (now >= asked + FLICKER_MS && !toldSince(glows.filter((n) => n.kind === 'needs-you'), FLICKER_MS)) fail(`the question of ${a.id} from ${asked} ms was not told`)
      const within = FLICKER_MS + ALERT_WINDOW_MS
      if (now >= asked + within && frontAt < asked && !toldSince(banners.filter((n) => n.title.includes('needs you')), within)) fail(`the question of ${a.id} from ${asked} ms had no banner`)
    }
  }

  async function act(a: Agent): Promise<void> {
    const { call } = a
    if (call?.askedAt !== undefined) {
      // The person approves it, or refuses it in words. No event says so.
      if (random(2) === 0) delete a.call
      else delete call.askedAt
      log.push(`${now} (${a.id} is answered)`)
    } else if (call) {
      delete a.call
      await send(`${call.id} ends`, { kind: 'tool-end', toolUseId: call.id, tool: 'Bash', ...by(a) })
    } else if (random(3) > 0) {
      const id = `c${++ids}`
      const input = { command: id }
      a.call = { id }
      await send(`${a.id} starts ${id}`, { kind: 'tool-start', toolUseId: id, tool: 'Bash', input, ...by(a) })
      if (random(2) === 0) return
      a.call.askedAt = now
      await send(`${a.id} asks`, { kind: 'permission-request', tool: 'Bash', input, ...(a !== main && { agentId: a.id }) })
    } else if (a !== main) {
      helpers = helpers.filter((h) => h !== a)
      await send(`${a.id} stops`, { kind: 'helper-stop', agentId: a.id, agentType: 'general-purpose' }, !turnOpen && helpers.length === 0 ? 'finished' : undefined)
    } else if (helpers.length < 3 && random(2) === 0) {
      const id = `h${++ids}`
      helpers.push({ id })
      await send(`main calls ${id}`, { kind: 'tool-start', toolUseId: `u-${id}`, tool: 'Agent', input: { subagent_type: 'general-purpose' } })
      await send(`${id} goes on`, { kind: 'tool-end', toolUseId: `u-${id}`, tool: 'Agent', launchedAgentId: id })
    } else {
      turnOpen = false
      if (random(3) === 0) {
        guessed = helpers.length > 0
        erredAt = now
        await send('the turn fails', { kind: 'turn-failed', error: 'rate_limit' }, 'failed')
      } else await send('Stop', { kind: 'turn-stop', backgroundTasks: helpers.map((h) => ({ id: h.id, type: 'subagent', status: 'running' })) }, helpers.length === 0 ? 'finished' : undefined)
    }
  }

  await send('launch', { kind: 'session-launched', mode: 'new' })
  for (let step = 0; step < steps && failure === undefined; step++) {
    pass(random(4) === 0 ? random(40_000) : random(3000))
    const roll = random(12)
    if (roll === 0) {
      front = !front
      log.push(`${now} (${front ? 'in front' : 'behind'})`)
      if (front) service.onFront()
    } else if (roll === 1 && helpers.length === 0) {
      delete main.call
      if (turnOpen) await send('Esc', { kind: 'interrupt', source: 'user' })
      else {
        await send('/clear', { kind: 'session-end', reason: 'clear' })
        await send('/clear goes on', { kind: 'session-launched', mode: 'clear' })
        clearedAt = now
        erredAt = undefined
      }
      turnOpen = false
    } else if (!turnOpen && roll < 6) {
      turnOpen = true
      guessed = false
      erredAt = undefined
      await send('prompt', { kind: 'prompt', text: 'go', fromHelper: false })
    } else if (turnOpen || helpers.length > 0) await act(pick(turnOpen ? [main, ...helpers] : helpers))
  }
  return failure
}

describe('every question and every finish is told', () => {
  it('in random sessions: a question that is open for 10 s, the end of the last work, and no banner in front', async () => {
    const runs = Number(process.env['ALERT_RUNS'] ?? 400)
    const failures: string[] = []
    for (let seed = 1; seed <= runs; seed++) failures.push(...[await play(seed, 80)].filter((f) => f !== undefined))
    const shortest = failures.sort((a, b) => a.length - b.length)[0]
    expect(shortest, `${failures.length} of ${runs} sessions fail; the shortest`).toBeUndefined()
  })
})
