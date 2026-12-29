// Which messages an app wrote is read from the head that Slack writes above each hit of a search, and from nothing else. A message of a
// person must never be taken for one of an app: that person would wait, and nobody would know.
import { describe, expect, it } from 'vitest'
import type { SlackMessage } from '@shared/ticket'
import type { InboxItemInput } from '../../src/main/server/mcpTools'
import { createSlackApps, withApps, type SlackApps } from '../../src/main/watcher/slackApps'

const DM = 'D0EXAMPLE1'
const ME = 'U0EXAMPLE1'
const CAL = 'U0EXAMPLE7'
const JANE = 'U0EXAMPLE2'
const ts = (n: number): string => `17000000${String(n).padStart(2, '0')}.000100`
const linkOf = (channel: string, at: string): string => `https://example.slack.com/archives/${channel}/p${at.replace('.', '')}`

interface Hit { channel?: string; from?: string; at?: string; link?: string; text?: string[]; textLine?: string }
const hit = ({ channel = DM, from = `Calendar App (ID: ${CAL})  [BOT]`, at = ts(1), link = linkOf(channel, at), text = ['PRD review at 12:00'], textLine = 'Text: ' }: Hit = {}): string =>
  ['### Result 1 of 9', `Channel: ${channel.startsWith('D') ? 'DM' : '#web-shop'} (ID: ${channel})`, `From: ${from}`, 'Time: 2026-12-28 09:00:00 IST', `Message_ts: ${at}`, `Permalink: [link](${link})`, textLine, ...text.map((l) => `> ${l}`), '', '---', ''].join('\n')
const answer = (...hits: string[]): string[] => [JSON.stringify({ results: hits.join('\n') })]
const heard = (texts: string[], known: Partial<Parameters<typeof createSlackApps>[0]> = {}): SlackApps => {
  const apps = createSlackApps({ user: () => ME, people: [], marked: [], ...known })
  apps.heard(texts)
  return apps
}

describe('what the head of a hit says', () => {
  it('an app wrote it, by channel and time', () => {
    const apps = heard(answer(hit()))
    expect(apps.appOf(DM, ts(1))).toBe(CAL)
    expect([!!apps.appOf('D0EXAMPLE2', ts(1)), !!apps.appOf(DM, ts(2))]).toEqual([false, false])
    expect(apps.found()).toEqual([{ channelId: DM, ts: ts(1), name: 'Calendar App', id: CAL, isMarked: true, isApp: true, text: 'PRD review at 12:00', where: 'DM', url: linkOf(DM, ts(1)) }])
  })

  it.each<[string, Hit]>([
    ['a person', { from: `Jane Doe <jane@example.com> (ID: ${JANE})` }],
    ['a person whose name says it', { from: `Jane [BOT] (ID: ${JANE})` }],
    ['a person whose name is written like a whole head', { from: `Jane (ID: ${CAL})  [BOT] (ID: ${JANE})` }],
    ['nobody with an id', { from: 'Calendar App  [BOT]' }],
    ['the user himself, who sent it through an app', { from: `Sam Roe (ID: ${ME})  [BOT]` }],
    ['a link that names another message', { link: linkOf(DM, ts(9)) }],
    ['a head that does not end where the text begins', { textLine: 'Words: ' }]
  ])('%s is no app', (_n, over) => {
    expect(heard(answer(hit(over))).appOf(DM, ts(1))).toBeUndefined()
  })

  it('what somebody writes in a message cannot say it of another one, nor of itself', () => {
    const inside = hit({ at: ts(2) }).split('\n')
    const apps = heard(answer(hit({ from: `Jane Doe (ID: ${JANE})`, text: ['look:', ...inside] })))
    expect([!!apps.appOf(DM, ts(1)), !!apps.appOf(DM, ts(2))]).toEqual([false, false])
  })

  it('somebody who also writes without the mark is a person who used an app, and never left out', () => {
    const plain = hit({ from: `Jane Doe (ID: ${JANE})`, at: ts(3) })
    const viaApp = hit({ from: `Jane Doe (ID: ${JANE})  [BOT]`, at: ts(1) })
    const apps = heard(answer(viaApp))
    expect(!!apps.appOf(DM, ts(1))).toBe(true)
    apps.heard(answer(plain))
    expect(!!apps.appOf(DM, ts(1))).toBe(false)
    expect(apps.toKeep()).toEqual({ people: [JANE], marked: [`${DM}/${ts(1)}/${JANE}`] })
    // An earlier check saw that.
    expect(heard(answer(viaApp), { people: [JANE] }).appOf(DM, ts(1))).toBeUndefined()
  })

  it('what an earlier check has found holds on: a thread that is read whole later says nothing of apps', () => {
    const { marked } = heard(answer(hit())).toKeep()
    expect(marked).toEqual([`${DM}/${ts(1)}/${CAL}`])
    const later = createSlackApps({ user: () => ME, people: [], marked })
    expect([later.appOf(DM, ts(1)), later.appOf(DM, ts(2)), later.found()]).toEqual([CAL, undefined, []])
    // But for somebody who turned out to be a person since.
    expect(createSlackApps({ user: () => ME, people: [CAL], marked }).appOf(DM, ts(1))).toBeUndefined()
  })

  it('while nobody knows who the user is, only what is not said to be his own', () => {
    const apps = heard(answer(hit()), { user: () => undefined })
    expect([!!apps.appOf(DM, ts(1)), !!apps.appOf(DM, ts(1), true)]).toEqual([true, false])
    expect(heard(answer(hit())).appOf(DM, ts(1), true)).toBe(CAL)
  })

  it.each([['words', ['It was saved to a file.']], ['nothing', []], ['no results', ['{"results":"No results found."}']]])('%s: no app, and no error', (_n, texts) => {
    expect(heard(texts).found()).toEqual([])
  })
})

describe('a report with what the app itself knows', () => {
  const said = (over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(1), author: 'Calendar App', text: 'PRD review at 12:00', ...over })
  const item = (over: Partial<InboxItemInput> = {}): InboxItemInput => ({ channel: 'Calendar App', author: 'Calendar App', permalink: linkOf(DM, ts(1)), threadTs: '', text: 'PRD review at 12:00', ...over })
  const apps = heard(answer(hit()))

  it('marks the message of the app, and the one that the link names', () => {
    const jane = said({ ts: ts(2), author: 'Jane Doe', text: 'are you coming?' })
    expect(withApps(item({ messages: [said(), jane] }), apps)).toEqual(item({ messages: [said({ byApp: CAL }), jane], byApp: CAL }))
    expect(withApps(item(), apps)).toEqual(item({ byApp: CAL }))
  })

  it('an app answers for nobody, whatever the report says', () => {
    expect(withApps(item({ messages: [said({ mine: true })] }), apps).messages).toEqual([said({ byApp: CAL })])
  })

  it('nothing is changed in a report without one, nor in one whose place is not known', () => {
    const other = item({ permalink: linkOf('D0EXAMPLE2', ts(1)), messages: [said()] })
    expect(withApps(other, apps)).toBe(other)
    const nowhere = item({ permalink: '', messages: [said()] })
    expect(withApps(nowhere, apps)).toBe(nowhere)
  })
})
