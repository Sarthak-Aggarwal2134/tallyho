// Random sessions of questions, clicks, keys and ends: "allow" is written only for the very request whose id was clicked, and no request
// stays held once its question is over or its session is gone. What is on screen in the terminals is a plain model of its own.
import { describe, expect, it } from 'vitest'
import { seeded } from '../shared/random'
import { ALLOWED, questionWorld, settled, ticket, type Asked } from './questionWorld'

interface Terminal {
  isAlive: boolean
  isDone: boolean
  /** The main Claude's calls that ask on this screen now, each with its held request. */
  asking: Array<{ asked: Asked; hasLog: boolean }>
}
const TICKETS = ['T1', 'T2', 'T3']
const MATCH_MS = 15

async function days(seed: number): Promise<{ yes: number; no: number; stale: number; several: number }> {
  const random = seeded(seed)
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
  const terminals = new Map<string, Terminal>(TICKETS.map((id) => [id, { isAlive: true, isDone: false, asking: [] }]))
  const w = questionWorld({ matchMs: MATCH_MS, ticket: async (id) => ticket({ id, done: terminals.get(id)!.isDone }) })
  const alive = (): string[] => TICKETS.filter((id) => terminals.get(id)!.isAlive)
  w.desk.onRunning(alive())
  const all: Asked[] = []
  /** Requests that the app must never hold. */
  const never: Asked[] = []
  /** Every id that a window was ever shown, with what stood on its card. */
  const shown = new Map<string, { ticketId: string; json: string | undefined }>()
  const clicked = new Map<Asked, 'yes' | 'no'>()
  const did = { yes: 0, no: 0, stale: 0, several: 0 }
  const log: string[] = []
  const why = (): string => `${seed}: ${log.join('; ')}`

  const steps = 15 + Math.floor(random() * 30)
  for (let i = 0; i < steps; i++) {
    const id = pick(TICKETS)
    const t = terminals.get(id)!
    /** Nothing that was asked there waits for the app any more. */
    const isOver = (): void => {
      const over = t.asking.map((a) => a.asked)
      t.asking = []
      expect(over.filter((a) => a.waits()), why()).toEqual([])
    }
    const act = pick(['asks', 'asks', 'asks', 'click', 'click', 'click', 'click', 'terminal', 'key', 'esc', 'close', 'helper', 'plan', 'message', 'stop', 'exit', 'done', 'time'] as const)
    log.push(`${act} ${id}`)
    if (act === 'exit') {
      t.isAlive = false
      w.desk.onRunning(alive())
      isOver()
    } else if (!t.isAlive) {
      t.isAlive = true
      t.isDone = false
      w.desk.onRunning(alive())
    } else if (act === 'asks') {
      if (t.asking.length > 0) continue
      // Up to three calls side by side, often the same one twice, and the hooks in any order; now and then the log never hears.
      const calls = Array.from({ length: pick([1, 1, 2, 3]) }, () => w.call(pick(['Bash', 'Edit']), { command: pick(['a', 'b', 'x'.repeat(41_000)]) }, { id }))
      if (calls.length > 1) did.several++
      const hooks = calls.flatMap((c) => {
        const at = { asked: undefined as Asked | undefined, hasLog: random() > 0.1 }
        return [
          () => {
            at.asked = w.posts(c)
            all.push(at.asked)
            t.asking.push(at as { asked: Asked; hasLog: boolean })
          },
          () => at.hasLog && w.logs(c)
        ]
      })
      while (hooks.length > 0) {
        hooks.splice(Math.floor(random() * hooks.length), 1)[0]!()
        if (random() < 0.3) await settled()
      }
    } else if (act === 'click' && shown.size > 0) {
      // Mostly what can be answered now, sometimes a card of before, or of another ticket.
      const now = w.held(id).map((h) => h.id)
      const target = now.length > 0 && random() < 0.7 ? pick(now) : pick([...shown.keys()])
      const before = all.filter((a) => a.answers.length > 0)
      const isYes = random() < 0.6
      const inTicket = random() < 0.9 ? shown.get(target)!.ticketId : id
      const r = isYes ? w.desk.allowOnce(inTicket, target) : w.desk.sayNo(inTicket, target, pick(['', 'why']))
      const answered = all.filter((a) => a.answers.length > 0 && !before.includes(a))
      if (!r.ok) {
        did.stale++
        expect(answered, why()).toEqual([])
      } else {
        did[isYes ? 'yes' : 'no']++
        expect(answered, why()).toHaveLength(1)
        const [a] = answered as [Asked]
        const card = shown.get(target)!
        // The very one: it was on screen in that ticket, and the card had all of it.
        expect([a.ticketId, inTicket], why()).toEqual([card.ticketId, card.ticketId])
        if (isYes) expect(card.json, why()).toBe(JSON.stringify(a.input))
        expect(terminals.get(a.ticketId)!.asking.some((x) => x.asked === a), why()).toBe(true)
        clicked.set(a, isYes ? 'yes' : 'no')
        terminals.get(a.ticketId)!.asking = terminals.get(a.ticketId)!.asking.filter((x) => x.asked !== a)
      }
    } else if (act === 'key' || act === 'terminal') {
      w.desk.onTyped(id)
      expect(t.asking.filter((a) => a.asked.waits()), why()).toEqual([])
      // Yes in the terminal, of which nothing tells until the call ends.
      if (act === 'terminal') {
        for (const { asked } of t.asking) w.event({ kind: 'tool-end', tool: asked.tool, toolUseId: asked.callId, ok: true }, id)
        t.asking = []
      }
    } else if (act === 'esc') {
      for (const { asked } of t.asking) asked.close()
      w.event({ kind: 'interrupt' }, id)
      isOver()
    } else if (act === 'close' && t.asking.length > 0) t.asking.splice(0, 1)[0]!.asked.close()
    else if (act === 'helper') never.push(w.ask('Bash', { command: 'a' }, { id, helper: 'h' }))
    else if (act === 'plan' && t.asking.length === 0) never.push(w.ask('ExitPlanMode', { plan: 'x' }, { id }))
    else if (act === 'message') w.event({ kind: 'prompt', text: 'x', fromHelper: false }, id)
    else if (act === 'stop') {
      w.event({ kind: 'turn-stop', backgroundTasks: [] }, id)
      isOver()
    } else if (act === 'done') {
      // Mark done ends the process.
      t.isDone = true
      t.isAlive = false
      w.desk.onRunning(alive())
      isOver()
    } else if (act === 'time' && random() < 0.3) await settled(MATCH_MS + 5)
    if (random() < 0.6) await settled()

    for (const [ticketId, held] of w.told.splice(0)) {
      for (const h of held) {
        const known = shown.get(h.id)
        expect(known === undefined || (known.ticketId === ticketId && known.json === h.json), why()).toBe(true)
        // It stands on the card of a question with the same words.
        const its = all.find((a) => h.question.startsWith(`${a.callId}@`))
        if (its && h.json !== undefined) expect(h.json, why()).toBe(JSON.stringify(its.input))
        shown.set(h.id, { ticketId, json: h.json })
      }
    }
    expect(never.filter((a) => a.answers[0] !== '{}'), why()).toEqual([])
    for (const a of all) {
      const isAllowed = a.answers.some((x) => x.includes('"allow"'))
      expect(isAllowed, why()).toBe(clicked.get(a) === 'yes')
      if (isAllowed) expect(a.answers, why()).toEqual([ALLOWED])
      expect(a.answers.some((x) => x.includes('"deny"')), why()).toBe(clicked.get(a) === 'no')
      // One that waits is on screen in a terminal that is there.
      if (a.waits()) expect(terminals.get(a.ticketId)!.asking.some((x) => x.asked === a), why()).toBe(true)
    }
  }
  await settled(MATCH_MS + 10)
  // Once more: on a busy Mac both waits are overdue at the same time, and Node may run this one first.
  await settled()
  // What the log never told of can be answered in the terminal alone. Of two that are the same word for word it can be either.
  for (const t of terminals.values()) expect(t.asking.filter((a) => a.asked.waits()).length, why()).toBeLessThanOrEqual(t.asking.filter((a) => a.hasLog).length)
  w.desk.onRunning([])
  expect(all.filter((a) => a.waits()), why()).toEqual([])
  expect([w.desk.list(), w.errors], why()).toEqual([{}, []])
  return did
}

describe('random sessions', () => {
  it('allow nothing but what was clicked, and hold nothing that is over', async () => {
    const seeds = Number(process.env['SEEDS'] ?? 300)
    const sum = { yes: 0, no: 0, stale: 0, several: 0 }
    for (let from = 0; from < seeds; from += 50) {
      for (const did of await Promise.all(Array.from({ length: Math.min(50, seeds - from) }, (_, k) => days(from + k)))) for (const k of Object.keys(sum) as Array<keyof typeof sum>) sum[k] += did[k]
    }
    // They do reach what they are about.
    expect(sum.yes).toBeGreaterThan(seeds / 3)
    expect(sum.no).toBeGreaterThan(seeds / 5)
    expect(sum.stale).toBeGreaterThan(seeds / 3)
    expect(sum.several).toBeGreaterThan(seeds / 3)
  })
})
