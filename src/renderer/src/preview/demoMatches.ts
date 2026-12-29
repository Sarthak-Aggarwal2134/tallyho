// Tickets that look like the same work, in the preview: what main does (main/matches/matchDesk.ts), in memory, with a stand-in for the small model. The
// tickets of `?matches=1` are three that a rule finds, two of which only the model would know, and two of Jira. The question opens at once.
import type { TdApi } from '@shared/ipc'
import { matchesByRule, NO_MATCHES, pairOf, pairsBetween, standingOf, type Match, type MatchView } from '@shared/matches'
import type { Ticket } from '@shared/ticket'
import { DEMO_LEAD, demoJoinedTickets } from './demoJoined'

const MINUTE = 60_000
/** What the model would say. */
const FOUND: Match[] = [
  { ids: ['demo-match-late', 'demo-match-mail'], why: 'both about refund mails that come a day late', by: 'claude', isSure: true },
  { ids: ['demo-match-late', 'demo-match-template'], why: 'both about the mails after a refund', by: 'claude', isSure: false },
  // Only with `?joined=both`: Claude has worked in each of these.
  { ids: ['SHOP-236', 'demo-joined-412'], why: 'both about refunds of printed gift cards', by: 'claude', isSure: false }
]

export function demoMatchTickets(now: number, repo: string): Ticket[] {
  const jira = (id: string, key: string, title: string, description: string): Ticket => {
    const at = now - 30 * 60 * MINUTE
    return { id, source: 'jira', key, title, description, url: `https://example.com/browse/${key}`, sourceStatus: 'To Do', sourceTime: { at, kind: 'assigned' }, createdAt: at, updatedAt: at, done: false }
  }
  const [lead, , , ...rest] = demoJoinedTickets(now, repo, false)
  const alone = demoJoinedTickets(now, repo, false).slice(1, 3).map((t) => {
    const next = { ...t }
    delete next.joinedTo
    return next
  })
  const naming = alone.map((t): Ticket => ({ ...t, slack: { ...t.slack!, messages: t.slack!.messages!.map((m, i) => (i === 0 ? { ...m, text: `${m.text} It is ${DEMO_LEAD}, I think.` } : m)) } }))
  const [mail] = rest
  const ts = `${Math.floor((now - 18 * MINUTE) / 1000)}.000100`
  const text = 'Three shops tell me that the mail about their refund came the day after. Known?'
  return [
    lead!,
    ...naming,
    jira('demo-match-late', 'SHOP-251', 'Refund mails wait for the night run', 'They should go out within a minute.'),
    jira('demo-match-template', 'SHOP-259', 'New template for the mail after a refund', 'With the logo and the amount.'),
    ...(mail
      ? [{ ...mail, id: 'demo-match-mail', key: 'SLACK-415', title: `Lena Voss: ${text}`, description: text, createdAt: now - 18 * MINUTE, updatedAt: now - 18 * MINUTE, sourceTime: { at: now - 18 * MINUTE, kind: 'sent' as const }, url: `https://example.slack.com/archives/C0DEMO7/p${ts.replace('.', '')}`, slack: { channel: '#shops', channelId: 'C0DEMO7', author: 'Lena Voss', permalink: `https://example.slack.com/archives/C0DEMO7/p${ts.replace('.', '')}`, threadTs: ts, messages: [{ ts, author: 'Lena Voss', text, mentionsMe: true }] } } satisfies Ticket]
      : [])
  ]
}

export interface DemoMatches {
  api: Omit<TdApi['matches'], 'onChanged'>
  /** A ticket has changed. */
  heard(): void
  separated(id: string, others: string[]): void
}
export function createDemoMatches(d: { isOn: boolean; all(): Ticket[]; isEnabled(): boolean; now(): number; emit(view: MatchView): void }): DemoMatches {
  const [apart, asked] = [new Set<string>(), new Set<string>()]
  let mayAskAt = 0
  let look: MatchView['look'] = { at: d.now() - 25 * MINUTE }
  const view = (): MatchView =>
    d.isOn && d.isEnabled() ? { ...standingOf([...matchesByRule(d.all()), ...FOUND], d.all(), { apart, asked }), mayAskAt, look } : { ...NO_MATCHES, look }
  const tell = (): void => d.emit(view())
  const add = (to: Set<string>, pairs: readonly string[]): void => {
    pairs.forEach((p) => to.add(p))
    tell()
  }
  return {
    heard: () => void (d.isOn && setTimeout(tell)),
    separated: (id, others) => add(apart, others.map((x) => pairOf(id, x))),
    api: {
      view: async () => view(),
      async asked(groups) {
        mayAskAt = d.now() + 24 * 60 * MINUTE
        add(asked, groups.flatMap((ids) => pairsBetween(ids, d.all())))
      },
      keepApart: async (pairs) => add(apart, pairs.flatMap((p) => pairsBetween(p, d.all()))),
      async lookNow() {
        look = { ...look, isLooking: true }
        tell()
        await new Promise((r) => setTimeout(r, 1500))
        look = { at: d.now() }
        tell()
        return { ok: true }
      }
    }
  }
}
