// Which of Slack's tools a click calls, and with what. The run itself is a stand-in here; tests/main/slackReply.test.ts has a process.
import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_WATCHER_TOOLS } from '@shared/settings'
import { OneCallError, type OneCallEnd, type OneCallRequest } from '../../src/main/claude/oneCall'
import { createReplyCalls, replyTools, type KnownSelf, type NoteCalls, type ReplyCalls, type SeenReplyTools } from '../../src/main/slack/replyCall'

const SERVER = 'mcp__claude_ai_Slack__'
const T = replyTools(SERVER)
const place = { channelId: 'D0EXAMPLE1' }
const click = { place, text: 'On it', after: '1766700000.000100' }
const DRAFTED = { isError: false, content: [{ type: 'text', text: JSON.stringify({ draft_id: 'Dr1', channel_info: { channel_id: 'D0EXAMPLE1' } }) }] }

let asked: OneCallRequest[]
let end: Partial<OneCallEnd> | Error
let known: string[]
let seen: SeenReplyTools | undefined
let problem: string | undefined
let watcherTools: string[]
let watcherModel: string | undefined
let self: KnownSelf | undefined
let calls: ReplyCalls & NoteCalls
const make = (): ReplyCalls & NoteCalls =>
  createReplyCalls({
    runner: {
      problem: async () => problem,
      makeCall: async (r) => {
        asked.push(r)
        if (end instanceof Error) throw end
        return { isSent: true, isModelRefused: false, hasCalled: true, isDenied: false, isOther: false, isPastGuard: false, refused: [], why: 'why', shown: [T.draft], ...end }
      },
      stop: () => undefined
    },
    settings: async () => ({ watcherTools, ...(watcherModel !== undefined && { watcherModel }) }),
    knownTools: async () => known,
    seen: async () => seen,
    saw: async (s) => void (seen = s),
    self: async () => self,
    keepSelf: async (s) => void (self = s),
    now: () => 1766700100_000
  })
beforeEach(() => {
  asked = []
  end = { answer: DRAFTED }
  known = []
  seen = undefined
  self = undefined
  problem = undefined
  watcherTools = DEFAULT_WATCHER_TOOLS
  watcherModel = 'opus'
  calls = make()
})

describe('what the button says', () => {
  it('a draft as long as no run has shown the tool that sends: no check ever is shown it', async () => {
    expect(await calls.way()).toEqual({ ok: true, how: 'draft' })
    known = [T.draft]
    expect(await calls.way()).toEqual({ ok: true, how: 'draft' })
  })

  it('that it sends once Claude Code named that tool, and the last word is that of the last run', async () => {
    known = [T.send]
    expect(await calls.way()).toEqual({ ok: true, how: 'send' })
    seen = { server: SERVER, has: ['draft'] }
    expect(await calls.way()).toEqual({ ok: true, how: 'draft' })
    seen = { server: SERVER, has: ['send'] }
    expect(await calls.way()).toEqual({ ok: true, how: 'send' })
    // Of another connector it says nothing.
    seen = { server: 'mcp__other_slack__', has: ['send'] }
    known = []
    expect(await calls.way()).toEqual({ ok: true, how: 'draft' })
  })

  it('why there is no way', async () => {
    watcherTools = []
    expect(await calls.way()).toEqual({ ok: false, reason: 'The app finds no Slack connector in your Claude Code.' })
    problem = 'Claude Code is not installed.'
    expect(await calls.way()).toEqual({ ok: false, reason: problem })
    expect(asked).toEqual([])
  })
})

describe('the one call', () => {
  it('is that of the button, with these fields and no others, and the other tool is only looked for', async () => {
    expect(await calls.call({ how: 'draft', ...click })).toEqual({ is: 'drafted' })
    expect(asked[0]!.call).toEqual({ tool: T.draft, input: { channel_id: 'D0EXAMPLE1', message: 'On it' } })
    expect(asked[0]).toMatchObject({ shown: [T.send], name: 'Slack', model: 'haiku' })
    seen = { server: SERVER, has: ['send', 'draft'] }
    await calls.call({ how: 'send', ...click, place: { channelId: 'C0EXAMPLE1', threadTs: '1766700000.000100' } })
    expect(asked[1]!.call).toEqual({ tool: T.send, input: { channel_id: 'C0EXAMPLE1', message: 'On it', thread_ts: '1766700000.000100' } })
    expect(asked[1]!.shown).toEqual([T.draft])
  })

  it('never one that sends later, which would get round that sending is turned off', async () => {
    known = [T.send, T.draft, `${SERVER}slack_schedule_message`]
    for (const how of ['send', 'draft'] as const) {
      seen = { server: SERVER, has: [how] }
      await calls.call({ how, ...click })
    }
    expect(asked).toHaveLength(2)
    for (const r of asked) expect([r.call.tool, ...(r.shown ?? [])].filter((t) => t.includes('schedule'))).toEqual([])
  })

  it('a draft was promised only where nothing can send, and sending where it can', async () => {
    await calls.call({ how: 'draft', ...click })
    const [draft] = asked
    expect([[T.draft], [T.draft, T.send], [T.send], []].map((tools) => draft!.isAsPromised(tools))).toEqual([true, false, false, false])
    seen = { server: SERVER, has: ['send'] }
    await calls.call({ how: 'send', ...click })
    expect([[T.draft], [T.draft, T.send], [T.send], []].map((tools) => asked[1]!.isAsPromised(tools))).toEqual([false, true, true, false])
  })

  it('what the button did not say makes no call, and neither does a place that is none', async () => {
    expect(await calls.call({ how: 'send', ...click })).toMatchObject({ is: 'not-sent', how: 'draft' })
    for (const bad of [{ channelId: 'C0EXAMPLE1' }, { channelId: 'U0EXAMPLE1' }, { channelId: '#support', threadTs: '1766700000.000100' }, { channelId: 'C0EXAMPLE1', threadTs: '1766700000' }]) {
      expect(await calls.call({ how: 'draft', ...click, place: bad })).toMatchObject({ is: 'not-sent' })
    }
    expect(asked).toEqual([])
  })
})

describe('what came of it', () => {
  it('other tools than the button said: nothing was done, and it says the other from then on', async () => {
    end = { isSent: false, isOther: true, shown: [T.send, T.draft] }
    expect(await calls.call({ how: 'draft', ...click })).toMatchObject({ is: 'not-sent', how: 'send', reason: expect.stringContaining('nothing was done yet') as string })
    expect(await calls.way()).toEqual({ ok: true, how: 'send' })
    end = { isSent: false, isOther: true, shown: [T.draft] }
    expect(await calls.call({ how: 'send', ...click })).toMatchObject({ is: 'not-sent', how: 'draft' })
    expect(await calls.way()).toEqual({ ok: true, how: 'draft' })
  })

  it('a connector that has neither only reads, until the next start of the app', async () => {
    end = { isSent: false, isOther: true, shown: ['x'] }
    expect(await calls.call({ how: 'draft', ...click })).toEqual({ is: 'not-sent', reason: 'Your Slack connector only reads: it neither sends nor makes a draft.' })
    expect(await calls.way()).toMatchObject({ ok: false })
    calls = make()
    expect(await calls.way()).toEqual({ ok: true, how: 'draft' })
  })

  it.each([['opus'], [undefined]])('a model that Claude Code refuses: nothing was sent, no second run is made for the click, and the next click has that of the checks (%s)', async (model) => {
    watcherModel = model
    end = { isSent: false, isModelRefused: true, why: "There's an issue with the selected model (haiku)." }
    expect(await calls.call({ how: 'draft', ...click })).toEqual({ is: 'not-sent', reason: 'Claude Code did not take the model "haiku", so nothing went to Slack. Press it again: it then uses the model of your checks.' })
    expect(asked).toHaveLength(1)
    end = { answer: DRAFTED }
    expect(await calls.call({ how: 'draft', ...click })).toEqual({ is: 'drafted' })
    expect(asked.map((r) => r.model)).toEqual(['haiku', model])
  })

  it('when the checks have the same model, the next click has Sonnet', async () => {
    watcherModel = 'haiku'
    end = { isSent: false, isModelRefused: true, why: 'No such model.' }
    expect(await calls.call({ how: 'draft', ...click })).toEqual({ is: 'not-sent', reason: 'Claude Code did not take the model "haiku", so nothing went to Slack. Press it again: it then uses sonnet.' })
    end = { answer: DRAFTED }
    expect(await calls.call({ how: 'draft', ...click })).toEqual({ is: 'drafted' })
    expect(asked.map((r) => r.model)).toEqual(['haiku', 'sonnet'])
  })

  it('a run that went past the guard may have done anything, and there is no other one after it', async () => {
    end = { isSent: false, isPastGuard: true, unguarded: 'not-asked', why: 'Claude Code did not ask' }
    expect(await calls.call({ how: 'draft', ...click })).toEqual({ is: 'unsure', reason: 'Claude Code did not ask' })
    expect(await calls.call({ how: 'draft', ...click })).toEqual({ is: 'not-sent', reason: 'Claude Code did not ask' })
    expect(asked).toHaveLength(1)
  })

  it('an error of the app itself after the call is no "not sent"', async () => {
    calls = createReplyCalls({
      runner: { problem: async () => undefined, makeCall: async () => ({ isSent: true, isModelRefused: false, hasCalled: true, isDenied: false, isOther: false, isPastGuard: false, refused: [], why: 'why', answer: { isError: false, content: 'ok' } }), stop: () => undefined },
      settings: async () => ({ watcherTools }),
      knownTools: async () => known,
      seen: async () => seen,
      saw: async () => undefined,
      self: async () => undefined,
      keepSelf: async () => undefined,
      now: () => {
        throw new Error('no clock')
      }
    })
    expect(await calls.call({ how: 'draft', ...click })).toMatchObject({ is: 'unsure' })
  })

  it.each<[string, Partial<OneCallEnd> | Error, object]>([
    ['the guard let nothing through', { isSent: false, why: 'Claude Code made no call.' }, { is: 'not-sent', reason: 'Claude Code made no call.' }],
    ['Claude Code itself did not make the call', { isDenied: true, answer: { isError: true, content: 'denied' }, why: 'not allowed' }, { is: 'not-sent', reason: 'not allowed' }],
    ['no answer came', { why: 'Claude Code did not answer in time.' }, { is: 'unsure', reason: 'Claude Code did not answer in time.' }],
    ['the answer says nothing', { answer: { isError: false, content: 'ok' } }, { is: 'unsure', reason: 'What Slack answered does not say that it is there.' }],
    ['a draft waits already', { answer: { isError: true, content: 'attached_draft_exists' } }, { is: 'not-sent', reason: 'A draft already waits in this conversation. Send or delete it in Slack first.', isRefused: true }],
    ['nothing was started', new OneCallError('Claude Code could not be started. Try again.'), { is: 'not-sent', reason: 'Claude Code could not be started. Try again.' }]
  ])('%s', async (_name, how, said) => {
    end = how
    expect(await calls.call({ how: 'draft', ...click })).toEqual(said)
  })
})
