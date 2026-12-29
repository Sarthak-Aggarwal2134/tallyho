// The way of an answer into Slack, and of a note to oneself: one call of the user's own Slack connector, in a run that can do nothing else (oneCall.ts). There
// are two tools for it, one that sends and one that makes a draft, and an organisation can turn the first off. What the button said is
// what is called, and never the other one. The third, which sends later, is never called: it would get round that sending is turned off.
import { besideChecks } from '@shared/checkModel'
import { isPlace, type ReplyHow, type ReplyPlace, type ReplyWay } from '@shared/slackReply'
import type { Settings } from '@shared/settings'
import { pickSlackSearch, serverOf } from '@shared/watcherTools'
import type { OneCall, OneCallEnd, OneCallRequest, OneCallRunner } from '../claude/oneCall'
import { readNoteAnswer, readReplyAnswer, selfIn, type NoteAnswer, type ReplyAnswer } from './replyAnswer'

/** What the last run was shown of a connector. `server`: how its tools begin. */
export interface SeenReplyTools {
  server: string
  has: ReplyHow[]
}

/** Who the user is in Slack, as his connector said, and the conversation that a note of his went to. */
export interface KnownSelf {
  server: string
  user: string
  /** When the connector said so. */
  at: number
  channelId?: string
}

export interface ReplyCallsDeps {
  runner: OneCallRunner
  settings(): Promise<Pick<Settings, 'watcherTools' | 'watcherModel'>>
  /** Every connector tool that a check was ever shown, the latest at the end. */
  knownTools(): Promise<string[]>
  seen(): Promise<SeenReplyTools | undefined>
  saw(tools: SeenReplyTools): Promise<void>
  self(): Promise<KnownSelf | undefined>
  keepSelf(self: KnownSelf): Promise<void>
  now(): number
}

/** `not-sent`: for sure. `how`: what the button is to say from now on, when that is something else. `isRefused`: Slack itself did not take it. */
export type ReplyEnd = Exclude<ReplyAnswer, { is: 'refused' | 'unsure' }> | { is: 'not-sent'; reason: string; how?: ReplyHow; isRefused?: true } | { is: 'unsure'; reason: string }

export type NoteEnd = Exclude<NoteAnswer, { is: 'refused' | 'unsure' }> | Extract<ReplyEnd, { is: 'not-sent' | 'unsure' }>

/** For a note to oneself (notes.ts). */
export interface NoteCalls {
  way(): Promise<ReplyWay>
  /** Asks the connector who the user is, once a day. It sends nothing, and never rejects. Undefined when it is known. */
  learnSelf(): Promise<{ reason: string } | undefined>
  /** Only for the user's click. Asks who he is, then makes one call at most that writes. Never rejects. */
  note(r: { how: ReplyHow; text: string }): Promise<NoteEnd>
}

export interface ReplyCalls {
  /** What a click would do. Starts nothing. */
  way(): Promise<ReplyWay>
  /** Only for the user's click. Makes one call at most, and never rejects. */
  call(r: { how: ReplyHow; place: ReplyPlace; text: string; after: string }): Promise<ReplyEnd>
  stop(): void
}

/** To copy one call is little work, and this one copies as exactly as the larger ones, for a fraction of the cost (docs/architecture/slack-replies.md). */
const COPIES = 'haiku'

const HOWS: readonly ReplyHow[] = ['send', 'draft']
export const replyTools = (server: string): Record<ReplyHow, string> => ({ send: `${server}slack_send_message`, draft: `${server}slack_send_message_draft` })

const NO_CONNECTOR = 'The app finds no Slack connector in your Claude Code.'
const ONLY_READS = 'Your Slack connector only reads: it neither sends nor makes a draft.'
const ERRAND: Record<ReplyHow, string> = {
  send: 'Send one message in Slack for me. I wrote it in the Tallyho app and clicked "Send": I agree that it is sent now.',
  draft: 'Put one draft into Slack for me. I wrote it in the Tallyho app. Nothing is sent: I look at it in Slack and send it there myself.'
}
const NOTE_ERRAND: Record<ReplyHow, string> = {
  send: 'Send one message to myself in Slack for me, in my own direct messages. I wrote it in the Tallyho app and clicked the button that sends it: I agree that it is sent now.',
  draft: 'Put one draft into my own direct messages in Slack for me. I wrote it in the Tallyho app. Nothing is sent: I look at it in Slack and send it there myself.'
}

/** So long picking Slack starts no run. Each note asks again, as he can sign in to the connector as somebody else at any time. */
const SELF_KEEPS_MS = 24 * 60 * 60_000

interface Way {
  server: string
  how: ReplyHow
  known: string[]
  model?: string
  /** The checks have another model, or none and so the user's own. */
  hasOther: boolean
  other?: string
  /** It is the one of the checks, or the default of Claude Code. */
  isOfChecks: boolean
}

export function createReplyCalls(d: ReplyCallsDeps): ReplyCalls & NoteCalls {
  /** Why nothing goes this way until the app is started again: the guard does not hold here, or there is no tool for it. */
  let closed: { server: string; reason: string } | undefined
  /** Claude Code did not take that model: until the app is started again the runs use the one of the checks. */
  let hasNoCopier = false

  async function find(): Promise<Way | { reason: string }> {
    const problem = await d.runner.problem()
    if (problem !== undefined) return { reason: problem }
    const [{ watcherTools, watcherModel }, known, seen] = await Promise.all([d.settings(), d.knownTools(), d.seen()])
    const search = pickSlackSearch(watcherTools, known)
    if (search === undefined) return { reason: NO_CONNECTOR }
    const server = serverOf(search)
    if (closed?.server === server) return { reason: closed.reason }
    const tools = replyTools(server)
    // Each check names both as refused and so is shown neither. What is not known is called a draft: the run then sees whether it may send.
    const canSend = seen?.server === server ? seen.has.includes('send') : known.includes(tools.send)
    const other = besideChecks(watcherModel)
    const model = hasNoCopier ? other : COPIES
    return { server, how: canSend ? 'send' : 'draft', known, ...(model !== undefined && { model }), hasOther: !hasNoCopier, ...(other !== undefined && { other }), isOfChecks: other === watcherModel }
  }

  async function call({ how, place, text, after }: Parameters<ReplyCalls['call']>[0]): Promise<ReplyEnd> {
    const way = await find()
    if ('reason' in way) return { is: 'not-sent', reason: way.reason }
    if (way.how !== how) return { is: 'not-sent', reason: changed(way.how), how: way.how }
    if (!isPlace(place)) return { is: 'not-sent', reason: 'The app does not know for sure where this goes. Answer in Slack.' }
    const input = { channel_id: place.channelId, message: text, ...(place.threadTs !== undefined && { thread_ts: place.threadTs }) }
    return write(way, how, input, ERRAND[how], (answer) => readReplyAnswer(answer, { how, place, text, after, now: d.now() }))
  }

  /** One run with one call. The other of the two tools that write is looked for, and never run. */
  const run = (way: Way, it: OneCall, errand: string, isAsPromised: OneCallRequest['isAsPromised']): Promise<OneCallEnd> => {
    const tools = replyTools(way.server)
    return d.runner.makeCall({
      call: it,
      errand,
      name: 'Slack',
      shown: HOWS.map((h) => tools[h]).filter((t) => t !== it.tool),
      isAsPromised,
      known: way.known,
      ...(way.model !== undefined && { model: way.model })
    })
  }

  /** What a run has taught about the connector, whatever it was for. */
  async function learn(end: OneCallEnd, way: Way): Promise<ReplyHow[] | undefined> {
    const tools = replyTools(way.server)
    const has = end.shown && HOWS.filter((h) => end.shown!.includes(tools[h]))
    if (has) await d.saw({ server: way.server, has }).catch(() => undefined)
    if (end.unguarded !== undefined) closed = { server: way.server, reason: end.why }
    return has
  }

  type Answered = { is: string } & (ReplyAnswer | NoteAnswer)
  type Done<A extends Answered> = Exclude<A, { is: 'refused' | 'unsure' }> | Extract<ReplyEnd, { is: 'not-sent' | 'unsure' }>

  /** The one call that writes, of the tool that the button named. */
  async function write<A extends Answered>(way: Way, how: ReplyHow, input: OneCall['input'], errand: string, readAnswer: (answer: NonNullable<OneCallEnd['answer']>) => A): Promise<Done<A>> {
    const tools = replyTools(way.server)
    // With a tool that sends the user was promised that it sends.
    const end = await run(way, { tool: tools[how], input }, errand, (there) => there.includes(tools[how]) && (how === 'send' || !there.includes(tools.send)))
    // From here on it may be in Slack: an error of the app's own says nothing about that.
    return read(end, way, readAnswer).catch(() => (end.isSent || end.isPastGuard ? { is: 'unsure', reason: 'The app could not read what came of it.' } : { is: 'not-sent', reason: end.why }))
  }

  async function read<A extends Answered>(end: OneCallEnd, way: Way, readAnswer: (answer: NonNullable<OneCallEnd['answer']>) => A): Promise<Done<A>> {
    const has = await learn(end, way)
    if (end.isPastGuard) return { is: 'unsure', reason: end.why }
    if (end.isModelRefused && way.hasOther) {
      hasNoCopier = true
      return { is: 'not-sent', reason: `Claude Code did not take the model "${COPIES}", so nothing went to Slack. Press it again: it then uses ${way.isOfChecks ? 'the model of your checks' : way.other}.` }
    }
    if (!end.isSent || end.isDenied) {
      if (!has || !end.isOther) return { is: 'not-sent', reason: end.why }
      const [next] = has
      if (next === undefined) closed = { server: way.server, reason: ONLY_READS }
      return next === undefined ? { is: 'not-sent', reason: ONLY_READS } : { is: 'not-sent', reason: changed(next), how: next }
    }
    const answer = end.answer ? readAnswer(end.answer) : undefined
    if (answer?.is === 'refused') return { is: 'not-sent', reason: answer.reason, isRefused: true }
    if (answer === undefined || answer.is === 'unsure') return { is: 'unsure', reason: end.answer ? 'What Slack answered does not say that it is there.' : end.why }
    return answer as Done<A>
  }

  /** Who the user is, in a run that can do nothing else than ask for that. */
  async function askSelf(way: Way): Promise<KnownSelf | { reason: string }> {
    const before = await d.self()
    const tool = `${way.server}slack_read_user_profile`
    const end = await run(way, { tool, input: { response_format: 'detailed' } }, 'Read my own profile in Slack for me.', (there) => there.includes(tool))
    await learn(end, way)
    if (end.isModelRefused && way.hasOther) {
      // Nothing was called, and this only reads: the other model is asked at once.
      hasNoCopier = true
      const next: Way = { ...way, hasOther: false }
      delete next.model
      return askSelf({ ...next, ...(way.other !== undefined && { model: way.other }) })
    }
    const user = end.answer?.isError === false ? selfIn(end.answer.content) : undefined
    if (user === undefined) return { reason: end.isOther ? 'Your Slack connector does not say who you are.' : end.answer ? 'The app could not read who you are in Slack.' : end.why }
    const self: KnownSelf = { server: way.server, user, at: d.now(), ...(before?.server === way.server && before.user === user && before.channelId !== undefined && { channelId: before.channelId }) }
    await d.keepSelf(self).catch(() => undefined)
    return self
  }

  let asking: ReturnType<typeof askSelf> | undefined
  /** Asked for when Slack is picked, and by each note. One that is under way serves both. */
  const self = (way: Way): ReturnType<typeof askSelf> => (asking ??= askSelf(way).finally(() => (asking = undefined)))

  async function note({ how, text }: Parameters<NoteCalls['note']>[0]): Promise<NoteEnd> {
    const first = await find()
    if ('reason' in first) return { is: 'not-sent', reason: first.reason }
    const me = await self(first)
    if ('reason' in me) return { is: 'not-sent', reason: me.reason }
    // That run may have found other tools.
    const way = await find()
    if ('reason' in way) return { is: 'not-sent', reason: way.reason }
    if (way.how !== how) return { is: 'not-sent', reason: changed(way.how), how: way.how }
    if (way.server !== me.server) return { is: 'not-sent', reason: 'Your Slack connector is another one now. Try again.' }
    const end = await write(way, how, { channel_id: me.user, message: text }, NOTE_ERRAND[how], (answer) => readNoteAnswer(answer, { how, text, now: d.now(), ...(me.channelId !== undefined && { known: me.channelId }) }))
    if ((end.is === 'drafted' || end.is === 'sent') && me.channelId === undefined) await d.keepSelf({ ...me, channelId: end.channelId }).catch(() => undefined)
    return end
  }

  return {
    way: () =>
      find().then(
        (w) => ('reason' in w ? { ok: false, reason: w.reason } : { ok: true, how: w.how }),
        () => ({ ok: false, reason: 'The app could not look up how to answer. Try again.' })
      ),
    // Before the run nothing can have been sent, and the runner rejects only when it started nothing.
    call: (r) => call(r).catch(notStarted),
    learnSelf: () =>
      find()
        .then(async (way) => {
          if ('reason' in way) return way
          const known = await d.self()
          return known?.server === way.server && Math.abs(d.now() - known.at) < SELF_KEEPS_MS ? known : self(way)
        })
        .then((me) => ('reason' in me ? { reason: me.reason } : undefined))
        .catch((e: unknown) => ({ reason: notStarted(e).reason })),
    note: (r) => note(r).catch(notStarted),
    stop: () => d.runner.stop()
  }
}

const notStarted = (e: unknown): { is: 'not-sent'; reason: string } => ({ is: 'not-sent', reason: e instanceof Error ? e.message : 'Nothing was sent. Try again.' })

const changed = (how: ReplyHow): string =>
  how === 'send' ? 'Your Slack connector can send, so nothing was done yet. The button says it now: press it to send.' : 'Your Slack connector does not send any more, so nothing was sent. The button makes a draft now.'
