// Random sessions of plans, clicks, comments and answers in the terminal: never an approval that nobody clicked for that very plan,
// never a comment that is gone, never a session that waits for a plan nobody can answer.
import { appendFile, readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import type { PlanResult } from '@shared/plans'
import { seeded } from '../shared/random'
import { planWorld, settled, type Asked } from './planWorld'

interface Presented extends Asked {
  plan: string
  /** The click that main took for this plan. */
  clicked?: 'ask' | 'edit' | 'sendBack'
  /** The user has changed its file in the terminal. */
  isEdited?: true
}
interface Decision {
  behavior: string
  updatedInput?: { plan: string }
  updatedPermissions?: Array<{ mode: string }>
}
const decisionOf = (a: unknown): Decision | undefined => (a as { hookSpecificOutput?: { decision: Decision } } | undefined)?.hookSpecificOutput?.decision

async function session(seed: number): Promise<{ allows: number; denies: number }> {
  const random = seeded(seed)
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
  let w = await planWorld({ confirmMs: 5 })
  const plans: Presented[] = []
  /** What the user wrote and has not removed, by its id. */
  const wrote = new Map<string, string>()
  const log: string[] = []
  /** The plans that the window has been shown, also those from before a start of the app. */
  const seen: Array<{ id: string; text: string }> = []
  let runs = 0

  const steps = 8 + Math.floor(random() * 18)
  for (let i = 0; i < steps; i++) {
    const now = (await w.desk.list(['T1']))[0]
    if (now && !seen.some((p) => p.id === now.id)) seen.push({ id: now.id, text: now.text })
    const act = pick(['present', 'present', 'comment', 'comment', 'remove', 'approve', 'approve', 'approve', 'send', 'send', 'terminal', 'message', 'close', 'quit', 'wait', 'helper', 'type', 'type', 'gone', 'ctrl-g', 'again'] as const)
    log.push(act)
    if (act === 'present') {
      w.desk.onRunning(['T1'])
      const plan = `1. **Plan ${seed} ${plans.length}**\n2. **More**`
      plans.push({ ...w.ask(plan), plan })
    } else if (act === 'comment' && now) {
      const c = { id: pick([`${seed}-${i}`, ...wrote.keys()]), planId: now.id, step: pick([1, 2, null]), text: `comment ${i}` }
      if ((await w.desk.comment('T1', c)).ok) wrote.set(c.id, c.text)
    } else if (act === 'remove' && wrote.size > 0) {
      const id = pick([...wrote.keys()])
      if ((await w.desk.comment('T1', { id, planId: now!.id, step: null, text: '' })).ok) wrote.delete(id)
    } else if ((act === 'approve' || act === 'send') && seen.length > 0) {
      // Mostly the plan on screen, sometimes a card of before.
      const target = random() < 0.7 ? seen.at(-1)! : pick(seen)
      const how = pick(['ask', 'edit'] as const)
      const before = plans.map((p) => p.answers.length)
      const other = random() < 0.3 ? w.desk.approve('T1', target.id, how) : undefined
      const r: PlanResult = await (act === 'approve' ? w.desk.approve('T1', target.id, how) : w.desk.sendBack('T1', target.id))
      const taken = other && (await other).ok ? how : r.ok ? (act === 'approve' ? how : 'sendBack') : undefined
      const its = plans.find((p) => p.plan === target.text)!
      if (taken) its.clicked = taken
      if (taken && taken !== 'sendBack') expect(its.isEdited, `${seed}: ${log.join()}`).toBeUndefined()
      // A click that was taken has answered the plan that it was for, and no other.
      const answered = plans.filter((p, k) => p.answers.length > (before[k] ?? 0) && decisionOf(p.answers[0]))
      expect(answered, `${seed}: ${log.join()}`).toEqual(taken ? [its] : [])
      if (taken && taken !== 'sendBack' && random() < 0.7) w.event({ kind: 'tool-end', tool: 'ExitPlanMode', toolUseId: its.callId, ok: true })
    } else if (act === 'terminal') w.event(pick([{ kind: 'interrupt' }, { kind: 'turn-stop', backgroundTasks: [] }, { kind: 'tool-start', tool: 'Read', toolUseId: `r${i}`, input: {} }, { kind: 'tool-end', tool: 'ExitPlanMode', toolUseId: plans.at(-1)?.callId ?? 'x', ok: true }] as const))
    else if (act === 'ctrl-g' && plans.length > 0) {
      await appendFile(w.planFile, '\n3. **My own step**')
      plans.at(-1)!.isEdited = true
    } else if (act === 'again' && wrote.size > 0) await w.desk.unsend('T1', pick([...wrote.keys()]))
    else if (act === 'message') w.event({ kind: 'prompt', text: 'x', fromHelper: false })
    else if (act === 'helper') w.event({ kind: 'tool-start', tool: 'Read', toolUseId: `h${i}`, input: {}, agentId: 'a' })
    else if (act === 'type' && now) await w.desk.toTerminal('T1', now.id)
    else if (act === 'gone') {
      w.desk.onRunning(['T1'])
      plans.at(-1)?.close()
      w.desk.onRunning([])
    } else if (act === 'close') plans.at(-1)?.close()
    else if (act === 'quit' && runs++ < 2) {
      // The server lets go of what waits, and another start reads the files.
      plans.at(-1)?.close()
      await settled(8)
      w = await planWorld({ confirmMs: 5 }, w.root)
    }
    if (random() < 0.5) await settled(3)

    const why = `${seed}: ${log.join()}`
    for (const p of plans) {
      const d = decisionOf(p.answers[0])
      if (d?.behavior === 'allow') {
        expect(p.clicked, why).toMatch(/ask|edit/)
        expect(d.updatedInput!.plan, why).toBe(p.plan)
        expect(d.updatedPermissions![0]!.mode, why).toBe(p.clicked === 'ask' ? 'default' : 'acceptEdits')
      }
      if (d?.behavior === 'deny') expect(p.clicked, why).toBe('sendBack')
    }
    // One waits at most, and it is the last.
    expect(plans.slice(0, -1).filter((p) => p.answers.length === 0 && !p.isOver()), why).toEqual([])
  }
  await settled(10)
  const kept = JSON.parse(await readFile(`${w.root}/tickets/T1/plan-comments.json`, 'utf8').catch(() => '{"comments":[]}')) as { comments: Array<{ id: string; text: string; sentWith?: string }> }
  const versions = JSON.parse(await readFile(`${w.root}/tickets/T1/plans.json`, 'utf8').catch(() => '{"versions":[]}')) as { versions: Array<{ id: string }> }
  for (const [id, text] of wrote) {
    const c = kept.comments.find((x) => x.id === id)
    // Only one that was sent goes, with its plan, once five newer ones are there.
    if (!c) expect(versions.versions, `${seed}: ${log.join()}`).toHaveLength(5)
    else expect(c.text).toBe(text)
  }
  const all = plans.map((p) => decisionOf(p.answers[0])?.behavior)
  return { allows: all.filter((b) => b === 'allow').length, denies: all.filter((b) => b === 'deny').length }
}

describe('random sessions', () => {
  it('approve nothing without the click on it, and lose no comment', async () => {
    const seeds = Number(process.env['SEEDS'] ?? 150)
    let [allows, denies] = [0, 0]
    for (let from = 0; from < seeds; from += 25) {
      for (const r of await Promise.all(Array.from({ length: Math.min(25, seeds - from) }, (_, k) => session(from + k)))) {
        allows += r.allows
        denies += r.denies
      }
    }
    // They do reach what they are about.
    expect(allows).toBeGreaterThan(seeds / 5)
    expect(denies).toBeGreaterThan(seeds / 20)
  })
})
