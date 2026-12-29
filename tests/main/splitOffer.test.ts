import { describe, expect, it } from 'vitest'
import { slackConversation } from '@shared/slackConversation'
import type { SlackMessage, Ticket } from '@shared/ticket'
import { splitOff } from '../../src/main/watcher/joining'
import { rootOf } from '../../src/main/watcher/slackTicket'
import { seeded } from '../shared/random'
import { directTicket, tsAt } from '../shared/slackTickets'

const START = 1_700_000_000_000
const NOW = START + 1e9

describe('"Show as its own ticket" at a thread of a direct message', () => {
  it('is offered exactly where main makes a second ticket of it', () => {
    let offers = 0
    for (let seed = 1; seed <= 1500; seed++) {
      const random = seeded(seed)
      const times = Array.from({ length: 1 + Math.floor(random() * 6) }, (_, i) => START + i * 60_000)
      const messages = times.map((at, i): SlackMessage => {
        const thread = random() < 0.5 ? tsAt(times[Math.floor(random() * times.length)]!) : random() < 0.2 ? tsAt(START - 5000) : undefined
        return { ts: tsAt(at), author: 'Jane Doe', text: `m${i}`, ...(random() < 0.4 && { mine: true }), ...(thread !== undefined && { threadTs: thread }) }
      })
      const t: Ticket = directTicket(messages, {}, random() < 0.1 ? { ownTicket: true, ownThread: messages[0]!.ts } : {})
      const offered = slackConversation(t).entries.flatMap((e) => e.splits ?? [])
      expect(new Set(offered).size, `seed ${seed}`).toBe(offered.length)
      const threads = [...new Set(messages.map(rootOf))].filter((ts) => messages.some((m) => rootOf(m) === ts && m.ts !== ts))
      const apart = threads.filter((threadTs) => {
        const split = splitOff([t], t.id, { channelId: t.slack!.channelId!, threadTs }, NOW)
        return split !== undefined && split.own.id !== t.id
      })
      expect(offered.sort(), `seed ${seed}`).toEqual(apart.sort())
      offers += offered.length
    }
    expect(offers).toBeGreaterThan(300)
  })
})
