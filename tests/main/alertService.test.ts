import { describe, expect, it, vi } from 'vitest'
import type { Notice } from '@shared/alerts'
import type { TdEvent } from '@shared/events'
import { IPC } from '@shared/ipc'
import { defaultNotifications, type NotificationSettings } from '@shared/settings'
import { WATCHER_TICKET_ID, type SlackMessage, type SlackRef, type Ticket } from '@shared/ticket'
import { createAlertFeed, createAlertService, createNotificationHolder, createNotifier, isInFront, slackAsk, whoLooks, type OsNotification } from '../../src/main/alerts/alertService'
import { applyInboxItem } from '../../src/main/watcher/inbox'

/** Where the app is: in front, or behind other windows or hidden. */
type Place = 'in front' | 'behind'

function setup(over: Partial<NotificationSettings> = {}, place: Place = 'behind') {
  const sent: OsNotification[] = []
  const glows: Notice[][] = []
  /** What the window heard of where the app is: with each notice, and on its own ("front"). */
  const told: Array<boolean | 'front'> = []
  const badges: number[] = []
  let beeps = 0
  let timers: Array<{ fn: () => void; at: number }> = []
  let timerMs: number | undefined
  let now = 0
  const settings = { ...defaultNotifications, ...over }
  const svc = createAlertService({
    notify: (n) => sent.push(n),
    glow: (batch, inFront) => {
      glows.push(batch)
      told.push(inFront)
    },
    front: () => told.push('front'),
    beep: () => void beeps++,
    setBadge: (n) => badges.push(n),
    isInFront: () => place === 'in front',
    settings: () => settings,
    now: () => now,
    setTimer: (fn, ms) => {
      const timer = { fn, at: now + ms }
      timers.push(timer)
      timerMs = ms
      return () => void (timers = timers.filter((t) => t !== timer))
    }
  })
  return {
    svc,
    sent,
    glows,
    told,
    badges,
    beeps: () => beeps,
    timerMs: () => timerMs,
    settings,
    titles: () => sent.map((n) => n.title),
    /** What glowed, one word a notice. */
    glowed: () => glows.flat().map((n) => `${n.ticketId}:${n.kind}`),
    /** Moves the clock, running each timer when it is due. */
    at: (t: number): void => {
      for (;;) {
        const due = timers.filter((x) => x.at <= t).sort((a, b) => a.at - b.at)[0]
        if (!due) break
        timers = timers.filter((x) => x !== due)
        now = Math.max(now, due.at)
        due.fn()
      }
      now = t
    },
    /** The app comes to the front, or leaves it. `unheard`: no event tells the service. */
    go: (to: Place, unheard = false): void => {
      place = to
      if (to === 'in front' && !unheard) svc.onFront()
    }
  }
}

it.each<Place>(['in front', 'behind'])('a message to a Slack group of the user is only said to the window, for a dot, with the app %s', (place) => {
  const t = setup({}, place)
  t.svc.onGroupAsk('SLACK-1')
  t.at(10 * 60_000)
  expect([t.glows, t.sent, t.beeps(), t.badges.filter((n) => n > 0)]).toEqual([[[{ ticketId: 'SLACK-1', kind: 'new', quiet: true }]], [], 0, []])
})

describe('a Jira issue that is open again', () => {
  it.each<Place>(['in front', 'behind'])('only glows, with the app %s: no banner, no sound, and nothing on the Dock', (place) => {
    const t = setup({}, place)
    t.svc.onReopened('PAY-1')
    t.at(10 * 60_000)
    expect(t.glows).toEqual([[{ ticketId: 'PAY-1', kind: 'new', reopened: true }]])
    // The window lets it glow at once, or once somebody sees it.
    expect(t.told).toEqual([place === 'in front'])
    expect([t.sent, t.beeps(), t.badges.filter((n) => n > 0)]).toEqual([[], 0, []])
  })
})

const S = { sessionId: 's' }
/** The hook events of one ticket's session, without their time. `by`: a helper's id; without one, Main. */
const session = {
  launched: { kind: 'session-launched', ...S, mode: 'new' },
  resumed: { kind: 'session-launched', ...S, mode: 'resume' },
  /** Typed `/clear`: one conversation ends and another begins, in the same process. */
  cleared: [{ kind: 'session-end', ...S, reason: 'clear' }, { kind: 'session-launched', ...S, mode: 'clear' }],
  prompt: { kind: 'prompt', ...S, text: 'go', fromHelper: false },
  helper: (id: string) => [
    { kind: 'tool-start', ...S, toolUseId: `u-${id}`, tool: 'Agent', input: { subagent_type: 'general-purpose' } },
    { kind: 'tool-end', ...S, toolUseId: `u-${id}`, tool: 'Agent', launchedAgentId: id }
  ],
  asks: (command: string, by?: string) => [
    { kind: 'tool-start', ...S, toolUseId: command, tool: 'Bash', input: { command }, ...(by !== undefined && { agentId: by, agentType: 'general-purpose' }) },
    { kind: 'permission-request', ...S, tool: 'Bash', input: { command }, ...(by !== undefined && { agentId: by }) }
  ],
  ends: (command: string, by?: string) => ({ kind: 'tool-end', ...S, toolUseId: command, tool: 'Bash', ...(by !== undefined && { agentId: by, agentType: 'general-purpose' }) }),
  helperStops: (id: string) => ({ kind: 'helper-stop', ...S, agentId: id, agentType: 'general-purpose' }),
  /** Main's turn is over, while these helpers go on. */
  stops: (...helpers: string[]) => ({ kind: 'turn-stop', ...S, backgroundTasks: helpers.map((id) => ({ id, type: 'subagent', status: 'running' })) })
}

/** The service behind the real feed. `play` sends events at a time, in seconds. */
function live(over: Partial<NotificationSettings> = {}, place?: Place) {
  const t = setup(over, place)
  const feed = createAlertFeed({ store: { readEvents: async () => [], get: async () => ({ key: 'TD-1' }) }, service: t.svc })
  return {
    ...t,
    play: async (second: number, ...events: Array<object | object[]>): Promise<void> => {
      t.at(second * 1000)
      for (const e of events.flat()) await feed.onEvent('t1', { ...e, at: second * 1000 } as TdEvent)
    },
    seconds: (second: number): void => t.at(second * 1000)
  }
}

describe('alert service', () => {
  const need = (t: ReturnType<typeof setup>, id: string, at: number): void => {
    t.at(at)
    t.svc.onStatus(id, 'working')
    t.svc.onStatus(id, 'needs-you', { key: id.toUpperCase() })
  }

  it('the first alert fires immediately', () => {
    const t = setup()
    need(t, 'a', 0)
    expect(t.sent.map((n) => [n.title, n.silent])).toEqual([['A needs you', true]])
  })

  it('alerts within 5s are merged into one follow-up', () => {
    const t = setup()
    need(t, 'a', 0)
    need(t, 'b', 1000)
    need(t, 'c', 4000)
    expect(t.sent).toHaveLength(1)
    expect(t.timerMs()).toBe(4000)
    t.at(5000)
    expect(t.sent.map((n) => n.title)).toEqual(['A needs you', '2 more tickets need you'])
  })

  it('a resolved alert is dropped from the follow-up', () => {
    const t = setup({ sound: true })
    need(t, 'a', 0)
    need(t, 'b', 1000)
    need(t, 'c', 2000)
    t.svc.onStatus('b', 'working')
    t.at(5000)
    expect(t.sent.map((n) => [n.title, n.silent])).toEqual([['A needs you', false], ['C needs you', false]])
  })

  it('a quiet period resets to immediate', () => {
    const t = setup()
    need(t, 'a', 0)
    need(t, 'b', 20_000)
    expect(t.sent.map((n) => n.title)).toEqual(['A needs you', 'B needs you'])
  })

  it('a flicker within 10s does not re-alert', () => {
    const t = setup()
    need(t, 'a', 0)
    t.at(2000)
    t.svc.onStatus('a', 'working')
    t.at(3000)
    t.svc.onStatus('a', 'needs-you', { key: 'A' })
    t.at(9000)
    expect(t.sent.map((n) => n.title)).toEqual(['A needs you'])
    t.svc.onStatus('a', 'working')
    t.at(60_000)
    expect(t.sent.map((n) => n.title)).toEqual(['A needs you'])
  })

  it('a real second needs-you after 10s does', () => {
    const t = setup()
    need(t, 'a', 0)
    t.at(2000)
    t.svc.onStatus('a', 'working')
    t.at(12_001)
    t.svc.onStatus('a', 'needs-you', { key: 'A' })
    expect(t.sent.map((n) => n.title)).toEqual(['A needs you', 'A needs you'])
  })

  it('the follow-up never repeats a ticket from the leading fire', () => {
    const t = setup()
    t.at(0)
    t.svc.onStatus('a', 'working')
    t.svc.onStatus('a', 'your-turn', { key: 'A' }) // finished: fires
    t.at(1000)
    t.svc.onStatus('a', 'working')
    t.svc.onStatus('b', 'working')
    t.svc.onStatus('b', 'your-turn', { key: 'B' })
    t.at(2000)
    t.svc.onStatus('a', 'your-turn', { key: 'A' }) // again, within the window
    t.at(5000)
    expect(t.sent.map((n) => n.title)).toEqual(['A: Claude finished', 'B: Claude finished'])
  })

  it('a repeat sends nothing', () => {
    const t = setup()
    t.svc.onStatus('a', 'working')
    t.svc.onStatus('a', 'needs-you', { key: 'A' })
    t.svc.onStatus('a', 'needs-you', { key: 'A' })
    expect(t.sent).toHaveLength(1)
  })

  it('badge equals count of needs-you tickets and clears at 0', () => {
    const t = setup()
    t.svc.onStatus('a', 'needs-you')
    t.svc.onStatus('b', 'needs-you')
    t.svc.onStatus('c', 'working')
    expect(t.badges.at(-1)).toBe(2)
    t.svc.onStatus('a', 'working')
    expect(t.badges.at(-1)).toBe(1)
    t.svc.onStatus('b', 'your-turn')
    expect(t.badges.at(-1)).toBe(0)
  })

  it('badge leaves out done tickets, the watcher, ended sessions and honours its toggle', () => {
    const t = setup()
    t.svc.onStatus(WATCHER_TICKET_ID, 'needs-you')
    t.svc.onStatus('a', 'needs-you')
    t.svc.onStatus('b', 'needs-you')
    t.svc.onTicket({ id: 'a', done: true })
    expect(t.badges.at(-1)).toBe(1)
    t.svc.onRunning(['b'])
    t.svc.onRunning([])
    expect(t.badges.at(-1)).toBe(0)
    const off = setup({ dockBadge: false })
    off.svc.onStatus('a', 'needs-you')
    expect(off.badges.at(-1) ?? 0).toBe(0)
  })
})

describe('a glow in the app, and a banner only when it is out of sight', () => {
  const need = (t: ReturnType<typeof setup>, id: string): void => {
    t.svc.onStatus(id, 'working')
    t.svc.onStatus(id, 'needs-you', { key: id.toUpperCase() })
  }
  const ask = (t: ReturnType<typeof setup>, n: number, message = `message ${n}`): void => t.svc.onSlackAsk({ id: `s-${n}`, key: `SLACK-${n}`, title: `Person ${n}`, message })

  it('in front it glows at once, and there is no banner', () => {
    const t = setup({}, 'in front')
    need(t, 'a')
    expect(t.glows).toEqual([[{ ticketId: 'a', kind: 'needs-you' }]])
    t.at(60_000)
    expect([t.sent, t.beeps()]).toEqual([[], 0])
  })

  it('in front with the sound on: one beep in 5 s, and for new Slack messages one in 60 s, neither in place of the other', () => {
    const t = setup({ sound: true }, 'in front')
    const beepsAt = (at: number, what: () => void): number => {
      t.at(at)
      const before = t.beeps()
      what()
      return t.beeps() - before
    }
    expect([beepsAt(0, () => need(t, 'a')), beepsAt(1000, () => ask(t, 1)), beepsAt(4999, () => need(t, 'b')), beepsAt(5000, () => need(t, 'c'))]).toEqual([1, 1, 0, 1])
    expect([beepsAt(60_999, () => ask(t, 2)), beepsAt(61_000, () => ask(t, 3)), beepsAt(61_000, () => need(t, 'd'))]).toEqual([0, 1, 1])
    expect(t.glowed()).toHaveLength(7)
    expect(t.sent).toEqual([])
  })

  it.each([[true], [false]])('behind: it glows at once and has one banner; the sound (%s) is that of the banner only', (sound) => {
    const t = setup({ sound })
    need(t, 'a')
    ask(t, 1)
    expect(t.glowed()).toEqual(['a:needs-you', 's-1:new'])
    expect(t.sent.map((n) => [n.title, n.silent])).toEqual([['A needs you', !sound], ['Person 1', !sound]])
    expect(t.beeps()).toBe(0)
  })

  it.each([[300], [3900]])('16 new Slack messages, one every %d ms, behind: the first, and one for the other 15 a minute later', (gap) => {
    const t = setup()
    for (let n = 0; n < 16; n++) {
      t.at(n * gap)
      ask(t, n)
    }
    t.at(59_999)
    expect(t.titles()).toEqual(['Person 0'])
    expect(t.glows).toHaveLength(16)
    t.at(60_000)
    expect(t.titles()).toEqual(['Person 0', '15 more new Slack messages'])
    expect(t.sent[1]?.ticketIds).toHaveLength(15)
    // The minute counts from the last banner.
    t.at(61_000)
    ask(t, 16)
    t.at(119_999)
    expect(t.sent).toHaveLength(2)
    t.at(120_000)
    expect(t.titles().at(-1)).toBe('Person 16')
    t.at(180_000)
    ask(t, 17)
    expect(t.titles().at(-1)).toBe('Person 17')
  })

  it("a question's banner never waits for a Slack one, nor the other way round", () => {
    const t = setup()
    ask(t, 1)
    t.at(1000)
    ask(t, 2)
    need(t, 'a')
    expect(t.titles()).toEqual(['Person 1', 'A needs you'])
    t.at(2000)
    need(t, 'b')
    t.at(6000)
    expect(t.titles()).toEqual(['Person 1', 'A needs you', 'B needs you'])
    t.at(60_000)
    expect(t.titles()).toEqual(['Person 1', 'A needs you', 'B needs you', 'Person 2'])
    const other = setup()
    need(other, 'a')
    other.at(1000)
    ask(other, 1)
    expect(other.titles()).toEqual(['A needs you', 'Person 1'])
  })

  it('the switches turn off the glow with the banner; a new message has none', () => {
    const t = setup({ needsYou: false, finished: false, sound: true }, 'in front')
    need(t, 'a')
    t.svc.onStatus('b', 'working')
    t.svc.onStatus('b', 'your-turn')
    t.svc.onStatus('c', 'working')
    t.svc.onStatus('c', 'your-turn', { cause: 'error' })
    expect([t.glows, t.beeps()]).toEqual([[], 0])
    ask(t, 1)
    expect([t.glowed(), t.beeps()]).toEqual([['s-1:new'], 1])
  })

  it('no glow on first sight, on a repeat, or for what a new session makes stale', () => {
    const t = setup()
    t.svc.onStatus('a', 'needs-you')
    t.svc.onStatus('a', 'needs-you')
    t.svc.onStatus('b', 'working')
    t.svc.reset('b')
    t.svc.onStatus('b', 'your-turn')
    expect(t.glows).toEqual([])
  })

  it.each([['', false], [', also when nothing tells of it, as after the screen is unlocked', true]])('coming to the front while banners are held drops them, not the glow%s', (_name, unheard) => {
    const t = setup()
    need(t, 'a')
    ask(t, 1)
    t.at(1000)
    need(t, 'b')
    ask(t, 2)
    t.go('in front', unheard)
    t.at(120_000)
    expect(t.titles()).toEqual(['A needs you', 'Person 1'])
    expect(t.glowed()).toEqual(['a:needs-you', 's-1:new', 'b:needs-you', 's-2:new'])
  })

  it('a quick look at the app is enough, and what comes after it has a banner again', () => {
    const t = setup()
    need(t, 'a')
    t.at(1000)
    need(t, 'b')
    ask(t, 1)
    ask(t, 2)
    t.go('in front')
    t.go('behind')
    t.at(3000)
    need(t, 'c')
    ask(t, 3)
    t.at(61_000)
    expect(t.titles()).toEqual(['A needs you', 'Person 1', 'C needs you', 'Person 3'])
  })

  it('a window that gets the focus while the screen is locked drops nothing: nobody sees it', () => {
    const t = setup()
    need(t, 'a')
    t.at(1000)
    need(t, 'b')
    t.svc.onFront()
    t.at(60_000)
    expect(t.titles()).toEqual(['A needs you', 'B needs you'])
  })

  it('the window hears with each notice whether the app is in front, and when it comes there: then it lets glow what waited', () => {
    const t = setup()
    need(t, 'a')
    // The window has the focus, but the screen is locked.
    t.svc.onFront()
    ask(t, 1)
    expect(t.told).toEqual([false, false])
    t.go('in front')
    expect(t.told).toEqual([false, false, 'front'])
    need(t, 'b')
    expect(t.told.at(-1)).toBe(true)
    t.go('behind')
    ask(t, 2)
    expect(t.told.at(-1)).toBe(false)
  })

  it('a second message of a thread is in the follow-up with its own words, and one marked done meanwhile is not', () => {
    const t = setup()
    ask(t, 1)
    t.at(1000)
    ask(t, 1, 'and prod is down')
    ask(t, 2)
    t.svc.onTicket({ id: 's-2', done: true })
    t.at(60_000)
    expect(t.sent.map((n) => [n.title, n.body])).toEqual([['Person 1', 'message 1'], ['Person 1', 'and prod is down']])
  })

  it('nothing that waits of a ticket is told once it is marked done', () => {
    const t = setup()
    need(t, 'other')
    t.at(1000)
    need(t, 'a') // its banner is held for 5 s
    t.svc.onStatus('a', 'needs-you', { key: 'A', cause: 'question' }) // and its next question for 10 s
    t.svc.onTicket({ id: 'a', done: true })
    t.at(60_000)
    expect(t.titles()).toEqual(['OTHER needs you'])
    expect(t.glowed()).toEqual(['other:needs-you', 'a:needs-you'])
  })

  it('a held banner is about the last thing that happened to its ticket', () => {
    const t = setup()
    need(t, 'other')
    t.at(1000)
    t.svc.onStatus('a', 'working')
    t.svc.onStatus('a', 'your-turn', { key: 'A', cause: 'error' })
    t.svc.onStatus('a', 'working')
    t.svc.onStatus('a', 'your-turn', { key: 'A' })
    t.at(5000)
    expect(t.titles()).toEqual(['OTHER needs you', 'A: Claude finished'])
    expect(t.glows).toHaveLength(3)
  })

  it('a new session does not take a new message with it', () => {
    const t = setup()
    ask(t, 1)
    ask(t, 2)
    t.svc.reset('s-2')
    t.at(60_000)
    expect(t.titles()).toEqual(['Person 1', 'Person 2'])
  })
})

describe('the banner of a Slack ticket', () => {
  const link = (n: number, channel = 'C0123ABCD'): string => `https://x.slack.com/archives/${channel}/p17000000${n}0000100`
  const said = (n: number, text: string, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: `17000000${n}0.000100`, author: 'Jane Doe', text, ...over })
  const bannerOf = (t: Ticket): [string, string] => {
    const { svc, sent } = setup()
    svc.onSlackAsk(slackAsk(t))
    return [sent[0]!.title, sent[0]!.body]
  }
  const saved = (slack: Partial<SlackRef>, over: Partial<Ticket> = {}): Ticket => ({
    id: 's1', source: 'slack', key: 'SLACK-1', title: '@you in #payments: > can you check the export?', createdAt: 1, updatedAt: 1, done: false,
    slack: { channel: '#payments', author: 'Jane Doe', permalink: link(1), threadTs: '1700000010.000100', ...slack },
    ...over
  })

  it('has who asked as its title and what was asked as its text, without markup, on one short line', () => {
    const t = saved({ messages: [said(1, `> <@U1|sam>\n> see <https://example.com/a|the doc> &amp; tell ${'x'.repeat(300)}`, { mentionsMe: true })] })
    const [title, body] = bannerOf(t)
    expect(title).toBe('Jane Doe')
    expect(body).toMatch(/^@sam see the doc & tell x+…$/)
    expect(body.length).toBeLessThanOrEqual(120)
  })

  it("is about the ask, also when the report's own text is what the user wrote", () => {
    const messages = [said(1, 'I will be out today', { author: 'Sam Lee', mine: true }), said(2, 'can you check the export?', { mentionsMe: true })]
    const report = { channel: '#payments', author: 'Sam Lee', permalink: link(1), threadTs: messages[0]!.ts, text: messages[0]!.text, messages }
    const { ticket, change } = applyInboxItem([], report, 1_700_000_100_000)
    expect(change).toBe('new')
    expect(bannerOf(ticket)).toEqual(['Jane Doe', 'can you check the export?'])
  })

  describe('of a thread that is attached to another ticket', () => {
    const thread = (n: number, author: string, text: string): SlackRef => ({ channel: '#exports', channelId: 'C0999WXYZ', author, permalink: link(n, 'C0999WXYZ'), threadTs: `17000000${n}0.000100`, messages: [said(n, text, { author, mentionsMe: true })] })
    const tell = (t: Ticket, ref?: SlackRef) => {
      const { svc, sent, glows } = setup()
      svc.onSlackAsk(slackAsk(t, ref))
      return { ...sent[0]!, glows }
    }

    it('names who wrote there and what, and leads to the ticket it is attached to', () => {
      const asked = thread(2, 'Jane Doe', 'is ABC-1 still open?')
      const jira: Ticket = { id: 'ABC-1', source: 'jira', key: 'ABC-1', title: 'Fix the export', description: 'from Jira', createdAt: 1, updatedAt: 1, done: false, linked: [thread(1, 'Sam Roe', 'older'), asked] }
      expect(tell(jira, asked)).toMatchObject({ title: 'Jane Doe', body: 'is ABC-1 still open?', ticketIds: ['ABC-1'] })
      // The window hears who it was and which thread, so that it neither names nor lights another one; no text of a message.
      expect(tell(jira, asked).glows).toEqual([[{ ticketId: 'ABC-1', kind: 'new', from: 'Jane Doe', thread: { channelId: 'C0999WXYZ', threadTs: '1700000020.000100' } }]])
    })

    it('of a message posted in two channels it is about the one that has just come, also when the other ticket asks later', () => {
      const again = thread(1, 'Jane D', 'can you check the export?')
      const t = saved({ messages: [said(5, 'and the import?', { mentionsMe: true })], permalink: link(5) }, { linked: [again] })
      expect(tell(t, again)).toMatchObject({ title: 'Jane D', body: 'can you check the export?', ticketIds: ['s1'] })
      expect(tell(t)).toMatchObject({ title: 'Jane Doe', body: 'and the import?' })
    })
  })

  it.each<[string, Partial<SlackRef>, string]>([
    ['a channel', {}, 'Message in #payments'],
    ['a direct message', { channel: 'DM with Jane Doe', permalink: link(1, 'D0123ABCD') }, 'Direct message with Jane Doe']
  ])('without an author it says where: %s, and never "@you in"', (_name, slack, title) => {
    const t = saved({ ...slack, author: '' })
    expect(bannerOf(t)).toEqual([title, 'can you check the export?'])
    // The window hears the same words.
    const { svc, glows } = setup()
    svc.onSlackAsk(slackAsk(t))
    expect(glows).toEqual([[{ ticketId: 's1', kind: 'new', label: title, thread: { channelId: expect.stringMatching(/^[CD]0123ABCD$/), threadTs: '1700000010.000100' } }]])
  })
})

describe('a question right after the last one (audit A12)', () => {
  const asks = (t: ReturnType<typeof setup>, at: number): void => {
    t.at(at)
    t.svc.onStatus('t1', 'needs-you', { key: 'TD-1' })
  }
  const answered = (t: ReturnType<typeof setup>, at: number): void => {
    t.at(at)
    t.svc.onStatus('t1', 'working')
  }
  /** Asked, and answered at 20 s. */
  const first = (over: Partial<NotificationSettings> = {}, place?: Place): ReturnType<typeof setup> => {
    const t = setup(over, place)
    t.svc.onStatus('t1', 'working')
    asks(t, 0)
    answered(t, 20_000)
    return t
  }

  it.each<[Place]>([['behind'], ['in front']])('a second question that is still open long after the flicker window is announced, %s', (place) => {
    const t = first({}, place)
    asks(t, 26_000)
    t.at(29_999)
    expect(t.glows).toHaveLength(1)
    t.at(30_000)
    expect(t.glows).toHaveLength(2)
    t.at(20 * 60_000)
    expect(t.titles()).toEqual(place === 'in front' ? [] : ['TD-1 needs you', 'TD-1 needs you'])
    expect(t.glows).toHaveLength(2)
  })

  it('one that is answered before is not, and the 10 s count from the last answer', () => {
    const t = first()
    asks(t, 26_000)
    answered(t, 27_000)
    asks(t, 28_000)
    t.at(36_999)
    expect(t.glows).toHaveLength(1)
    t.at(37_000)
    expect(t.glows).toHaveLength(2)
    answered(t, 38_000)
    asks(t, 39_000)
    answered(t, 40_000)
    t.at(20 * 60_000)
    expect(t.glows).toHaveLength(2)
  })

  it.each<[string, (t: ReturnType<typeof setup>) => void]>([
    ['its process ends', (t) => { t.svc.onRunning(['t1']); t.svc.onRunning([]) }],
    ['a new session starts', (t) => t.svc.reset('t1')],
    ['the switch is turned off', (t) => void (t.settings.needsYou = false)]
  ])('nothing is announced when %s meanwhile', (_name, change) => {
    const t = first()
    asks(t, 26_000)
    change(t)
    t.at(20 * 60_000)
    expect([t.titles(), t.glows.length]).toEqual([['TD-1 needs you'], 1])
  })

  it.each<[string, (t: ReturnType<typeof setup>) => void]>([
    ['a Resume', (t) => t.svc.reset('t1')],
    ['the end of its process', (t) => { t.svc.onRunning(['t1']); t.svc.onRunning([]) }]
  ])('one right after %s has its banner too: the one before was of another process', (_name, change) => {
    const t = setup()
    t.svc.onStatus('t1', 'working')
    asks(t, 0)
    t.at(1000)
    change(t)
    t.svc.onStatus('t1', 'your-turn')
    t.svc.onStatus('t1', 'working')
    asks(t, 3000)
    expect(t.glows).toHaveLength(2)
    t.at(5000)
    expect(t.titles()).toEqual(['TD-1 needs you', 'TD-1 needs you'])
  })

  describe('/clear while it is held', () => {
    it("a helper's question that stays open is told", async () => {
      const t = live()
      await t.play(0, session.launched, session.prompt, session.helper('a'), session.asks('npm test', 'a'))
      await t.play(20, session.ends('npm test', 'a'), session.stops('a'))
      await t.play(23, session.asks('npm run lint', 'a'))
      await t.play(25, session.cleared)
      t.seconds(29.999)
      expect(t.glowed()).toEqual(['t1:needs-you'])
      t.seconds(600)
      expect(t.glowed()).toEqual(['t1:needs-you', 't1:needs-you'])
      expect(t.sent[1]?.body).toBe('Permission needed to use Bash')
    })

    it("Main's question is gone with its conversation", async () => {
      const t = live()
      await t.play(0, session.launched, session.prompt, session.asks('npm test'))
      await t.play(20, session.ends('npm test'))
      await t.play(23, session.asks('npm run lint'))
      await t.play(25, session.cleared)
      t.seconds(600)
      expect(t.glowed()).toEqual(['t1:needs-you'])
      // And the new conversation starts afresh.
      await t.play(601, session.prompt, session.asks('npm test'))
      expect(t.glowed()).toEqual(['t1:needs-you', 't1:needs-you'])
    })
  })

  it('it is told once when the banner of the one before was still held', () => {
    const t = setup()
    t.svc.onStatus('other', 'working')
    t.svc.onStatus('other', 'needs-you', { key: 'O-1' })
    t.svc.onStatus('t1', 'working')
    asks(t, 1000)
    answered(t, 2000)
    asks(t, 3000)
    t.at(20 * 60_000)
    expect(t.titles()).toEqual(['O-1 needs you', 'TD-1 needs you'])
  })

  it('a long run of banners of other tickets does not swallow it', () => {
    const t = setup()
    t.svc.onStatus('t1', 'working')
    asks(t, 0)
    const others = (from: number, to: number): void => {
      for (let at = from; at <= to; at += 2000) {
        t.at(at)
        t.svc.onStatus(`o-${at}`, 'working')
        t.svc.onStatus(`o-${at}`, 'needs-you', { key: 'O-1' })
      }
    }
    others(1000, 19_000)
    answered(t, 20_000)
    others(21_000, 25_000)
    asks(t, 26_000)
    others(27_000, 41_000)
    t.at(60_000)
    expect(t.sent.filter((n) => n.ticketIds.includes('t1'))).toHaveLength(2)
  })
})

describe('behind a question that still seems open: no event says that one was answered', () => {
  const Q = 't1:needs-you'
  const DONE = 't1:finished'

  it('another question is told: a helper runs an approved command, and a minute later Main asks', async () => {
    const t = live()
    await t.play(0, session.launched, session.prompt, session.helper('a'))
    await t.play(3, session.asks('npm test', 'a'))
    expect([t.glowed(), t.titles()]).toEqual([[Q], ['TD-1 needs you']])
    // The person approves it and goes to another app. No event says so.
    await t.play(60, session.asks('git push'))
    expect([t.glowed(), t.titles()]).toEqual([[Q, Q], ['TD-1 needs you', 'TD-1 needs you']])
    t.seconds(300)
    expect(t.glowed()).toHaveLength(2)
  })

  it('so is one of an MCP server, and a reminder of an open one is not', async () => {
    const t = live({}, 'in front')
    await t.play(0, session.launched, session.prompt, session.asks('npm test'))
    await t.play(60, { kind: 'notification', ...S, notificationType: 'permission_prompt', message: 'Claude needs your permission to use Bash' })
    t.seconds(100)
    expect(t.glowed()).toEqual([Q])
    await t.play(120, { kind: 'elicitation', ...S, message: 'Which project?' })
    expect(t.glowed()).toEqual([Q, Q])
  })

  it('questions at the same time are told at once, and once more after 10 s if one is still open, with the words of the latest', async () => {
    const t = live()
    await t.play(0, session.launched, session.prompt, session.helper('a'), session.helper('b'))
    await t.play(1, session.asks('npm test', 'a'), session.asks('npm run lint', 'b'))
    await t.play(4, { kind: 'elicitation', ...S, message: 'Which project?' })
    t.seconds(10.999)
    expect(t.glowed()).toEqual([Q])
    t.seconds(300)
    expect(t.glowed()).toEqual([Q, Q])
    expect(t.sent.map((n) => n.body)).toEqual(['Permission needed to use Bash', 'Which project?'])
  })

  it('an answer in the app is no news, also while another question is open, and the end of the work after it is', async () => {
    const t = live()
    const said = (question: string): object => ({ kind: 'question-answered', ...S, question, said: 'yes' })
    await t.play(0, session.launched, session.prompt, session.asks('npm test', 'a'), session.asks('git push'))
    t.seconds(60)
    expect(t.glowed()).toEqual([Q, Q])
    await t.play(70, said('git push@0'))
    t.seconds(140)
    await t.play(150, said('npm test@0'))
    t.seconds(240)
    expect(t.glowed()).toEqual([Q, Q])
    await t.play(250, session.stops())
    expect(t.glowed()).toEqual([Q, Q, DONE])
  })

  it('and not again when all of them were answered within the 10 s', async () => {
    const t = live()
    await t.play(0, session.launched, session.prompt, session.helper('a'), session.helper('b'))
    await t.play(1, session.asks('npm test', 'a'), session.asks('npm run lint', 'b'))
    await t.play(5, session.ends('npm test', 'a'), session.ends('npm run lint', 'b'))
    t.seconds(300)
    expect(t.glowed()).toEqual([Q])
  })

  it('there is never more than one notice of questions in 10 s, however many are asked', async () => {
    const t = live({}, 'in front')
    await t.play(0, session.launched, session.prompt, session.helper('a'))
    for (let s = 1; s <= 30; s++) await t.play(s, session.asks(`command ${s}`, s % 2 ? 'a' : undefined))
    t.seconds(300)
    // At 1, 11, 21 and 31 s.
    expect(t.glowed()).toEqual([Q, Q, Q, Q])
  })

  it('with its switch off none is told, also when it is turned off while one is held', async () => {
    const off = live({ needsYou: false })
    await off.play(0, session.launched, session.prompt, session.asks('npm test'))
    await off.play(60, session.asks('git push', 'a'))
    expect(off.glows).toEqual([])
    const t = live()
    await t.play(0, session.launched, session.prompt, session.asks('npm test'))
    await t.play(1, session.asks('git push', 'a'))
    t.settings.needsYou = false
    t.seconds(300)
    expect(t.glowed()).toEqual([Q])
  })

  it('a turn that ends after a refusal in words has finished', async () => {
    const t = live()
    await t.play(0, session.launched, session.prompt, session.asks('npm test'))
    await t.play(60, { ...session.stops(), lastMessage: 'I left the tests alone.' })
    expect(t.glowed()).toEqual([Q, DONE])
    expect(t.sent.at(-1)).toMatchObject({ title: 'TD-1: Claude finished', body: 'I left the tests alone.' })
  })

  it('so has one that waited for a helper, which then asked and stopped', async () => {
    const t = live()
    await t.play(0, session.launched, session.prompt, session.helper('a'))
    await t.play(10, session.stops('a'))
    await t.play(20, session.asks('npm test', 'a'))
    expect(t.glowed()).toEqual([Q])
    await t.play(80, session.helperStops('a'))
    expect(t.glowed()).toEqual([Q, DONE])
  })

  describe('an API error of Main', () => {
    const FAILED = { ticketId: 't1', kind: 'finished', failed: true }
    const ERROR = 'TD-1: Claude stopped on an error'
    const fails = { kind: 'turn-failed', ...S, error: 'rate_limit' }

    it("is told while a helper's question still seems open, which stays told as it was", async () => {
      const t = live()
      await t.play(0, session.launched, session.prompt, session.helper('a'))
      await t.play(3, session.asks('npm test', 'a'))
      // The person approves it, and the command runs on.
      await t.play(60, fails)
      expect(t.glows).toEqual([[{ ticketId: 't1', kind: 'needs-you' }], [FAILED]])
      expect(t.sent.map((n) => [n.title, n.body])).toEqual([['TD-1 needs you', 'Permission needed to use Bash'], [ERROR, 'The rate limit was reached. Try again in a while.']])
      expect(t.badges.at(-1)).toBe(1)
    })

    it('takes no question with it that is held', async () => {
      const t = live()
      await t.play(0, session.launched, session.prompt, session.helper('a'), session.asks('npm test'))
      await t.play(2, session.asks('npm run lint', 'a'))
      await t.play(4, fails)
      t.seconds(300)
      expect(t.glows).toEqual([[{ ticketId: 't1', kind: 'needs-you' }], [FAILED], [{ ticketId: 't1', kind: 'needs-you' }]])
    })

    it.each<[string, object[]]>([
      ['its command ends', [session.ends('npm test', 'a')]],
      ['it stops', [session.ends('npm test', 'a'), session.helperStops('a')]]
    ])('keeps its banner when the helper goes on while that is held: %s', async (_name, events) => {
      const t = live()
      await t.play(0, session.launched, session.prompt, session.helper('a'))
      await t.play(3, session.asks('npm test', 'a'))
      await t.play(5, fails)
      await t.play(6, events)
      t.seconds(300)
      expect(t.titles().filter((x) => x === ERROR)).toHaveLength(1)
    })

    it('but not when Main works again by then', async () => {
      const t = live()
      await t.play(0, session.launched, session.prompt, session.helper('a'))
      await t.play(3, session.asks('npm test', 'a'))
      await t.play(4, session.ends('npm test', 'a'))
      await t.play(5, fails)
      await t.play(6, session.prompt)
      t.seconds(300)
      expect(t.titles()).toEqual(['TD-1 needs you'])
    })
  })

  it.each<[string, object[]]>([
    ['Esc', [{ kind: 'interrupt', ...S, source: 'user' }]],
    ['a hook that stops the turn', [{ kind: 'interrupt', ...S, source: 'system' }]],
    ['/clear', session.cleared],
    ['the end of the process', [{ kind: 'session-end', ...S, reason: 'process-exit' }]],
    ['a Resume', [session.resumed]]
  ])('%s is no finish', async (_name, events) => {
    const t = live()
    await t.play(0, session.launched, session.prompt, session.asks('npm test'))
    await t.play(60, events)
    t.seconds(300)
    expect(t.glowed()).toEqual([Q])
  })

  it('nor is /clear while Claude works: the person ended that', async () => {
    const t = live()
    await t.play(0, session.launched, session.prompt)
    await t.play(60, session.cleared)
    expect(t.glows).toEqual([])
  })
})

describe('how a turn ended (audit A6)', () => {
  const s = { sessionId: 's' }
  async function after(end: TdEvent, over: Partial<NotificationSettings> = {}) {
    const t = setup(over)
    const feed = createAlertFeed({ store: { readEvents: async () => [], get: async () => ({ key: 'TD-1' }) }, service: t.svc })
    await feed.onEvent('t1', { kind: 'session-launched', at: 1, ...s, mode: 'new' })
    await feed.onEvent('t1', { kind: 'prompt', at: 2, ...s, text: 'go', fromHelper: false })
    await feed.onEvent('t1', end)
    return t
  }

  it('a turn that died on an API error says so in plain words, and never that it finished', async () => {
    const t = await after({ kind: 'turn-failed', at: 3, ...s, error: 'rate_limit' })
    expect(t.sent.map((n) => [n.title, n.body])).toEqual([['TD-1: Claude stopped on an error', 'The rate limit was reached. Try again in a while.']])
    expect(t.glows).toEqual([[{ ticketId: 't1', kind: 'finished', failed: true }]])
  })

  it.each([[undefined], ['user']])('a turn the person ended with Esc is not announced (source %s), and the status is known', async (source) => {
    const t = await after({ kind: 'interrupt', at: 3, ...s, ...(source !== undefined && { source }) })
    expect([t.sent, t.glows]).toEqual([[], []])
    t.svc.onStatus('t1', 'needs-you', { key: 'TD-1' })
    expect(t.titles()).toEqual(['TD-1 needs you'])
    expect(t.badges.at(-1)).toBe(1)
  })

  it.each([['system'], ['session']])('one that a %s ended is: the person did not do that', async (source) => {
    expect((await after({ kind: 'interrupt', at: 3, ...s, source })).glowed()).toEqual(['t1:finished'])
  })

  it('a turn that ends by itself is finished, as before', async () => {
    const t = await after({ kind: 'turn-stop', at: 3, ...s, backgroundTasks: [], lastMessage: 'All done.' })
    expect(t.sent.map((n) => [n.title, n.body])).toEqual([['TD-1: Claude finished', 'All done.']])
    expect(t.glows).toEqual([[{ ticketId: 't1', kind: 'finished' }]])
  })
})

describe('first sight and a new session never alert (I1)', () => {
  const ev = {
    perm: (at: number): TdEvent => ({ kind: 'permission-request', at, sessionId: 's', tool: 'Bash' }),
    prompt: (at: number): TdEvent => ({ kind: 'prompt', at, sessionId: 's', text: 'go', fromHelper: false }),
    launched: (at: number): TdEvent => ({ kind: 'session-launched', at, sessionId: 's2', mode: 'resume' }),
    stop: (at: number): TdEvent => ({ kind: 'turn-stop', at, sessionId: 's2', backgroundTasks: [] })
  }
  function rig(history: TdEvent[]) {
    const t = setup()
    const all = [...history]
    const feed = createAlertFeed({ store: { readEvents: async () => [...all], get: async () => ({ key: 'PAY-1' }) }, service: t.svc })
    return {
      t,
      send: async (e: TdEvent): Promise<void> => {
        all.push(e)
        await feed.onEvent('t', e)
      }
    }
  }

  it('no alert on first sight after restart, even mid-turn', async () => {
    for (const history of [[ev.prompt(1), ev.perm(2)], [ev.prompt(1)]]) {
      const r = rig(history)
      await r.send(ev.launched(10))
      await r.send(ev.stop(11)) // resume's first turn-stop is judged from the new session, not the stale working
      expect(r.t.sent.map((n) => n.title)).toEqual([])
      expect(r.t.badges.at(-1) ?? 0).toBe(0)
    }
    const r = rig([ev.prompt(1)])
    await r.send(ev.perm(2)) // first sight is itself a needs-you event
    expect(r.t.sent).toEqual([])
  })

  it('session-launched resets the baseline', async () => {
    const r = rig([])
    await r.send(ev.launched(1))
    await r.send(ev.prompt(2))
    await r.send(ev.perm(3))
    expect(r.t.sent.map((n) => n.title)).toEqual(['PAY-1 needs you'])
    await r.send(ev.launched(4)) // stale needs-you is gone; the new session starts silent
    await r.send(ev.stop(5))
    expect(r.t.sent).toHaveLength(1)
    expect(r.t.badges.at(-1)).toBe(0)
  })
})

describe('alert feed', () => {
  const perm = (at: number): TdEvent => ({ kind: 'permission-request', at, sessionId: 's', tool: 'Bash' })
  const prompt = (at: number): TdEvent => ({ kind: 'prompt', at, sessionId: 's', text: 'go', fromHelper: false })

  it('loads a ticket history on first sight, so old events never alert, then alerts on a change', async () => {
    const calls: Array<[string, string]> = []
    const history = [prompt(1)]
    const feed = createAlertFeed({
      store: { readEvents: async () => [...history, perm(2)], get: async () => ({ key: 'PAY-1' }) },
      service: { onStatus: (id, st) => void calls.push([id, st]), reset: () => undefined }
    })
    await feed.onEvent('t', perm(2))
    expect(calls).toEqual([['t', 'needs-you']]) // the history is one silent baseline
    await feed.onEvent('t', { kind: 'turn-stop', at: 3, sessionId: 's', backgroundTasks: [] })
    expect(calls.at(-1)).toEqual(['t', 'your-turn'])
  })

  it('does not count an event twice when the history read already included it', async () => {
    const seen: string[] = []
    const feed = createAlertFeed({
      store: { readEvents: async () => [prompt(1), perm(2)], get: async () => undefined },
      service: { onStatus: (_id, st) => void seen.push(st), reset: () => undefined }
    })
    await Promise.all([feed.onEvent('t', perm(2)), feed.onEvent('t', perm(2))])
    expect(seen).toEqual(['needs-you', 'needs-you'])
  })

  it('still alerts, without the key, when the ticket file cannot be read', async () => {
    const seen: unknown[] = []
    const onError = vi.fn()
    const feed = createAlertFeed({
      store: { readEvents: async () => [prompt(1)], get: async () => Promise.reject(new Error('ticket.json could not be read')) },
      service: { onStatus: (_id, st, info) => void seen.push([st, info]), reset: () => undefined },
      onError
    })
    await feed.onEvent('t', prompt(1))
    await feed.onEvent('t', perm(2))
    expect(seen.at(-1)).toEqual(['needs-you', { message: 'Permission needed to use Bash', cause: 'question' }])
    expect(onError).not.toHaveBeenCalled()
  })
})

describe('helpers that work on after the turn', () => {
  const s = { sessionId: 's' }
  const helper = (id: string) => ({ ...s, agentId: id, agentType: id.startsWith('n') ? 'Explore' : 'general-purpose' })
  const launch = (id: string, caller?: string): TdEvent => ({ kind: 'tool-start', at: 0, ...(caller ? helper(caller) : s), toolUseId: `u-${id}`, tool: 'Agent', input: { subagent_type: helper(id).agentType } })
  const launched = (id: string, caller?: string): TdEvent => ({ kind: 'tool-end', at: 0, ...(caller ? helper(caller) : s), toolUseId: `u-${id}`, tool: 'Agent', launchedAgentId: id })
  const call = (id: string): TdEvent => ({ kind: 'tool-start', at: 0, ...helper(id), toolUseId: `c-${id}`, tool: 'Read', input: {} })
  const stop = (id: string): TdEvent => ({ kind: 'helper-stop', at: 0, ...helper(id) })
  const start: TdEvent[] = [{ kind: 'session-launched', at: 0, ...s, mode: 'new' }, { kind: 'prompt', at: 0, ...s, text: 'go', fromHelper: false }]
  const background = (...ids: string[]): TdEvent[] => ids.flatMap((id) => [launch(id), launched(id)])
  const esc: TdEvent = { kind: 'interrupt', at: 0, ...s }
  const failed: TdEvent = { kind: 'turn-failed', at: 0, ...s, error: 'overloaded' }

  it.each<[string, TdEvent[], TdEvent[]]>([
    ['three after Esc', [...start, ...background('a', 'b', 'c'), esc], [call('a'), call('b'), call('c'), stop('a'), stop('b'), stop('c')]],
    ['three after an API error', [...start, ...background('a', 'b', 'c'), failed], [call('a'), call('b'), call('c'), stop('b'), stop('c'), stop('a')]],
    ['one that waits for a helper of its own', [...start, ...background('a'), launch('n', 'a'), call('n'), esc], [call('n'), stop('n'), launched('n', 'a'), stop('a')]]
  ])('"Claude finished" is said once, after the last: %s', async (_name, watched, away) => {
    const t = setup({ finished: true }, 'in front')
    const feed = createAlertFeed({ store: { readEvents: async () => [], get: async () => ({ key: 'PAY-1' }) }, service: t.svc })
    // A minute between two events, so that no alert is merged with another.
    let minute = 0
    const send = async (e: TdEvent): Promise<number> => {
      minute++
      t.at(minute * 60_000)
      await feed.onEvent('t', { ...e, at: minute * 60_000 } as TdEvent)
      return t.sent.length
    }
    // The person watches until the turn is over, then goes to another app.
    for (const e of watched) expect(await send(e)).toBe(0)
    t.go('behind')
    const counts: number[] = []
    for (const e of away) counts.push(await send(e))
    expect(counts).toEqual([...away.slice(1).map(() => 0), 1])
    expect(t.sent[0]?.title).toMatch(/finished/)
  })
})

describe('whether the app is in front', () => {
  const win = (over: Partial<Record<'isDestroyed' | 'isFocused', boolean>> = {}) => ({ isDestroyed: () => over.isDestroyed ?? false, isFocused: () => over.isFocused ?? true })
  const mac = (state: 'active' | 'idle' | 'locked' | 'unknown') => ({ idleState: () => state })

  it('is when one of its windows has the focus and the screen is not locked; a Mac that is only idle changes nothing', () => {
    for (const state of ['active', 'idle', 'unknown'] as const) expect(isInFront([win({ isFocused: false }), win()], mac(state))).toBe(true)
    expect(isInFront([win()], mac('locked'))).toBe(false)
    expect(isInFront([win({ isFocused: false })], mac('active'))).toBe(false)
    expect(isInFront([], mac('active'))).toBe(false)
  })

  it('and somebody looks at it only when the Mac was used within the last minute', () => {
    const asked: number[] = []
    const used = (state: 'active' | 'idle' | 'locked' | 'unknown') => ({ idleState: (sec: number) => (asked.push(sec), state) })
    expect((['active', 'idle', 'unknown', 'locked'] as const).map((state) => whoLooks([win()], used(state)))).toEqual(['somebody', 'idle', 'idle', 'nobody'])
    expect(whoLooks([win({ isFocused: false })], used('active'))).toBe('nobody')
    expect(new Set(asked)).toEqual(new Set([60]))
  })

  it('a window that is gone is not asked', () => {
    const gone = { isDestroyed: () => true, isFocused: () => { throw new Error('Object has been destroyed') } }
    expect(isInFront([gone], mac('active'))).toBe(false)
  })
})

describe('notifier', () => {
  it('clicking the notification selects the ticket and opens the terminal', () => {
    let onClick: (() => void) | undefined
    const shown = vi.fn()
    const created: Array<Record<string, unknown>> = []
    const showWindow = vi.fn()
    const send = vi.fn()
    const notify = createNotifier({
      isSupported: () => true,
      holder: createNotificationHolder(),
      create: (o) => {
        created.push(o)
        return { on: (e, cb) => void (e === 'click' && (onClick = cb)), show: shown }
      },
      showWindow,
      send
    })
    notify({ kind: 'needs-you', title: 'PAY-1 needs you', body: 'Allow?', ticketIds: ['t1', 't2'], silent: true })
    expect(created[0]).toMatchObject({ title: 'PAY-1 needs you', body: 'Allow?', silent: true })
    expect(shown).toHaveBeenCalled()
    onClick?.()
    expect(showWindow).toHaveBeenCalled()
    expect(send).toHaveBeenCalledWith(IPC.systemOnSelectTicket, 't1', { terminal: true })
  })

  it.each<[OsNotification['kind'], boolean]>([['needs-you', true], ['finished', true], ['new', false]])(
    'a click (%s) chooses the ticket first and shows the window then: what was open there must not count as looked at',
    (kind, terminal) => {
      let onClick: (() => void) | undefined
      const calls: unknown[][] = []
      const notify = createNotifier({
        isSupported: () => true,
        holder: createNotificationHolder(),
        create: () => ({ on: (e, cb) => void (e === 'click' && (onClick = cb)), show: () => undefined }),
        showWindow: () => calls.push(['the window']),
        send: (...args) => calls.push(args)
      })
      notify({ kind, title: 't', body: 'b', ticketIds: ['t1', 't2'], silent: true })
      onClick?.()
      expect(calls).toEqual([[IPC.systemOnSelectTicket, 't1', { terminal }], ['the window']])
    }
  )

  it('clicking one for a new Slack message selects the ticket, and shows no terminal: it may have none', () => {
    let onClick: (() => void) | undefined
    const send = vi.fn()
    const notify = createNotifier({
      isSupported: () => true,
      holder: createNotificationHolder(),
      create: () => ({ on: (e, cb) => void (e === 'click' && (onClick = cb)), show: () => undefined }),
      showWindow: () => undefined,
      send
    })
    notify({ kind: 'new', title: 'Jane Doe', body: 'can you look?', ticketIds: ['s1'], silent: true })
    onClick?.()
    expect(send.mock.calls).toEqual([[IPC.systemOnSelectTicket, 's1', { terminal: false }]])
  })

  it('does nothing where notifications are unsupported', () => {
    const create = vi.fn()
    createNotifier({ isSupported: () => false, holder: createNotificationHolder(), create, showWindow: vi.fn(), send: vi.fn() })({ kind: 'needs-you', title: 't', body: '', ticketIds: ['a'], silent: true })
    expect(create).not.toHaveBeenCalled()
  })
})

describe('notification holder', () => {
  it('notifications are held until click or close', () => {
    const holder = createNotificationHolder()
    const handlers: Array<Partial<Record<'click' | 'close', () => void>>> = []
    const notify = createNotifier({
      isSupported: () => true,
      holder,
      create: () => {
        const h: Partial<Record<'click' | 'close', () => void>> = {}
        handlers.push(h)
        return { on: (e, cb) => void (h[e] = cb), show: () => undefined }
      },
      showWindow: () => undefined,
      send: () => undefined
    })
    notify({ kind: 'needs-you', title: 'a', body: '', ticketIds: ['1'], silent: true })
    notify({ kind: 'needs-you', title: 'b', body: '', ticketIds: ['2'], silent: true })
    expect(holder.size()).toBe(2)
    handlers[0]?.click?.()
    expect(holder.size()).toBe(1)
    handlers[1]?.close?.()
    expect(holder.size()).toBe(0)
  })

  it('keeps at most 20, dropping the oldest', () => {
    const holder = createNotificationHolder()
    const releases = Array.from({ length: 25 }, () => holder.hold({}))
    expect(holder.size()).toBe(20)
    releases[0]?.() // already dropped: harmless
    expect(holder.size()).toBe(20)
  })
})
