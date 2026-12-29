// Joining tickets in the preview: what main does with their files (main/joined/joinDesk.ts), in memory, and the tickets for `?joined=1`: one from
// Jira with two of Slack joined to it, and one more thread that is about the same work. With `?joined=started` Claude has worked in it already, and
// with `?joined=both` in that thread too.
import type { TdApi } from '@shared/ipc'
import { asRow, leadIdOf, othersIn, partsOf, whereRowsStand } from '@shared/joined'
import type { Ticket } from '@shared/ticket'
import { areBeside, besidesOf, toldBesideOf } from '@shared/beside'
import { leadWords, whoLeads, type Worked } from '@shared/whoLeads'
import type { SlackMessage } from '@shared/ticket'
import type { TdEvent } from '@shared/events'

const MINUTE = 60_000
export const DEMO_LEAD = 'SHOP-236'
const SESSION = 'preview-session-shop-236'
const BOTH = 'preview-session-slack-412'
export const DEMO_BOTH = 'demo-joined-412'

function thread(n: number, now: number, channel: string, channelId: string, said: Array<[author: string | null, text: string, minutesAgo: number]>, over: Partial<Ticket> = {}): Ticket {
  const messages = said.map(([author, text, ago]): SlackMessage => ({ ts: `${Math.floor((now - ago * MINUTE) / 1000)}.000100`, author: author ?? 'Sam Roe', text, ...(author === null ? { mine: true } : { mentionsMe: true }) }))
  const [first] = messages
  const at = now - said[0]![2] * MINUTE
  const url = `https://example.slack.com/archives/${channelId}/p${first!.ts.replace('.', '')}`
  return { id: `demo-joined-${n}`, source: 'slack', key: `SLACK-${n}`, title: `${first!.author}: ${first!.text}`, description: first!.text, url, slack: { channel, channelId, author: first!.author, permalink: url, threadTs: first!.ts, messages, readAt: at }, sourceTime: { at, kind: 'sent' }, createdAt: at, updatedAt: at, done: false, ...over }
}

/** `isBeside`: the user keeps both sessions. */
export function demoJoinedTickets(now: number, repo: string, isStarted: boolean, isBoth = false, isBeside = false): Ticket[] {
  const at = now - 26 * 60 * MINUTE
  return [
    {
      id: DEMO_LEAD,
      source: 'jira',
      key: DEMO_LEAD,
      title: 'Refunds fail for printed gift cards',
      url: `https://example.com/browse/${DEMO_LEAD}`,
      description: 'A refund of an order that was paid with a printed gift card stops with "card not found". Digital cards work.',
      sourceStatus: 'In Progress',
      sourceTime: { at, kind: 'assigned' },
      createdAt: at,
      updatedAt: at,
      done: false,
      ...(isBeside && { besides: [DEMO_BOTH] }),
      ...(isStarted && { sessionId: SESSION, repoPath: repo, worktreePath: `${repo}/.claude/worktrees/${DEMO_LEAD}`, branch: 'shop-236-refunds-fail', startMode: 'new-branch' as const })
    },
    thread(408, now, '#support', 'C0DEMO1', [['Maya Lind', 'the refunds of three gift cards hang since noon, can you look?', 95], [null, 'I will.', 80], ['Maya Lind', 'Two more by now. What do I tell them?', 12]], { joinedTo: DEMO_LEAD }),
    thread(410, now, 'Ivo Brandt', 'D0DEMO9', [['Ivo Brandt', 'Customers ask me about their gift cards. Is that the release of Monday?', 70], [null, 'Yes, I am at it.', 64]], { joinedTo: DEMO_LEAD }),
    thread(412, now, '#payments', 'C0DEMO6', [['Jonas Vale', 'Do we know why printed gift cards get no refund?', 31]], isBoth ? { sessionId: BOTH, repoPath: repo, worktreePath: `${repo}/.claude/worktrees/SLACK-412`, branch: 'slack-412-jonas', startMode: 'new-branch', ...(isBeside && { besides: [DEMO_LEAD] }) } : {})
  ]
}
export const demoJoinedEvents = (now: number, isBoth = false): TdEvent[] => {
  const its = { sessionId: isBoth ? BOTH : SESSION }
  return [
    { kind: 'session-launched', at: now - 60 * MINUTE, mode: 'new', ...its },
    { kind: 'prompt', at: now - 59 * MINUTE, text: 'Refunds fail for printed gift cards', fromHelper: false, ...its },
    { kind: 'turn-stop', at: now - 40 * MINUTE, lastMessage: 'The lookup leaves out the prefix of printed cards.', backgroundTasks: [], ...its }
  ]
}

/** `save` tells the window of the ticket, as main does before it answers. */
export function createDemoJoined(d: { all(): Ticket[]; save(t: Ticket): Ticket; isRunning(id: string): boolean; end?(id: string): void; busy?: 'works' | 'runs'; onSeparated?(id: string, others: string[]): void }): TdApi['joined'] {
  let last: { n: number; lead: string; before: Ticket[]; ended: string[] } | undefined
  let joins = 0
  const row = (id: string): Ticket | undefined => {
    const all = d.all()
    const { rowOf, othersOf } = whereRowsStand(all)
    const lead = all.find((t) => t.id === rowOf.get(id))
    return lead && asRow(lead, othersOf.get(lead.id) ?? [])
  }
  const alone = (t: Ticket): Ticket => {
    const next = { ...t }
    delete next.joinedTo
    delete next.toldIn
    return next
  }
  /** Nothing is typed here, but the ticket is noted as told. */
  const tell = (leadId: string): { ok: true } | { ok: false; reason: string } => {
    const lead = row(leadId)
    if (!lead || !d.isRunning(leadId)) return { ok: false, reason: 'Claude Code is not running. Press Resume, then press “Tell Claude”.' }
    for (const t of othersIn(lead)) d.save({ ...t, toldIn: { sessionId: lead.sessionId, at: Date.now() } })
    return { ok: true }
  }
  const get = (id: string): Ticket | undefined => d.all().find((t) => t.id === id)
  return {
    async keepBoth(ids) {
      for (const id of ids) d.save({ ...get(id)!, besides: [...new Set([...besidesOf(get(id)!), ...ids.filter((x) => x !== id)])] })
      return { ok: true }
    },
    besides: async (id) => {
      const t = get(id)
      return t ? d.all().filter((x) => areBeside(t, x)).map((x) => ({ ticketId: x.id, news: toldBesideOf(t, x.id) ? [] : t.id === DEMO_LEAD ? ['commits', 'messages'] : ['all'] })) : []
    },
    async tellBeside(id, otherId) {
      const t = get(id)!
      if (!d.isRunning(id)) return { ok: false, reason: 'Claude Code is not running. Press Resume, then press “Tell Claude”.' }
      d.save({ ...t, toldBesides: { [otherId]: { sessionId: t.sessionId, at: Date.now() } } })
      return { ok: true }
    },
    async notBeside(id, otherId) {
      for (const [x, y] of [[id, otherId], [otherId, id]] as const) {
        const next = { ...get(x)!, besides: besidesOf(get(x)!).filter((z) => z !== y) }
        if (next.besides.length === 0) delete (next as Ticket).besides
        d.save(next)
      }
      return { ok: true }
    },
    tell: async (id) => tell(id),
    look: async (ids) =>
      ids.flatMap((id): Worked[] => {
        const isThread = id === DEMO_BOTH
        return [{ ticketId: id, folder: 'own', files: isThread ? 0 : 3, commits: isThread ? 1 : 2, unpushed: isThread ? 1 : 2, lastAt: Date.now() - (isThread ? 3 * 24 * 60 : 40) * MINUTE, branch: isThread ? 'slack-412-jonas' : 'shop-236-refunds-fail', ...(isThread && d.busy && { busy: d.busy === 'works' ? ['works'] : [{ runs: ['npm run dev'] }] }) }]
      }),
    async join(id, withId, leads, also = [], said = { pauses: [] }) {
      const rows = [id, withId, ...also].map(row)
      if (!rows.every((r) => r !== undefined)) return { refused: 'One of these tickets is not there any more.' }
      if (new Set(rows.map((r) => r.id)).size < rows.length) return { refused: 'These two are joined already.' }
      const parts = rows.flatMap(partsOf)
      const who = whoLeads(parts, d.isRunning, leads)
      if ('refused' in who) return who
      if ('choose' in who || who.pauses.some((t) => !said.pauses.includes(t.id))) return { refused: 'Pick who goes on, then press Join.' }
      const ended = who.pauses.filter((t) => d.isRunning(t.id))
      if (who.lead.id !== leads) return { refused: `${leadWords(who)} That is new, so nothing was joined. Look again, then press Join.` }
      const before = parts.filter((t) => leadIdOf(t) !== (t.id === leads ? undefined : leads))
      for (const t of before) d.save(t.id === leads ? alone(t) : { ...alone(t), joinedTo: leads })
      for (const t of ended) d.end?.(t.id)
      last = { n: ++joins, lead: leads, before, ended: ended.map((t) => t.key) }
      return { lead: leads, n: last.n, ...(d.isRunning(leads) && { told: tell(leads) }) }
    },
    async separate(id) {
      const t = d.all().find((x) => x.id === id)
      if (!t || leadIdOf(t) === undefined) return { refused: `${t?.key ?? 'That ticket'} is joined to no other ticket.` }
      const others = partsOf(row(id)!).map((x) => x.id).filter((x) => x !== id)
      const saved = d.save(alone(t))
      d.onSeparated?.(id, others)
      return saved
    },
    async undo(n) {
      if (last?.n !== n) return { refused: 'There is nothing to take back any more. "Separate" does it.' }
      const draftStays = d.isRunning(last.lead)
      last.before.forEach(d.save)
      const { ended } = last
      last = undefined
      return { ok: true, ...(draftStays && { draftStays }), ...(ended.length > 0 && { ended }) }
    }
  }
}
