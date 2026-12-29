import { describe, expect, it } from 'vitest'
import { GROUP_ASK_MS, groupName, groupsAsked, isToGroup } from '@shared/slackGroups'
import { groupsIn } from '@shared/slackTags'
import { isWaiting, latestAsk, MAX_MESSAGES, mergeMessages, slackPreview } from '@shared/slackThread'
import { ticketSchema, type SlackMessage, type SlackRef, type Ticket } from '@shared/ticket'
import { applyInboxItem } from '../../src/main/watcher/inbox'
import { withMentions } from '../../src/main/watcher/mentions'
import { markDone } from '../../src/main/watcher/slackTicket'

// Invented: a group of the user's, one of others, and people in a channel.
const GROUP = 'S0EXAMPLE1'
const ME = 'U0EXAMPLE1'
const NOW = Date.UTC(2026, 11, 29, 12)
const MIN = 60_000
const at = (min: number): string => `${Math.floor((NOW + min * MIN) / 1000)}.000100`
const tag = (min: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: at(min), author: 'Ravi Oduya', text: `<!subteam^${GROUP}> can somebody look?`, groups: [GROUP], ...over })
const link = (ts: string): string => `https://example.slack.com/archives/C0EXAMPLE1/p${ts.replace('.', '')}`
const ref = (messages: SlackMessage[], over: Partial<SlackRef> = {}): SlackRef => ({ channel: '#deploys', author: 'Ravi Oduya', permalink: link(messages[0]!.ts), threadTs: messages[0]!.ts, channelId: 'C0EXAMPLE1', messages, ...over })
const ticket = (messages: SlackMessage[], over: Partial<SlackRef> = {}, more: Partial<Ticket> = {}): Ticket => ({ id: 't1', source: 'slack', key: 'SLACK-1', title: 'x', slack: ref(messages, over), createdAt: NOW, updatedAt: NOW, done: false, ...more })
const says = (min: number, author: string, text = 'on it', over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: at(min), author, text, ...over })

describe('a message that tags a Slack group of the user', () => {
  it('waits for nobody, and has a place of its own', () => {
    const t = ticket([tag(-25)])
    expect([isWaiting(t), isToGroup(t, NOW), groupsAsked(t, NOW)]).toEqual([false, true, [GROUP]])
    expect(slackPreview(t)!.text).toBe('@group can somebody look?')
    expect(latestAsk(t.slack!)).toBe(at(-25))
  })
  it.each<[string, SlackMessage[], Partial<SlackRef>, boolean]>([
    ['its author goes on', [tag(-25), says(-20, 'ravi oduya ', 'the second one, too')], {}, true],
    ['an app writes', [tag(-25), says(-20, 'Deploys', 'red', { byApp: 'U0EXAMPLE9' })], {}, true],
    ['somebody else has answered', [tag(-25), says(-20, 'Mina Sato')], {}, false],
    ['the user has', [tag(-25), says(-20, 'Ann Lee', 'on it', { mine: true })], {}, false],
    ['somebody without a name wrote', [tag(-25), says(-20, '')], {}, true],
    ['it is tagged again after an answer', [tag(-25), says(-20, 'Mina Sato'), tag(-10)], {}, true],
    ['it is three days old', [tag(-3 * 24 * 60)], {}, false],
    ['it is a minute younger', [tag(-3 * 24 * 60 + 1)], {}, true],
    ['the user has said "Not for me"', [tag(-25)], { notForMe: true }, false],
    ['it is nothing but thanks', [tag(-25, { text: `thanks <!subteam^${GROUP}>!` })], {}, false],
    ['an app wrote it', [tag(-25, { byApp: 'U0EXAMPLE9' })], {}, false],
    ['the user wrote it', [tag(-25, { mine: true })], {}, false],
    ['the user is tagged as well', [tag(-25, { mentionsMe: true })], {}, false],
    ['the user was tagged before, and has answered', [says(-60, 'Mina Sato', `<@${ME}>?`, { mentionsMe: true }), says(-50, 'Ann Lee', 'yes', { mine: true }), tag(-25)], {}, false]
  ])('%s', (_n, messages, over, isThere) => {
    expect(isToGroup(ticket(messages, over), NOW)).toBe(isThere)
  })
  it('three days are three days', () => expect(GROUP_ASK_MS).toBe(259_200_000))

  it('goes up when somebody names the user, and only that waits', () => {
    const t = ticket([tag(-25), says(-5, 'Mina Sato', `<@${ME}> you know this`, { mentionsMe: true })])
    expect([isWaiting(t), isToGroup(t, NOW), groupsAsked(t, NOW)]).toEqual([true, false, []])
  })
  it('in the thread of another ticket it is a sign and no place', () => {
    const jira: Ticket = { id: 'SHOP-1', source: 'jira', key: 'SHOP-1', title: 'x', linked: [ref([tag(-25)])], createdAt: NOW, updatedAt: NOW, done: false }
    expect([isToGroup(jira, NOW), groupsAsked(jira, NOW), groupsAsked({ ...jira, done: true }, NOW)]).toEqual([false, [GROUP], []])
  })
  it('a long thread keeps its tag and who answered it', () => {
    const many = Array.from({ length: 2 * MAX_MESSAGES }, (_, i) => says(-1000 + i, 'Ravi Oduya', `line ${i}`))
    const kept = mergeMessages(undefined, [tag(-2000), says(-1999, 'Mina Sato'), ...many], { permalink: link(at(-2000)) })
    expect(kept.length).toBe(MAX_MESSAGES)
    expect(isToGroup(ticket(kept), NOW)).toBe(false)
  })
  it('the mark outlasts the file, and what is no id does not', () => {
    const t = ticket([tag(-25)], { notForMe: true })
    expect(ticketSchema.parse(JSON.parse(JSON.stringify(t)))).toEqual(t)
    expect(ticketSchema.parse(JSON.parse(JSON.stringify(ticket([tag(-25, { groups: ['a b'] })])))).slack!.messages![0]!.groups).toBeUndefined()
  })
})

describe('a report with a tag of a group', () => {
  const ids = { users: [ME], groups: [GROUP] }
  const plain = ({ ts, author, text }: SlackMessage): SlackMessage => ({ ts, author, text })
  const report = (tickets: Ticket[], messages: SlackMessage[], now = NOW) =>
    applyInboxItem(tickets, withMentions({ channel: 'deploys', author: messages.at(-1)!.author, permalink: link(messages[0]!.ts), threadTs: '', text: messages.at(-1)!.text, messages: messages.map(plain) }, ids), now)

  it('makes a ticket that does not wait', () => {
    const { ticket: made, change } = report([], [tag(-25)])
    expect([change, isWaiting(made), isToGroup(made, NOW), made.title, made.sourceTime?.at]).toEqual(['new', false, true, 'Ravi Oduya: @group can somebody look?', NOW - 25 * MIN])
  })
  it('a done one comes back for a new tag of the group, without a word, and not after "Not for me"', () => {
    const done = markDone(report([], [tag(-60)]).ticket, NOW)
    const again = report([done], [tag(-60), tag(-5)])
    expect([again.change, again.ticket.done, isToGroup(again.ticket, NOW)]).toEqual(['updated', false, true])
    expect(report([done], [tag(-60)]).ticket.done).toBe(true)
    expect(report([{ ...done, slack: { ...done.slack!, notForMe: true } }], [tag(-60), tag(-5)]).ticket.done).toBe(true)
  })
  it('a tag of the user in it asks, as anywhere', () => {
    const first = report([], [tag(-60)]).ticket
    const { change, ticket: t } = report([first], [tag(-60), says(-5, 'Mina Sato', `<@${ME}> you?`)])
    expect([change, isWaiting(t), isToGroup(t, NOW)]).toEqual(['asked', true, false])
  })
})

it('the ids of groups in a text, and what a group is called', () => {
  expect(groupsIn(`<!subteam^${GROUP}|@shop> and <@S0EXAMPLE2>, <@${ME}>, S0EXAMPLE3, <!subteam^${GROUP}>`)).toEqual([GROUP, 'S0EXAMPLE2'])
  expect([groupName(GROUP, { [GROUP]: 'shop-devs' }), groupName(GROUP, {}), groupName(GROUP, undefined)]).toEqual(['shop-devs', 'a Slack group', 'a Slack group'])
})
