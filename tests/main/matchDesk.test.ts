// When the app looks for tickets about the same work, and what it remembers. A look of the small model costs money: a made-up week counts them.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { pairOf, type Match, type MatchView } from '@shared/matches'
import { defaultSettings, type Settings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { createMatchDesk, HOUR, NOT_SAVED, SAME_LIST, TOO_FEW, TOO_SOON, type MatchDesk } from '../../src/main/matches/matchDesk'
import { openMatchFile, type MatchFile } from '../../src/main/matches/matchFile'
import type { MatchList } from '../../src/main/matches/matchPrompt'
import type { Looked } from '../../src/main/matches/matchRun'
import { splitOff } from '../../src/main/watcher/joining'
import { asks, mine, MINUTE, SENT, slackLink, slackTicket } from '../shared/slackTickets'

const jira = (n: number, over: Partial<Ticket> = {}): Ticket => ({ id: `SHOP-${n}`, source: 'jira', key: `SHOP-${n}`, title: `Title ${n}`, createdAt: n, updatedAt: n, done: false, ...over })
const slack = (n: number, text: string, over: Partial<Ticket> = {}): Ticket =>
  slackTicket([asks('Ann Poe', text, SENT + n * MINUTE)], { channelId: `C0CHAN0${n}`, permalink: slackLink(SENT + n * MINUTE, `C0CHAN0${n}`) }, { id: `slack-${n}`, key: `SLACK-${n}`, createdAt: 1000 + n, ...over })

const DAY = 24 * HOUR
let now: number
let timers: Array<{ at: number; fn: () => void }>
let root: string
let tickets: Ticket[]
let settings: Settings
let online: boolean
let idle: 'active' | 'idle'
let checking: boolean
let looks: Array<{ at: number; list: MatchList }>
let answer: (list: MatchList, signal: AbortSignal) => Looked
let cannotSave: boolean
let desk: MatchDesk
let last: MatchView | undefined
let errors: unknown[]

let saving = 0
/** What was asked for is done, files too. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 4 || saving > 0; i++) await new Promise((r) => setImmediate(r))
}
async function openFile(): Promise<MatchFile> {
  const file = await openMatchFile(root, (e) => errors.push(e))
  const save = (): Promise<void> => cannotSave ? Promise.reject(new Error('ENOSPC')) : (saving++, file.save().finally(() => saving--))
  return { kept: file.kept, ...(file.problem !== undefined && { problem: file.problem }), save }
}
async function pass(ms: number): Promise<void> {
  const end = now + ms
  for (;;) {
    await settle()
    const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0]
    if (!next) break
    timers.splice(timers.indexOf(next), 1)
    now = Math.max(now, next.at)
    next.fn()
  }
  now = end
}
async function open(offReason?: string): Promise<void> {
  timers = []
  desk = createMatchDesk({
    file: await openFile(),
    tickets: async () => tickets,
    runner: { look: async (list, signal) => (looks.push({ at: now, list }), answer(list, signal)), stop: () => undefined },
    settings: async () => settings,
    publicChannels: async () => ['C0CHAN03'],
    presence: { isOnline: () => online, idleState: () => idle },
    isChecking: () => checking,
    onChanged: (v) => (last = v),
    onError: (e) => errors.push(e),
    now: () => now,
    setTimer(fn, ms) {
      const t = { at: now + ms, fn }
      timers.push(t)
      return () => void (timers.includes(t) && timers.splice(timers.indexOf(t), 1))
    },
    ...(offReason !== undefined && { offReason })
  })
  await desk.start()
}
/** A check brings these. */
async function report(...more: Ticket[]): Promise<void> {
  tickets = [...tickets.filter((t) => !more.some((m) => m.id === t.id)), ...more]
  desk.onTicket()
  await pass(1000)
}
const saved = (): Record<string, unknown> => JSON.parse(readFileSync(join(root, 'matches.json'), 'utf8')) as Record<string, unknown>
const sure = (...ids: string[]): Match => ({ ids, why: 'both about the refund mails', by: 'claude', isSure: true })

beforeEach(async () => {
  now = SENT + 30 * DAY
  root = mkdtempSync(join(tmpdir(), 'td-matches-'))
  tickets = [jira(1), slack(2, 'the mails are late')]
  settings = { ...defaultSettings, slackScope: 'all' }
  cannotSave = false
  ;[online, idle, checking, looks, answer, errors, last] = [true, 'active', false, [], () => ({ found: [] }), [], undefined]
  await open()
})

describe('when the small model looks', () => {
  it('a minute after a check has brought something, and at most once an hour', async () => {
    await pass(3 * HOUR)
    expect(looks).toHaveLength(0)
    await report(slack(3, 'mails?'))
    await pass(MINUTE / 2)
    expect(looks).toHaveLength(0)
    await pass(MINUTE)
    expect(looks).toHaveLength(1)
    await report(slack(4, 'and these?'))
    await report(slack(5, 'and those?'))
    await pass(50 * MINUTE)
    expect(looks).toHaveLength(1)
    await pass(15 * MINUTE)
    expect(looks).toHaveLength(2)
    expect(looks[1]!.at - looks[0]!.at).toBeGreaterThanOrEqual(HOUR)
    await pass(5 * HOUR)
    expect(looks).toHaveLength(2)
  })

  it('not for what the user does: a tag, a done ticket, one made by hand, an answer of their own', async () => {
    await report({ ...jira(1), todo: { at: 1 } }, { ...jira(7), source: 'manual' }, slackTicket([asks('Ann Poe', 'the mails are late', SENT + 2 * MINUTE), mine('On it', SENT + 9 * MINUTE)], { channelId: 'C0CHAN02', permalink: slackLink(SENT + 2 * MINUTE, 'C0CHAN02') }, { id: 'slack-2', key: 'SLACK-2' }))
    await report({ ...jira(1), done: true })
    await pass(3 * HOUR)
    expect(looks).toHaveLength(0)
  })

  it('sends what the settings of now allow: of Slack a channel that is known as public, and nothing of Teams when that is off', async () => {
    settings = { ...settings, slackScope: 'public', teamsEnabled: false }
    await report(slack(3, 'mails?'), slack(4, 'pay of Jo'))
    await pass(2 * MINUTE)
    expect([...looks[0]!.list.ids.keys()]).toEqual(['SLACK-3', 'SHOP-1'])
  })

  it('never for a list that it has seen', async () => {
    await report(slack(3, 'mails?'))
    await pass(HOUR)
    // Gone and there again, as a file that could not be read for a while; and a message in a done ticket, which is in no list.
    await report(slack(4, 'thanks', { done: true }))
    await pass(3 * HOUR)
    expect(looks).toHaveLength(1)
    expect(await desk.lookNow()).toEqual({ refused: SAME_LIST })
    expect(looks).toHaveLength(1)
  })

  it('not while the user is away, offline, in a pause, before the answer about Slack, while a check runs, or when it is off', async () => {
    const hold: Array<[() => void, () => void]> = [
      [() => (idle = 'idle'), () => (idle = 'active')],
      [() => (online = false), () => (online = true)],
      [() => (checking = true), () => (checking = false)],
      [() => (settings = { ...settings, watcherEnabled: false }), () => (settings = { ...settings, watcherEnabled: true })],
      [() => delete settings.slackScope, () => (settings = { ...settings, slackScope: 'all' })],
      [() => (settings = { ...settings, findMatches: false }), () => (settings = { ...settings, findMatches: true })]
    ]
    for (const [i, [begin, end]] of hold.entries()) {
      begin()
      await report(slack(10 + i, `news ${i}`))
      await pass(3 * HOUR)
      expect(looks, `hold ${i}`).toHaveLength(i)
      end()
      desk.settingsSaved()
      await pass(2 * MINUTE)
      expect(looks, `after ${i}`).toHaveLength(i + 1)
    }
  })

  it('after a failure later each time, and without a Haiku not at all until "Look now"', async () => {
    answer = () => ({ problem: 'Claude is busy just now.' })
    await report(slack(3, 'mails?'))
    await pass(DAY)
    // At 0, 2, 6 and 14 hours.
    expect(looks).toHaveLength(4)
    expect(last!.look.problem).toBe('Claude is busy just now.')
    answer = () => ({ problem: 'No Haiku.', hasNoHaiku: true })
    await pass(2 * DAY)
    expect(looks).toHaveLength(5)
    await report(slack(4, 'more'))
    await pass(3 * DAY)
    expect(looks).toHaveLength(5)
    answer = () => ({ found: [] })
    expect(await desk.lookNow()).toEqual({ ok: true })
    await settle()
    expect(last!.look).toEqual({ at: now })
  })

  it('in a launch that holds the checks off never, also not by a press', async () => {
    await open('Held off')
    await report(slack(3, 'mails?'))
    await pass(DAY)
    expect([await desk.lookNow(), looks.length]).toEqual([{ refused: 'Held off' }, 0])
  })

  it('a quit in the middle does not pay for the same list again', async () => {
    let end!: () => void
    const before = answer
    await report(slack(3, 'mails?'))
    answer = () => new Promise<Looked>((r) => (end = () => r({ found: [] }))) as unknown as Looked
    await pass(2 * MINUTE)
    expect(looks).toHaveLength(1)
    void desk.stop()
    answer = before
    await open()
    await pass(DAY)
    end()
    expect(looks).toHaveLength(1)
  })

  it('a made-up week: each check brings something, every 20 minutes of nine hours a day, with a new start every three hours', async () => {
    let n = 100
    for (let day = 0; day < 7; day++) {
      // On two days nobody is there.
      idle = day < 5 ? 'active' : 'idle'
      for (let check = 0; check < 27; check++) {
        if (check % 9 === 0) await open()
        await report(slack(n++, `news ${n}`))
        await pass(20 * MINUTE - 1000)
      }
      idle = 'idle'
      await pass(15 * HOUR)
    }
    const gaps = looks.slice(1).map((l, i) => l.at - looks[i]!.at)
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(HOUR)
    expect(new Set(looks.map((l) => l.list.text)).size).toBe(looks.length)
    // 189 checks have brought something. The nine hours of a day have room for ten looks at most.
    expect(looks.length).toBeLessThanOrEqual(5 * 10)
    expect(looks.length).toBeGreaterThan(5 * 8)
  }, 60_000)

  it('a clock that was set back holds nothing for long', async () => {
    await report(slack(3, 'mails?'))
    now -= 30 * DAY
    desk.settingsSaved()
    await pass(2 * MINUTE)
    expect(looks).toHaveLength(1)
  })

  it('"Look now" has a minute between two, also when each fails', async () => {
    answer = () => ({ problem: 'Claude is busy just now.' })
    expect(await desk.lookNow()).toEqual({ ok: true })
    for (let i = 0; i < 5; i++) expect(await desk.lookNow()).toEqual({ refused: TOO_SOON })
    expect(looks).toHaveLength(1)
    await pass(MINUTE)
    expect(await desk.lookNow()).toEqual({ ok: true })
    expect(looks).toHaveLength(2)
  })

  it('"Look now" says what is so: too few tickets, or that nothing could be saved, and then nothing was looked at', async () => {
    tickets = [jira(1)]
    expect(await desk.lookNow()).toEqual({ refused: TOO_FEW })
    tickets = [jira(1), slack(2, 'the mails are late')]
    cannotSave = true
    expect(await desk.lookNow()).toEqual({ refused: NOT_SAVED })
    expect([looks.length, errors.length]).toEqual([0, 1])
    cannotSave = false
    expect(await desk.lookNow()).toEqual({ ok: true })
    expect(looks).toHaveLength(1)
  })

  it('an answer that cannot be used is not paid for again by itself, and takes nothing back', async () => {
    answer = () => ({ found: [sure('SHOP-1', 'slack-2')] })
    await report(slack(3, 'hm'))
    await pass(2 * MINUTE)
    answer = () => ({ problem: 'Claude’s answer could not be used.', wasAnswer: true })
    await report(slack(4, 'hm'))
    await pass(3 * DAY)
    expect([looks.length, last!.question.length, last!.look.problem]).toEqual([2, 1, 'Claude’s answer could not be used.'])
    // The user may ask again.
    expect(await desk.lookNow()).toEqual({ ok: true })
  })

  it('turning it off ends a look that runs, which is no failure, and it looks again once it is on', async () => {
    let signal: AbortSignal | undefined
    answer = (_l, s) => new Promise<Looked>((r) => ((signal = s), s.addEventListener('abort', () => r({ problem: 'It was stopped.' })))) as unknown as Looked
    await report(slack(3, 'mails?'))
    await pass(2 * MINUTE)
    expect([looks.length, last!.look.isLooking, signal!.aborted]).toEqual([1, true, false])
    settings = { ...settings, findMatches: false }
    desk.settingsSaved()
    await settle()
    expect([signal!.aborted, (await desk.view()).look]).toEqual([true, {}])
    settings = { ...settings, findMatches: true }
    answer = () => ({ found: [] })
    desk.settingsSaved()
    await pass(50 * MINUTE)
    expect(looks).toHaveLength(1)
    await pass(15 * MINUTE)
    expect(looks).toHaveLength(2)
  })
})

describe('what is remembered', () => {
  it('what Claude has found is there after a new start, and goes when a later look does not say it, unless the user was asked', async () => {
    answer = () => ({ found: [sure('SHOP-1', 'slack-2')] })
    await report(slack(3, 'hm'))
    await pass(2 * MINUTE)
    expect(last!.question).toMatchObject([{ ids: ['SHOP-1', 'slack-2'], by: 'claude' }])
    await open()
    expect((await desk.view()).question).toHaveLength(1)
    answer = () => ({ found: [] })
    await report(slack(4, 'hm'))
    await pass(2 * HOUR)
    expect((await desk.view()).question).toEqual([])
  })

  it('the question: not in the first minute, once a day, and a pair once', async () => {
    await report(slack(3, 'SHOP-1?'))
    const first = await desk.view()
    expect(first.question).toMatchObject([{ among: ['SHOP-1', 'slack-3'] }])
    await open()
    expect((await desk.view()).mayAskAt).toBe(now + MINUTE)
    await desk.asked([['SHOP-1', 'slack-3']])
    const { question, mayAskAt, lines } = await desk.view()
    expect([question, mayAskAt, lines['SHOP-1']!.ids]).toEqual([[], now + DAY, ['slack-3']])
    await open()
    expect(await desk.view()).toMatchObject({ question: [], mayAskAt: now + DAY })
  })

  it('"Keep apart" is for each ticket of both rows, and so is what was separated', async () => {
    await report(slack(3, 'SHOP-1?', { joinedTo: 'slack-2' }))
    await desk.keepApart([['SHOP-1', 'slack-2']])
    expect(saved()['apart']).toEqual([pairOf('SHOP-1', 'slack-2'), pairOf('SHOP-1', 'slack-3')])
    expect((await desk.view()).lines).toEqual({})
  })

  it('says when "Keep apart" could not be saved', async () => {
    cannotSave = true
    await expect(desk.keepApart([['SHOP-1', 'slack-2']])).rejects.toThrow('ENOSPC')
  })

  it('what the user has taken apart counts as kept apart: each row of now with each other one', async () => {
    tickets = [jira(1), slack(2, 'x', { joinedTo: 'SHOP-1' }), slack(3, 'y'), slack(4, 'z', { joinedTo: 'slack-3' })]
    await desk.takenApart(['slack-3', 'slack-4', 'SHOP-1'])
    expect((saved()['apart'] as string[]).toSorted()).toEqual([pairOf('SHOP-1', 'slack-3'), pairOf('SHOP-1', 'slack-4'), pairOf('slack-2', 'slack-3'), pairOf('slack-2', 'slack-4')])
  })

  it('"Show as its own ticket" is not asked about', async () => {
    const t = slack(8, 'is SHOP-1 the reason?')
    tickets = [jira(1, { linked: [t.slack!] }), { ...t, mergedInto: 'SHOP-1' }]
    const { own, rest } = splitOff(tickets, 'SHOP-1', { channelId: 'C0CHAN08', threadTs: t.slack!.threadTs }, now)!
    tickets = [rest!, own]
    expect(await desk.view()).toMatchObject({ question: [], lines: {} })
  })

  it('off, there is neither a question nor a line, and no word of a ticket is ever in the file', async () => {
    await report(slack(3, 'SHOP-1 is a secret'))
    await pass(2 * MINUTE)
    expect(JSON.stringify(saved())).not.toMatch(/secret|late/)
    settings = { ...settings, findMatches: false }
    expect(await desk.view()).toMatchObject({ question: [], lines: {}, mayAskAt: null })
  })

  it('a file that cannot be read is not replaced: then nothing is asked, and nothing looks', async () => {
    writeFileSync(join(root, 'matches.json'), '{ "apart": 7 }')
    await open()
    await report(slack(3, 'SHOP-1?'))
    await pass(DAY)
    await desk.keepApart([['SHOP-1', 'slack-3']])
    expect([looks.length, errors.length, readFileSync(join(root, 'matches.json'), 'utf8')]).toEqual([0, 1, '{ "apart": 7 }'])
    expect(await desk.view()).toMatchObject({ question: [], lines: {}, mayAskAt: null, look: { problem: expect.stringContaining('cannot be read') } })
    expect(await desk.lookNow()).toHaveProperty('refused')
  })

  it('what a newer version has written there stays', async () => {
    writeFileSync(join(root, 'matches.json'), '{ "later": { "x": 1 } }')
    await open()
    await desk.keepApart([['SHOP-1', 'slack-2']])
    expect(saved()).toMatchObject({ later: { x: 1 }, apart: [pairOf('SHOP-1', 'slack-2')] })
  })
})
