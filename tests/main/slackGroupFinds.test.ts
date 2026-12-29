import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { GroupTag } from '@shared/groupCandidates'
import { defaultSettings, type Settings } from '@shared/settings'
import type { SlackMessage, Ticket } from '@shared/ticket'
import { ID_BEGINS } from '../../src/main/watcher/slackCourier'
import { createGroupDesk, openGroupFile, LOOKS_AGAIN_MS, type GroupFinds, type GroupNews } from '../../src/main/watcher/slackGroupFinds'

// Invented.
const [DEVS, SUPPORT] = ['S0AEXAMPLE1', 'S09EXAMPLE2']
const [ROOT, REPLY] = ['1798545600.000100', '1798545700.000100']
const NOW = 1_798_550_000_000
const tag = (id: string, over: Partial<GroupTag> = {}): GroupTag => ({ id, channelId: 'C0EXAMPLE1', threadTs: ROOT, ts: ROOT, place: 'deploys', author: 'Ravi Oduya', text: `<@${id}> can somebody look?`, ...over })
const ticket = (messages: SlackMessage[]): Ticket => ({
  id: 'slack-1', key: 'SLACK-1', source: 'slack', title: 'x', createdAt: 1, updatedAt: 1, done: false,
  slack: { channel: 'deploys', author: 'Ravi Oduya', permalink: `https://example.slack.com/archives/C0EXAMPLE1/p${ROOT.replace('.', '')}`, threadTs: '', messages }
})
const finds = (over: Partial<GroupFinds> = {}): GroupNews => ({ finds: { found: [], wrote: [], isWhole: true, hasErrors: false, ...over }, isRead: true, spared: [] })

let folder: string
let tickets: Ticket[]
let settings: Settings
let time = NOW
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'slack-groups-'))
  tickets = []
  time = NOW
  settings = { ...defaultSettings, slackScope: 'all' }
})
afterEach(() => rm(folder, { recursive: true, force: true, maxRetries: 5 }))

async function setUp() {
  const [onChanged, onError] = [vi.fn(), vi.fn()]
  const desk = createGroupDesk({
    file: await openGroupFile(folder, onError),
    tickets: async () => tickets,
    update: async (id, change) => void (tickets = tickets.map((t) => (t.id === id ? change(t) : t))),
    settings: async () => settings,
    saveSettings: async (change) => {
      settings = change(settings)
      await desk.settingsSaved(settings)
    },
    onChanged,
    now: () => time,
    onError,
    setTimer: (fn) => (fn(), () => undefined)
  })
  await desk.settingsSaved(settings)
  return { desk, onChanged, onError, work: () => desk.forCheck({ ...settings, scope: 'all', hasReads: false }) }
}

it('Slack is looked through once, by the first check that can, and never again by itself, after a start of the app neither', async () => {
  const { desk, work, onChanged } = await setUp()
  // In parts: all at once was 40 times the price of a check, as a long request costs five times as much (tried with the real Slack).
  const asked: string[] = []
  for (const [i, part] of [{ found: [tag(DEVS)] }, { found: [tag(SUPPORT, { channelId: 'C0EXAMPLE9' })] }, {}, { wrote: [`C0EXAMPLE1/${ROOT}`] }].entries()) {
    const its = await work()
    expect([i, its]).toEqual([i, { find: { begins: ID_BEGINS.slice(2 * i, 2 * i + 2), threads: [] } }])
    asked.push(...its.find!.begins)
    await desk.heard(its, finds(part))
    // A start of the app in between goes on where it was.
    if (i < 3) expect([i, (await desk.view()).isDue, (await (await setUp()).work()).find?.begins]).toEqual([i, true, ID_BEGINS.slice(2 * i + 2, 2 * i + 4)])
  }
  expect(asked).toEqual(ID_BEGINS)
  expect(onChanged.mock.lastCall![0]).toMatchObject({ isDue: false, lookedAt: NOW, hasAnswered: false, candidates: [{ id: DEVS, wroteIn: 1, isNear: true }, { id: SUPPORT, isNear: false }] })
  expect(await work()).toEqual({})
  const again = await setUp()
  expect(await again.work()).toEqual({})
  expect((await again.desk.view()).candidates).toHaveLength(2)
})

it('a look that brings no whole answer is made three times, and then only for the press of the user', async () => {
  const { desk, work } = await setUp()
  for (let i = 0; i < 3; i++) await desk.heard(await work(), [finds({ isWhole: false }), { isRead: false, spared: [] }, finds({ hasErrors: true })][i]!)
  expect([await work(), (await desk.view()).isDue]).toEqual([{}, false])
  await desk.lookAgain()
  expect(await work()).toEqual({ find: { begins: ID_BEGINS.slice(0, 2), threads: [] } })
})

it('what the user says is saved, marks the tickets that are there, and is not asked again', async () => {
  tickets = [ticket([{ ts: ROOT, author: 'Ravi Oduya', text: `<!subteam^${DEVS}> can somebody look?` }, { ts: REPLY, author: 'Mina Sato', text: `<!subteam^${SUPPORT}> or you?` }])]
  const { desk, work } = await setUp()
  expect((await desk.view()).candidates.map((c) => c.id).sort()).toEqual([SUPPORT, DEVS])
  await desk.answer({ mine: [{ id: DEVS, name: ' shop-devs ' }], not: [SUPPORT] })
  expect([settings.teamHandles, settings.groupNames]).toEqual([[DEVS], { [DEVS]: 'shop-devs' }])
  expect(tickets[0]!.slack!.messages!.map((m) => m.groups)).toEqual([[DEVS], undefined])
  expect(await desk.view()).toMatchObject({ candidates: [], hasAnswered: true })
  // Its first search goes further back, once.
  const its = await work()
  expect(its).toMatchObject({ newGroups: [DEVS] })
  await desk.heard(its, finds())
  expect((await work()).newGroups).toBeUndefined()
  while ((await desk.view()).isDue) await desk.heard(await work(), finds())
  expect(await work()).toEqual({})
  // Taken out in Settings: its marks go, and it is not asked about.
  await desk.settingsSaved({ teamHandles: [] })
  settings = { ...settings, teamHandles: [] }
  expect([tickets[0]!.slack!.messages![0]!.groups, (await desk.view()).candidates]).toEqual([undefined, []])
  // But "Look again" asks about all: one can join a group later.
  await desk.lookAgain()
  expect((await desk.view()).candidates).toHaveLength(2)
})

it('a link to a message has its thread read by the next check, once, and a message that the app has is asked about at once', async () => {
  const { desk, work } = await setUp()
  while ((await desk.view()).isDue) await desk.heard(await work(), finds())
  const link = `https://example.slack.com/archives/C0EXAMPLE1/p${REPLY.replace('.', '')}?thread_ts=${ROOT}&cid=C0EXAMPLE1`
  for (const bad of ['deploys', 'https://example.com/archives/C0EXAMPLE1/p1798545600000100', link.replace('/C0', '/D0')]) expect(await desk.addLink(bad)).toMatchObject({ refused: expect.any(String) })
  expect(await desk.addLink(link)).toEqual({ ok: true, isThere: false })
  const its = await work()
  expect([its, (await desk.view()).toRead]).toEqual([{ find: { begins: [], threads: [{ channelId: 'C0EXAMPLE1', threadTs: ROOT }] } }, 1])
  await desk.heard(its, finds({ found: [tag(DEVS, { ts: REPLY })] }))
  expect([await work(), await desk.view()]).toMatchObject([{}, { toRead: 0, candidates: [{ id: DEVS, isNear: true }] }])
  await desk.answer({ mine: [], not: [DEVS] })
  expect(await desk.addLink(link)).toEqual({ ok: true, isThere: true })
  expect((await desk.view()).candidates).toHaveLength(1)
  await desk.answer({ mine: [{ id: DEVS }], not: [] })
  expect(await desk.addLink(link)).toMatchObject({ refused: expect.stringContaining('already') })
})

it('a start of the app changes no ticket, also when the settings have lost the groups', async () => {
  tickets = [ticket([{ ts: ROOT, author: 'Ravi Oduya', text: `<!subteam^${DEVS}> can somebody look?`, groups: [DEVS] }])]
  const before = tickets[0]
  await setUp()
  expect(tickets[0]).toBe(before)
})

it('a link whose thread is not given is asked for three times, and never where only public channels may be read', async () => {
  const { desk, work } = await setUp()
  while ((await desk.view()).isDue) await desk.heard(await work(), finds())
  const link = `https://example.slack.com/archives/C0EXAMPLE1/p${ROOT.replace('.', '')}`
  await desk.addLink(link)
  expect(await desk.forCheck({ ...settings, scope: 'public', hasReads: false })).toEqual({})
  for (let i = 0; i < 3; i++) {
    expect((await work()).find?.threads).toHaveLength(1)
    await desk.heard(await work(), finds({ isWhole: false }))
  }
  expect([await work(), await desk.view()]).toMatchObject([{}, { toRead: 0, isLinkForNothing: true }])
  settings = { ...settings, slackScope: 'public' }
  expect(await desk.addLink(link)).toEqual({ refused: expect.stringContaining('by its id') })
})

it('a file that cannot be read stays as it is, and Slack is not looked through at every start', async () => {
  await writeFile(join(folder, 'slack-groups.json'), '{ half')
  const { desk, work, onError } = await setUp()
  expect([await work(), (await desk.view()).problem]).toEqual([{}, expect.any(String)])
  await desk.answer({ mine: [], not: [DEVS] })
  expect([onError.mock.calls.length, await readFile(join(folder, 'slack-groups.json'), 'utf8')]).toEqual([1, '{ half'])
})

it('what a newer version has written beside it stays', async () => {
  await writeFile(join(folder, 'slack-groups.json'), JSON.stringify({ later: 1, no: [DEVS] }))
  const { desk } = await setUp()
  await desk.answer({ mine: [], not: [SUPPORT] })
  expect(JSON.parse(await readFile(join(folder, 'slack-groups.json'), 'utf8'))).toMatchObject({ later: 1, no: [DEVS, SUPPORT] })
})

it('whether somebody has answered is looked for in two threads a day at most, the oldest look first, and in each once in six hours', async () => {
  const HOUR = 3_600_000
  settings = { ...settings, teamHandles: [DEVS] }
  const at = (hours: number): string => `${Math.floor(NOW / 1000) - hours * 3600}.000100`
  tickets = [0.5, 2, 5, 9, 20, 30].map((h, i): Ticket => ({ ...ticket([{ ts: at(h), author: 'Ravi Oduya', text: `<!subteam^${DEVS}> x`, groups: [DEVS] }]), id: `t${i}`, slack: { channel: 'deploys', author: 'Ravi Oduya', permalink: `https://example.slack.com/archives/C0EXAMPLE1/p${at(h).replace('.', '')}`, threadTs: '', messages: [{ ts: at(h), author: 'Ravi Oduya', text: `<!subteam^${DEVS}> x`, groups: [DEVS] }] } }))
  const { desk, work } = await setUp()
  const spare = async (): Promise<string[] | undefined> => (await work()).spare?.map((t) => t.threadTs)
  const spared = (hours: number[]): GroupNews => ({ isRead: true, spared: hours.map((h) => `C0EXAMPLE1/${at(h)}`) })
  // The look through Slack comes first.
  expect(await spare()).toBeUndefined()
  while ((await desk.view()).isDue) await desk.heard(await work(), finds())
  expect(await spare()).toEqual([at(30), at(20)])
  expect(await desk.forCheck({ ...settings, scope: 'all', hasReads: true })).toEqual({})
  expect(await desk.forCheck({ ...settings, scope: 'public', hasReads: false })).toEqual({})
  // One that had something else to read has looked at none.
  await desk.heard(await work(), { isRead: true, spared: [] })
  await desk.heard(await work(), spared([30]))
  time = NOW + HOUR
  expect(await spare()).toEqual([at(20)])
  await desk.heard(await work(), spared([20]))
  time = NOW + 23 * HOUR
  expect(await spare()).toBeUndefined()
  // A day later: those never looked at come first, of an hour ago at least.
  time = NOW + 24 * HOUR
  expect(await spare()).toEqual([at(9)])
  expect(LOOKS_AGAIN_MS).toBe(6 * HOUR)
})
