// Invented Slack tickets, for the tests of what the app shows of one.
import { slackPlain } from '@shared/slackThread'
import type { SlackMessage, SlackRef, Ticket } from '@shared/ticket'

/** When the messages below were sent, in milliseconds. */
export const SENT = 1_700_000_000_000
export const MINUTE = 60_000

/** The local day, as a branch name has it. */
export const dayOf = (at: number): string => new Date(at).toLocaleDateString('sv-SE')

export const tsAt = (at: number): string => `${Math.floor(at / 1000)}.000100`
export const slackLink = (at: number, channelId = 'C0123ABCD'): string => `https://x.slack.com/archives/${channelId}/p${tsAt(at).replace('.', '')}`

export const asks = (author: string, text: string, at = SENT): SlackMessage => ({ ts: tsAt(at), author, text, mentionsMe: true })
export const mine = (text: string, at: number): SlackMessage => ({ ts: tsAt(at), author: 'Sam Roe', text, mine: true })

/** A ticket as the app saves it now: its title is "Author: message". */
export function slackTicket(messages: SlackMessage[], slack: Partial<SlackRef> = {}, over: Partial<Ticket> = {}): Ticket {
  const first = messages[0]
  const at = Number(first?.ts.slice(0, 10) ?? SENT / 1000) * 1000
  return {
    id: 'slack-1',
    source: 'slack',
    key: 'SLACK-1',
    title: `${first?.author}: ${first?.text}`,
    description: first?.text,
    slack: { channel: '#payments', channelId: 'C0123ABCD', author: first?.author ?? '', permalink: slackLink(at), threadTs: tsAt(at), messages, ...slack },
    sourceTime: { at, kind: 'sent' },
    createdAt: at,
    updatedAt: at,
    done: false,
    ...over
  }
}

/** A direct message: its link is in a conversation, whose id begins with a D. */
export const directTicket = (messages: SlackMessage[], slack: Partial<SlackRef> = {}, over: Partial<Ticket> = {}): Ticket =>
  slackTicket(messages, { channel: 'Jane Doe', channelId: 'D0123ABCD', permalink: slackLink(SENT, 'D0123ABCD'), ...slack }, over)

/** A ticket with a Slack thread attached to it, for each of these conversations. */
export const withThreads = (t: Ticket, ...threads: SlackMessage[][]): Ticket => ({
  ...t,
  linked: threads.map((messages, n): SlackRef => {
    const at = Number(messages[0]?.ts.slice(0, 10)) * 1000
    const channelId = `C0LINKED${n}`
    return { channel: '#on-call', channelId, author: messages[0]?.author ?? '', permalink: slackLink(at, channelId), threadTs: tsAt(at), messages }
  })
})

export const OLD_MESSAGE = '> can you check why the refunds fail?\n>\n> It began after the last release.'

/** A ticket as the app saved it before it kept messages: "@you in #channel" in the title, and nobody's name. */
export const oldSlackTicket = (over: Partial<Ticket> = {}, slack: Partial<SlackRef> = {}): Ticket => ({
  id: 'slack-old',
  source: 'slack',
  key: 'SLACK-7',
  title: '@you in #payments: > can you check why the refunds fail? > > It began after the last release.',
  description: OLD_MESSAGE,
  slack: { channel: 'payments', author: '', permalink: slackLink(SENT), threadTs: tsAt(SENT), ...slack },
  sourceTime: { at: SENT, kind: 'sent' },
  createdAt: SENT + 5 * MINUTE,
  updatedAt: SENT + 5 * MINUTE,
  done: false,
  ...over
})

/**
 * A ticket of texts that nothing says the time of, as the inbox saves one: each [author, text] stands after the ones before it,
 * the title is that of the newest, cut after 100 characters, and the author is the first one's.
 */
export function textTicket(texts: Array<[author: string, text: string]>, slack: Partial<SlackRef> = {}, over: Partial<Ticket> = {}): Ticket {
  const [author = '', text = ''] = texts.at(-1) ?? []
  const title = [author, slackPlain(text)].filter((s) => s !== '').join(': ')
  return slackTicket([], { channel: '#payments', author: texts[0]?.[0] ?? '', permalink: '', threadTs: '', messages: undefined, textAt: SENT, ...slack }, {
    title: title.length > 100 ? `${title.slice(0, 100)}...` : title,
    description: texts.map(([, t]) => t).join('\n\n'),
    sourceTime: undefined,
    createdAt: SENT - 60 * MINUTE,
    ...over
  })
}
