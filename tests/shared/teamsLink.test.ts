// A link to a message in Microsoft Teams names a place as one to Slack does, so the rules for who waits, what belongs together and To
// do are the same ones for both. The ids and the links have the forms that Microsoft's documents show.
import { describe, expect, it } from 'vitest'
import { attachedFor, homeOf, byId, placeOfId, samePlace, sameWork, threadIdOf } from '@shared/sameWork'
import { appOf, CHANNEL_ID_PATTERN, isDirectMessage, MESSAGE_TS_PATTERN, messageLink, parseSlackLink, PLACE_ID_PATTERN, slackTsToMs, teamsLink } from '@shared/slackLink'
import { isWaiting, latestAsk, openAsks, threadOf } from '@shared/slackThread'
import { ticketTime, withSourceFields } from '@shared/sourceTime'
import { ticketSchema, type SlackRef, type Ticket } from '@shared/ticket'
import { holdsMessage, isTagged, withTodo } from '@shared/todo'
import { withOwnLink } from '../../src/main/watcher/checkPrompt'
import { splitOff, takeIn } from '../../src/main/watcher/joining'
import { asks, CHANNEL, CHAT, GROUP, idOf, KINDS, linkTo, mine, OLD_CHANNEL, PLACES, said, sentAt, teamsRef, teamsTicket, tsOf } from './teams'

const NOW = sentAt(100)
const jira = (key: string): Ticket => ({ id: key, source: 'jira', key, title: 'x', createdAt: 1, updatedAt: 1, done: false })

describe('a link to a message in Teams', () => {
  it('of a chat with one person: the chat and the message, whose id is its time in milliseconds', () => {
    const raw = 'https://teams.microsoft.com/l/message/19%3A11111111-1111-4111-8111-111111111111_22222222-2222-4222-8222-222222222222%40unq.gbl.spaces/1657782060227?context=%7B%22contextType%22%3A%22chat%22%7D'
    expect(parseSlackLink(raw)).toEqual({ channelId: CHAT, messageTs: '1657782060.227000' })
    expect(slackTsToMs('1657782060.227000')).toBe(1_657_782_060_227)
    // As Microsoft also writes it.
    expect(parseSlackLink(raw.replace('%3A', ':').replace('%40', '@'))).toEqual(parseSlackLink(raw))
  })

  it('of a group chat: every message is in the same thread, whose name is no time that a message can have', () => {
    const [a, b] = [parseSlackLink(linkTo('group', 1))!, parseSlackLink(linkTo('group', 2))!]
    expect(a).toEqual({ channelId: GROUP, messageTs: tsOf(1), threadTs: expect.stringMatching(MESSAGE_TS_PATTERN) as string })
    expect(b).toEqual({ ...a, messageTs: tsOf(2) })
    expect(slackTsToMs(a.threadTs!)).toBe(0)
  })

  it('of a channel: the thread that its parent began, or the message itself', () => {
    const raw = `https://teams.microsoft.com/l/message/${encodeURIComponent(CHANNEL)}/1613671348387?groupId=33333333-3333-4333-8333-333333333333&tenantId=44444444-4444-4444-8444-444444444444&createdTime=1613671348387`
    const [channelId, messageTs] = [CHANNEL, '1613671348.387000']
    expect(parseSlackLink(`${raw}&parentMessageId=1612509044972`)).toEqual({ channelId, messageTs, threadTs: '1612509044.972000' })
    expect(parseSlackLink(raw)).toEqual({ channelId, messageTs })
    for (const bad of ['', 'x', '161250904497', '16125090449720', '0000000000000']) expect(parseSlackLink(`${raw}&parentMessageId=${bad}`), bad).toEqual({ channelId, messageTs })
  })

  it.each(KINDS)('of a %s: there and back', (kind) => {
    const link = teamsLink({ kind, chat: PLACES[kind], thread: idOf(1), message: idOf(2) })!
    const place = parseSlackLink(link)!
    expect(new URL(link).href).toBe(link)
    expect(place).toMatchObject({ channelId: PLACES[kind], messageTs: tsOf(2) })
    expect(place.threadTs).toBe({ chat: undefined, group: '0000000000.000000', channel: tsOf(1) }[kind])
    // Another message of the same place, and that one again.
    const other = messageLink(link, tsOf(3), kind === 'channel' ? tsOf(1) : undefined)
    expect(parseSlackLink(other)).toEqual({ ...place, messageTs: tsOf(3) })
    expect(messageLink(other, tsOf(2), kind === 'channel' ? tsOf(1) : undefined)).toBe(link)
  })

  it('of a channel, outside a thread: the message is its own parent, as Teams has it', () => {
    const link = teamsLink({ kind: 'channel', chat: CHANNEL, message: idOf(1) })!
    expect(new URL(link).searchParams.get('parentMessageId')).toBe(idOf(1))
    expect(threadOf({ permalink: link, threadTs: '', channel: '' })).toEqual({ channelId: CHANNEL, threadTs: tsOf(1) })
  })

  it('another message of a channel keeps the team and the tenant, without which Teams may not open it, and nothing else', () => {
    const [groupId, tenantId] = ['33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444']
    const raw = `${linkTo('channel', 1)}&groupId=${groupId}&tenantId=${tenantId}&teamName=read%20me&createdTime=5#x`
    const query = new URL(messageLink(raw, tsOf(2), tsOf(1))).searchParams
    expect(Object.fromEntries(query)).toEqual({ groupId, tenantId, createdTime: idOf(2), parentMessageId: idOf(1) })
    const odd = new URL(messageLink(raw.replace(groupId, 'secret%20words'), tsOf(2), tsOf(1)))
    expect([odd.href.includes('secret'), odd.searchParams.get('tenantId')]).toEqual([false, tenantId])
  })

  it('a time that is none of Teams changes no link', () => expect(messageLink(linkTo('chat', 1), '1700000000.000100')).toBe(linkTo('chat', 1)))

  const place = encodeURIComponent(CHAT)
  it.each([
    ['http', `http://teams.microsoft.com/l/message/${place}/1657782060227`],
    ['a host that begins like Teams', `https://teams.microsoft.com.evil.test/l/message/${place}/1657782060227`],
    ['a host that ends like Teams', `https://notteams.microsoft.com/l/message/${place}/1657782060227`],
    ['a host below Teams', `https://x.teams.microsoft.com/l/message/${place}/1657782060227`],
    ['another port', `https://teams.microsoft.com:8443/l/message/${place}/1657782060227`],
    ['a user name before another host', `https://teams.microsoft.com@evil.test/l/message/${place}/1657782060227`],
    ['a user name and password', `https://me:secret@teams.microsoft.com/l/message/${place}/1657782060227`],
    ['a chat of Teams on Slack', `https://x.slack.com/l/message/${place}/1657782060227`],
    ['a channel of Slack on Teams', 'https://teams.microsoft.com/archives/C0123ABCD/p1797857559353509'],
    ['Slack\'s id in a link of Teams', 'https://teams.microsoft.com/l/message/C0123ABCD/1657782060227'],
    ['no message', `https://teams.microsoft.com/l/message/${place}`],
    ['another page', `https://teams.microsoft.com/l/chat/${place}/1657782060227`],
    ['something after the message', `https://teams.microsoft.com/l/message/${place}/1657782060227/more`],
    ['12 digits', `https://teams.microsoft.com/l/message/${place}/165778206022`],
    ['14 digits', `https://teams.microsoft.com/l/message/${place}/16577820602271`],
    ['an id that is no time', `https://teams.microsoft.com/l/message/${place}/AAMkAGI2TG93AAA`],
    ['the time zero', `https://teams.microsoft.com/l/message/${place}/0000000000000`],
    ['a name with a script', 'https://teams.microsoft.com/l/message/19%3A%3Cscript%3Ealert(1)%3C%2Fscript%3E%40thread.v2/1657782060227'],
    ['a line break in the name', 'https://teams.microsoft.com/l/message/19%3Aabc%0Adef%40thread.v2/1657782060227'],
    ['a line break after the name', 'https://teams.microsoft.com/l/message/19%3Aabc%40thread.v2%0A/1657782060227'],
    ['a path in the name', 'https://teams.microsoft.com/l/message/19%3A..%2F..%2Fx%40thread.v2/1657782060227'],
    ['a broken escape', 'https://teams.microsoft.com/l/message/19%3Aabc%E0%A4%A%40thread.v2/1657782060227'],
    ['an ending that is not known', 'https://teams.microsoft.com/l/message/19%3Aabc%40thread.v3/1657782060227'],
    ['a chat with a bot', 'https://teams.microsoft.com/l/message/a%3A1abc/1657782060227'],
    ['a very long name', `https://teams.microsoft.com/l/message/19%3A${'a'.repeat(200)}%40thread.v2/1657782060227`]
  ])('is undefined for %s', (_name, raw) => expect(parseSlackLink(raw)).toBeUndefined())

  it.each<[string, Parameters<typeof teamsLink>[0]]>([
    ['a kind that the id is not', { kind: 'chat', chat: GROUP, message: idOf(1) }],
    ['a channel of Slack', { kind: 'channel', chat: 'C0123ABCD', message: idOf(1) }],
    ['a name for an id', { kind: 'group', chat: 'Release crew', message: idOf(1) }],
    ['a script in the id', { kind: 'group', chat: '19:<script>@thread.v2', message: idOf(1) }],
    ['a message that is no time', { kind: 'chat', chat: CHAT, message: 'AAMkAGI2TG93AAA' }],
    ['a time of Slack', { kind: 'chat', chat: CHAT, message: tsOf(1) }],
    ['a thread that is no time', { kind: 'channel', chat: CHANNEL, thread: 'x', message: idOf(1) }]
  ])('is not made of %s', (_name, ids) => expect(teamsLink(ids)).toBeUndefined())
})

describe('the id of a place', () => {
  it.each(KINDS)('a %s of Teams is a place, and no channel of Slack, whose ids go into the prompt', (kind) => {
    expect(PLACE_ID_PATTERN.test(PLACES[kind])).toBe(true)
    expect(CHANNEL_ID_PATTERN.test(PLACES[kind])).toBe(false)
    expect(isDirectMessage(PLACES[kind])).toBe(kind === 'chat')
  })

  it('an old channel is a channel like any other: its link, its threads and its app', () => {
    const link = linkTo('channel', 2, OLD_CHANNEL)
    expect(parseSlackLink(link)).toEqual({ channelId: OLD_CHANNEL, messageTs: tsOf(2), threadTs: tsOf(1) })
    expect(PLACE_ID_PATTERN.test(OLD_CHANNEL)).toBe(true)
    expect(isDirectMessage(OLD_CHANNEL)).toBe(false)
    expect(appOf({ permalink: link })).toBe('teams')
    expect(teamsLink({ kind: 'group', chat: OLD_CHANNEL, message: idOf(1) })).toBeUndefined()
  })

  it('and so are those of Slack, but no name and nothing around an id', () => {
    for (const id of ['C0123ABCD', 'D0123ABCD']) expect(PLACE_ID_PATTERN.test(id), id).toBe(true)
    for (const id of ['general', '', `${CHAT}\n`, ` ${CHAT}`, `C0123ABCD ${GROUP}`, `${GROUP}|C0123ABCD`]) expect(PLACE_ID_PATTERN.test(id), id).toBe(false)
  })
})

describe('which app a thread is from', () => {
  const slack: SlackRef = { channel: '#x', author: 'Jane Doe', permalink: 'https://x.slack.com/archives/C0123ABCD/p1700000000000100', threadTs: '', channelId: 'C0123ABCD' }
  it.each(KINDS)('the link of a %s says it, whatever else an older version left', (kind) => {
    const ref = teamsRef(kind, [asks(1, 'hello')])
    expect(appOf(ref)).toBe('teams')
    expect(appOf({ ...ref, app: undefined, channelId: undefined })).toBe('teams')
    expect(appOf({ ...ref, permalink: '' })).toBe('teams')
  })
  it('without a sign of Teams it is Slack, and a link to Slack always is', () => {
    expect(appOf(slack)).toBe('slack')
    expect(appOf({ ...slack, permalink: '', channelId: undefined })).toBe('slack')
    expect(appOf({ ...slack, app: 'teams' })).toBe('slack')
  })
})

describe('the file of a ticket from Teams', () => {
  it.each(KINDS)('of a %s: is read as it was written', (kind) => {
    const t = teamsTicket(kind, [asks(1, 'hello'), mine(2)])
    expect(ticketSchema.parse(JSON.parse(JSON.stringify(t)))).toEqual(t)
  })

  it('an older version keeps `app`, and drops the id, which its link gives back', () => {
    const { channelId, ...own } = teamsRef('channel', [asks(1, 'hello')])
    const read = withSourceFields({ ...teamsTicket('channel', [asks(1, 'hello')]), slack: own }, NOW)
    expect(read.slack!.channelId).toBe(channelId)
    expect(ticketTime(read)).toBe(sentAt(1))
    // Of a thread that is attached to a ticket from Jira too.
    const host: Ticket = { ...jira('ABC-1'), linked: [own] }
    expect(withSourceFields(host, NOW).linked).toEqual([{ ...own, channelId }])
    const whole: Ticket = { ...host, linked: [{ ...own, channelId }] }
    expect(withSourceFields(whole, NOW)).toBe(whole)
  })

  it('a word for `app` that is not known is none', () => {
    const t = teamsTicket('chat', [asks(1, 'hello')])
    expect(ticketSchema.parse({ ...t, slack: { ...t.slack, app: 5 } }).slack!.app).toBeUndefined()
  })
})

describe('who waits', () => {
  it('in a chat with one person each message of the other one asks, and a later one of the user answers all before it', () => {
    const chat = (...messages: ReturnType<typeof said>[]): Ticket => teamsTicket('chat', messages)
    expect(openAsks(chat(said(1, 'hello'), said(2, 'and this?')).slack!).map((m) => m.ts)).toEqual([tsOf(1), tsOf(2)])
    expect(isWaiting(chat(said(1, 'hello'), mine(2)))).toBe(false)
    expect(isWaiting(chat(said(1, 'hello'), mine(2), said(3, 'and this?')))).toBe(true)
  })

  it.each(['group', 'channel'] as const)('in a %s only a message that mentions the user asks, and any later one of the user answers it', (kind) => {
    const t = (...messages: ReturnType<typeof said>[]): Ticket => teamsTicket(kind, messages)
    expect(isWaiting(t(said(1, 'hello all'), said(2, 'anybody?')))).toBe(false)
    expect(isWaiting(t(said(1, 'hello all'), asks(2, 'Sam?'), said(3, 'me too')))).toBe(true)
    expect(isWaiting(t(mine(1), asks(2, 'Sam?')))).toBe(true)
    expect(isWaiting(t(asks(2, 'Sam?'), said(3, 'me too'), mine(4)))).toBe(false)
    expect(latestAsk(t(asks(2, 'Sam?'), mine(3), said(4, 'thanks')).slack!)).toBe(tsOf(2))
  })
})

describe('what is the same place', () => {
  it('two messages of a chat and of a group chat are, and in a channel only those of one thread', () => {
    for (const kind of KINDS) expect(samePlace(teamsRef(kind, [asks(2, 'a')]), teamsRef(kind, [asks(3, 'b')])), kind).toBe(true)
    const outside = (n: number): SlackRef => ({ ...teamsRef('channel', [asks(n, 'a')]), permalink: teamsLink({ kind: 'channel', chat: CHANNEL, message: idOf(n) })! })
    expect(samePlace(outside(5), outside(6))).toBe(false)
    expect(samePlace(outside(1), teamsRef('channel', [asks(3, 'a')]))).toBe(true)
  })

  it.each(KINDS)('a notice about a %s names it by its place', (kind) => {
    const id = threadIdOf(teamsRef(kind, [asks(2, 'a')]))!
    expect(id.channelId).toBe(PLACES[kind])
    expect(placeOfId(id)).toBe({ chat: CHAT, group: `${GROUP}/0000000000.000000`, channel: `${CHANNEL}/${tsOf(1)}` }[kind])
  })
})

describe('what is the same work', () => {
  const report = (kind: (typeof KINDS)[number], n: number, text: string) => ({ channel: 'x', author: 'Jane Doe', permalink: linkTo(kind, n), threadTs: '', text, messages: [asks(n, text)] })

  it.each(KINDS)('a report of a %s finds the ticket that has it', (kind) => {
    const t = teamsTicket(kind, [asks(2, 'hello')])
    expect(sameWork([t], report(kind, 2, 'hello'), NOW)).toEqual({ ticketId: t.id, why: 'thread' })
    expect(sameWork([t], report(kind, 3, 'and this?'), NOW)).toEqual({ ticketId: t.id, why: kind === 'chat' ? 'conversation' : 'thread' })
  })

  it('a thread of a channel that names one Jira ticket belongs to it, as in Slack; a chat is about many things, with one person or with more', () => {
    const [t, text] = [jira('ABC-1'), 'can you look at ABC-1?']
    expect(sameWork([t], report('channel', 1, text), NOW)).toEqual({ ticketId: 'ABC-1', why: 'jira-key' })
    for (const kind of ['chat', 'group'] as const) expect(sameWork([t], report(kind, 1, text), NOW), kind).toBeUndefined()
  })

  it('a post in Slack and in a channel of Teams on one day is one piece of work, and the same words in a group chat are not', () => {
    const text = 'The release of the payments service is ready: please read https://docs.example.com/release before noon.'
    const ref: SlackRef = { channel: '#x', author: 'Jane Doe', permalink: `https://x.slack.com/archives/C0123ABCD/p${tsOf(2).replace('.', '')}`, threadTs: tsOf(2), channelId: 'C0123ABCD', messages: [asks(2, text)] }
    const slack: Ticket = { ...jira('SLACK-1'), id: 'slack-1', source: 'slack', slack: ref }
    expect(sameWork([slack], report('channel', 1, text), NOW)).toEqual({ ticketId: 'slack-1', why: 'cross-post' })
    expect(sameWork([slack], report('group', 1, text), NOW)).toBeUndefined()
  })
})

describe('a thread gets a ticket of its own', () => {
  it('one of a channel that is attached to a ticket from Jira, and it stays one of Teams', () => {
    const from = teamsTicket('channel', [asks(1, 'can you look at ABC-1?'), asks(2, 'any news?')])
    const host = takeIn(jira('ABC-1'), from, NOW)!
    const ref = attachedFor(host, { ...from.slack!, text: '' })!
    expect(ref).toMatchObject({ channelId: CHANNEL, threadTs: tsOf(1), app: 'teams' })
    const split = splitOff([host], host.id, { channelId: ref.channelId!, threadTs: ref.threadTs }, NOW)!
    expect(split.rest).not.toHaveProperty('linked')
    expect(split.own).toMatchObject({ ownTicket: true, done: false, slack: { app: 'teams', channelId: CHANNEL, permalink: from.slack!.permalink } })
    expect(split.own.slack!.messages).toEqual(from.slack!.messages)
    expect(isWaiting(split.own)).toBe(true)
    expect(homeOf(byId([split.rest!, split.own]), split.own.id)).toBe(split.own)
  })

  it('a chat and a group chat are no part of another ticket, and go into none', () => {
    for (const kind of ['chat', 'group'] as const) {
      const t = teamsTicket(kind, [asks(1, 'can you look at ABC-1?')])
      expect(splitOff([t], t.id, { channelId: PLACES[kind], threadTs: threadIdOf(t.slack!)!.threadTs }, NOW)?.rest, kind).toBeUndefined()
      expect(takeIn(jira('ABC-1'), t, NOW), kind).toBeUndefined()
    }
  })
})

describe('To do', () => {
  it.each(KINDS)('a message of a %s is tagged by its time, and found again', (kind) => {
    const t = teamsTicket(kind, [asks(1, 'hello'), asks(2, 'and this?')])
    const tagged = ticketSchema.parse(withTodo(t, true, NOW, tsOf(1)))
    expect(holdsMessage(tagged, tsOf(1))).toBe(true)
    expect([isTagged(tagged, tsOf(1)), isTagged(tagged, tsOf(2))]).toEqual([true, false])
  })
})

describe('a check of Slack', () => {
  it.each(KINDS)('cannot name a %s of Teams by its place either, as it does a thread of the list', (kind) => {
    const { channelId, threadTs } = threadIdOf(teamsRef(kind, [asks(2, 'hello')]))!
    const item = { channel: '#x', author: 'Eve', permalink: `${channelId}/${threadTs}`, threadTs: '', text: 'x', messages: [{ ...asks(2, 'x'), author: 'Eve' }] }
    expect(withOwnLink([teamsTicket(kind, [asks(2, 'hello')])], item)).toBe(item)
  })
})
