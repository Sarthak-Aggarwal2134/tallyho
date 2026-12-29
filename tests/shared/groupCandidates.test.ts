import { expect, it } from 'vitest'
import { groupCandidates, type GroupTag, type Known } from '@shared/groupCandidates'
import type { SlackMessage, Ticket } from '@shared/ticket'

// Invented.
const [DEVS, SUPPORT, DESIGN] = ['S0AEXAMPLE1', 'S09EXAMPLE2', 'S08EXAMPLE3']
const ts = (n: number): string => `17985456${String(n).padStart(2, '0')}.000100`
const tag = (id: string, n: number, over: Partial<GroupTag> = {}): GroupTag => ({ id, channelId: 'C0EXAMPLE1', threadTs: ts(n), ts: ts(n), place: 'deploys', author: 'Ravi Oduya', text: `<@${id}> message ${n}`, ...over })
const ticket = (messages: SlackMessage[], over: Partial<Ticket['slack'] & object> = {}): Ticket => ({
  id: 'slack-1', key: 'SLACK-1', source: 'slack', title: 'x', createdAt: 1, updatedAt: 1, done: false,
  slack: { channel: 'deploys', author: 'Ravi Oduya', permalink: `https://example.slack.com/archives/C0EXAMPLE1/p${messages[0]!.ts.replace('.', '')}`, threadTs: '', messages, ...over }
})
const of = (known: Partial<Known>) => groupCandidates({ tickets: [], found: [], wrote: [], linked: [], answered: new Set(), ...known })

it('a group is shown by how often and where it was tagged, and by the latest two messages of others', () => {
  const found = [tag(DEVS, 1), tag(DEVS, 2, { place: 'web-shop', channelId: 'C0EXAMPLE2' }), tag(DEVS, 3), tag(DEVS, 4, { author: 'Robin', mine: true })]
  expect(of({ found })).toEqual([{ id: DEVS, tags: 4, places: ['deploys', 'web-shop'], wroteIn: 1, isNear: true, messages: [{ author: 'Ravi Oduya', text: '@group message 3' }, { author: 'Ravi Oduya', text: '@group message 2' }] }])
})

it('those of a link come first, then those of threads that the user wrote in, then those of channels where the user writes', () => {
  const found = [...[1, 2, 3].map((n) => tag(DESIGN, n, { channelId: 'C0EXAMPLE9' })), tag(SUPPORT, 4), tag(DEVS, 5)]
  const wrote = [`C0EXAMPLE1/${ts(5)}`]
  expect(of({ found, wrote }).map((c) => [c.id, c.wroteIn, c.isNear])).toEqual([[DEVS, 1, true], [SUPPORT, 0, true], [DESIGN, 0, false]])
  expect(of({ found, wrote, linked: [`C0EXAMPLE9/${ts(2)}`] })[0]).toMatchObject({ id: DESIGN, isNear: true })
})

it('what the app keeps counts as well, once, but no app, no direct message and no group that was answered for', () => {
  const messages: SlackMessage[] = [
    { ts: ts(1), author: 'Ravi Oduya', text: `<!subteam^${DEVS}|@shop-devs> can somebody look?` },
    { ts: ts(2), author: 'Deploy Bot', text: `<!subteam^${SUPPORT}> done`, byApp: 'U0APP0001' },
    { ts: ts(3), author: 'Robin', text: 'on it', mine: true }
  ]
  const known = { tickets: [ticket(messages)], found: [tag(DEVS, 1)] }
  expect(of(known)).toEqual([expect.objectContaining({ id: DEVS, name: 'shop-devs', tags: 1, wroteIn: 1, messages: [{ author: 'Ravi Oduya', text: '@shop-devs can somebody look?' }] })])
  expect(of({ ...known, answered: new Set([DEVS]) })).toEqual([])
  // A name is text of others too.
  expect(of({ found: [tag(DEVS, 1, { text: `<!subteam^${DEVS}|@shop\u202e-devs> x` })] })[0]!.name).toBe('shop-devs')
  expect(of({ tickets: [ticket(messages, { permalink: `https://example.slack.com/archives/D0EXAMPLE1/p${ts(1).replace('.', '')}` })] })).toEqual([])
})

it('a text of others is plain, in one line and short', () => {
  const [c] = of({ found: [tag(DEVS, 1, { author: 'Mina\u202e Sato', text: `<@${DEVS}> one\n\ntwo <https://example.com|here> ${'x'.repeat(300)}` })] })
  expect(c!.messages[0]!.author).toBe('Mina Sato')
  expect(c!.messages[0]!.text).toMatch(/^@group one two here x+…$/)
  expect(c!.messages[0]!.text.length).toBeLessThan(165)
})
