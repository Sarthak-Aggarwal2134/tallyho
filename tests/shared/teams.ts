// Invented places and messages of Microsoft Teams, with ids of the forms that Microsoft's documents show.
import { teamsLink, type TeamsKind } from '@shared/slackLink'
import type { SlackMessage, SlackRef, Ticket } from '@shared/ticket'

export const CHAT = '19:11111111-1111-4111-8111-111111111111_22222222-2222-4222-8222-222222222222@unq.gbl.spaces'
export const GROUP = '19:0123456789abcdef0123456789abcdef@thread.v2'
export const CHANNEL = '19:fedcba9876543210fedcba9876543210@thread.tacv2'
/** As channels from before 2021 may have it. */
export const OLD_CHANNEL = '19:abcdef0123456789abcdef0123456789@thread.skype'
export const PLACES: Record<TeamsKind, string> = { chat: CHAT, group: GROUP, channel: CHANNEL }
export const KINDS = ['chat', 'group', 'channel'] as const

/** When the n-th message was sent, in milliseconds: that is its id in Teams. */
export const sentAt = (n: number): number => 1_700_000_000_227 + n * 60_000
export const idOf = (n: number): string => String(sentAt(n))
/** The same as the app keeps it. */
export const tsOf = (n: number): string => `${idOf(n).slice(0, 10)}.${idOf(n).slice(10)}000`

/** The link of the n-th message. In a channel it is in the thread that message 1 began. */
export const linkTo = (kind: TeamsKind, n: number, chat = PLACES[kind]): string => teamsLink({ kind, chat, ...(kind === 'channel' && { thread: idOf(1) }), message: idOf(n) })!

export const asks = (n: number, text: string, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: tsOf(n), author: 'Jane Doe', text, mentionsMe: true, ...over })
export const said = (n: number, text: string, author = 'Mei Li'): SlackMessage => ({ ts: tsOf(n), author, text })
export const mine = (n: number, text = 'on it'): SlackMessage => ({ ts: tsOf(n), author: 'Sam Roe', text, mine: true })

/** A conversation of Teams as a ticket has it, linked to its latest message. */
export function teamsRef(kind: TeamsKind, messages: SlackMessage[], over: Partial<SlackRef> = {}): SlackRef {
  const last = messages.at(-1)!
  const message = last.ts.replace('.', '').slice(0, 13)
  const permalink = teamsLink({ kind, chat: PLACES[kind], ...(kind === 'channel' && { thread: idOf(1) }), message })!
  return { channel: { chat: 'Jane Doe', group: 'Release crew', channel: 'Payments' }[kind], channelId: PLACES[kind], author: last.author, permalink, threadTs: tsOf(1), messages, readAt: sentAt(90), app: 'teams', ...over }
}

export const teamsTicket = (kind: TeamsKind, messages: SlackMessage[], over: Partial<Ticket> = {}): Ticket => ({
  id: `teams-${kind}`,
  source: 'slack',
  key: 'TEAMS-1',
  title: 'x',
  slack: teamsRef(kind, messages),
  createdAt: sentAt(1),
  updatedAt: sentAt(1),
  done: false,
  ...over
})
