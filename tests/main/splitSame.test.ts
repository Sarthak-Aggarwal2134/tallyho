// What "Show as its own ticket" gives a thread that has its ticket already is all there is to give: a second look at it finds
// nothing new. The ticket that the thread leaves gives it up only then, so otherwise the thread stays in both, whatever is pressed.
import { describe, expect, it } from 'vitest'
import { isWaiting } from '@shared/slackThread'
import { ticketSchema, type SlackMessage, type SlackRef, type Ticket, type Todo } from '@shared/ticket'
import { splitOff, SplitRefusal } from '../../src/main/watcher/joining'
import { seeded } from '../shared/random'

const NOW = 1_700_100_000_000
const [C, D] = ['C0123ABCD', 'D0123ABCD']
const ts = (n: number): string => `${1_700_000_000 + n}.000100`
const link = (channelId: string, n: number): string => `https://x.slack.com/archives/${channelId}/p${ts(n).replace('.', '')}`
const said = (n: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(n), author: 'Jane Doe', text: `message ${n}`, ...(n > 1 && { threadTs: ts(1) }), ...over })
const asks = (n: number): SlackMessage => said(n, { mentionsMe: true })
const ref = (channelId: string, messages: SlackMessage[], over: Partial<SlackRef> = {}): SlackRef => ({ channel: '#x', channelId, author: 'Jane Doe', permalink: link(channelId, 1), threadTs: ts(1), messages, ...over })

const host = (slack: SlackRef, over: Partial<Ticket> = {}): Ticket =>
  ({ id: 'host', key: 'ABC-1', title: 'The export fails', createdAt: 1, updatedAt: 5, done: false, ...(slack.channelId === D ? { source: 'slack', slack } : { source: 'jira', linked: [slack] }), ...over })
const own = (slack: SlackRef, over: Partial<Ticket> = {}): Ticket =>
  ({ id: 'own', source: 'slack', key: 'SLACK-9', title: 'Jane Doe: message 1', createdAt: 1, updatedAt: 5, done: false, ownTicket: true, ...(slack.channelId === D && { ownThread: ts(1) }), slack, ...over })
/** What a split makes of these two, as it is read from its file. Undefined when the app refuses it. */
function look(tickets: [Ticket, Ticket]): Ticket | undefined {
  try {
    return splitOff(tickets, 'host', { channelId: tickets[1].slack!.channelId!, threadTs: ts(1) }, NOW)!.own
  } catch (err) {
    if (!(err instanceof SplitRefusal)) throw err
    return undefined
  }
}
const saved = (t: Ticket): Ticket => ticketSchema.parse(JSON.parse(JSON.stringify(t)))

describe('a second look at what a split has saved', () => {
  const later = Array.from({ length: 29 }, (_, n) => said(20 + n))
  const tag: Partial<Ticket> = { todo: { at: 5, messages: [ts(5)] } }

  // All of them had the asks 1 and 2 once. The second one was left out for the limit, or in an earlier version.
  it.each<[string, SlackMessage[], Partial<SlackRef>, SlackMessage[], Partial<Ticket>]>([
    ['a tag opens it', [asks(1), ...later], { leftOut: [ts(2), ts(5)], doneUpTo: ts(48) }, [asks(1), asks(2), said(5)], tag],
    ['a tag opens it, and it does not say up to where it was done', [asks(1), ...later], { leftOut: [ts(2), ts(5)] }, [asks(1), asks(2), said(5)], tag],
    ['a tag on what it has opens it, it does not say up to where, and has a later ask', [asks(1), asks(9)], { leftOut: [ts(2)] }, [asks(1), asks(2)], { todo: { at: 5, messages: [ts(1)] } }],
    ['a tag opens it, and it had left out a later one than it says', [asks(1)], { leftOut: [ts(5), ts(9)], doneUpTo: ts(1) }, [asks(1), said(5), asks(9)], tag],
    ['a new ask opens it', [asks(1)], { leftOut: [ts(2)], doneUpTo: ts(5) }, [asks(1), asks(2), asks(9)], {}],
    ['a new ask opens it, and it does not say up to where it was done', [asks(1)], { leftOut: [ts(2)] }, [asks(1), asks(2), asks(9)], {}]
  ])('a done one that has left out an ask: %s', (_name, had, slack, more, over) => {
    const its = own(ref(C, had, slack), { done: true })
    const from = host(ref(C, more), over)
    const now = saved(look([from, its])!)
    expect(now.done).toBe(false)
    // What was finished does not begin to wait for that.
    expect(isWaiting(now)).toBe(over.todo === undefined)
    expect(now.slack?.leftOut).toEqual(slack.leftOut!.filter((x) => !over.todo?.messages?.includes(x)))
    expect(look([from, now])).toBe(now)
  })

  it.each<[string, Partial<SlackRef>]>([
    ['nothing was ever finished', {}],
    ['only what came before it was finished', { doneUpTo: ts(1), finished: true }]
  ])('an open one that has left out an ask, where %s: it still waits, so it comes back in', (_name, slack) => {
    const from = host(ref(C, [asks(1), asks(2)]))
    const now = saved(look([from, own(ref(C, [asks(1)], { leftOut: [ts(2)], ...slack }))])!)
    expect([isWaiting(now), now.slack?.messages?.map((m) => m.ts)]).toEqual([true, [ts(1), ts(2)]])
    expect(look([from, now])).toBe(now)
  })

  it('is what it has, whatever was finished, left out, ticked or tagged', () => {
    const wrong: string[] = []
    const count = { same: 0, changed: 0, opened: 0, refused: 0 }
    const [from, to] = (process.env.SPLIT_PAIRS ?? '1-6000').split('-').map(Number)
    for (let seed = from!; seed <= to!; seed++) {
      const random = seeded(seed)
      const some = <T>(list: T[], share: number): T[] => list.filter(() => random() < share)
      const one = <T>(list: T[]): T => list[Math.floor(random() * list.length)]!
      const channelId = random() < 0.4 ? D : C
      const thread = Array.from({ length: random() < 0.25 ? 32 + Math.floor(random() * 20) : 2 + Math.floor(random() * 10) }, (_, i) => {
        const mine = i > 0 && random() < 0.2
        return said(i + 1, mine ? { author: 'Sam Roe', mine } : random() < 0.6 ? { mentionsMe: true } : {})
      })
      const times = thread.map((m) => m.ts)
      /** A part of the thread. What is not in it was left out, or never seen; and any message may be the last one that was done. */
      const part = (limit: number): SlackRef => {
        const messages = some(thread, 0.7).slice(-limit)
        const out = some(times.filter((x) => !messages.some((m) => m.ts === x)), random() < 0.7 ? 0.7 : 0)
        const doneUpTo = random() < 0.5 ? one([...times, messages.at(-1)?.ts ?? ts(1)]) : undefined
        return ref(channelId, messages, { ...(out.length > 0 && { leftOut: out }), ...(doneUpTo !== undefined && { doneUpTo, ...(random() < 0.5 && { finished: true }) }) })
      }
      const tags = (share: number): Todo | undefined => {
        const messages = random() < share ? some(times, 0.3).slice(0, 12) : []
        const whole = random() < 0.2
        if (messages.length === 0) return whole ? { at: 3 } : undefined
        return { at: 1 + Math.floor(random() * 9), messages, ...(whole && { whole }) }
      }
      const marks = (done: boolean): Partial<Ticket> => {
        const [todo, ticked, out] = [done ? undefined : tags(0.5), tags(0.4), done ? undefined : tags(0.3)]
        return { ...(todo && { todo }), ...(ticked && { ticked }), ...(!todo && out?.messages && { takenOut: { ...out, ticketAt: random() < 0.7 ? 5 : 4 } }) }
      }
      const over = (done: boolean): Partial<Ticket> => ({ done, ...marks(done), ...(random() < 0.3 && { sessionId: '11111111-1111-4111-8111-111111111111' }) })
      const [its, has] = [part(45), part(30)]
      if (its.messages!.every((m) => m.mine) || has.messages!.every((m) => m.mine)) continue
      if (channelId === D) its.messages!.push({ ts: ts(100), author: 'Jane Doe', text: 'something else' })
      const pair: [Ticket, Ticket] = [saved(host(its, over(random() < 0.25))), saved(own(has, over(random() < 0.4)))]

      const first = look(pair)
      if (!first) {
        count.refused++
        continue
      }
      count[first === pair[1] ? 'same' : 'changed']++
      if (pair[1].done && !first.done && has.leftOut) count.opened++
      const now = saved(first)
      const second = look([pair[0], now])
      if (second !== now) wrong.push(`seed ${seed}: ${second ? 'something is new to it' : 'it is refused'}`)
    }
    if (process.env.SPLIT_PAIRS) console.log(JSON.stringify(count))
    expect([wrong.length, wrong.slice(0, 5)]).toEqual([0, []])
    // It would also find nothing if hardly a ticket was opened by what it had left out in part.
    expect([count.same > 500, count.changed > 1000, count.opened > 300, count.refused > 100]).toEqual([true, true, true, true])
  }, 60_000)
})
