// The sub-session of the preview: nothing runs there, so its answers are written down here and come word by word, as real ones do.
// `?side=` on the preview page gives other cases: the reasons why nothing can be asked ("no-folder", "no-claude", "old-claude", "unreadable"; a ticket
// that never started has "no-conversation" by itself), "dear" (a first question that has much to read), "fails" (the answer breaks off),
// "waits" (it stops in the middle and goes on only with Stop), "behind" (some talk, and the main session went on), "long" (a long answer),
// "refuses" (each question and each hand-over is refused).
import type { TdApi } from '@shared/ipc'
import type { NoSide, SideChat, SideResult, SideTurn, SideWords } from '@shared/sideChat'

const CANNOT: readonly NoSide[] = ['no-conversation', 'no-folder', 'no-claude', 'old-claude', 'unreadable']
export const DEMO_SIDES = [...CANNOT, 'dear', 'fails', 'waits', 'behind', 'long', 'refuses']

interface Answer extends Pick<SideTurn, 'choices' | 'next' | 'forMain'> {
  /** The first that fits the question gives the answer. */
  fits: RegExp
  doing: string
  text: string
}
const WRONG = 'What could go wrong?'
const CHECK = 'Check whether I understood it'
const ANSWERS: Answer[] = [
  { fits: /^yes, it does arrive/i, doing: 'Checking your answer', text: 'Right. The waits add up: after 1, 3, 7, 15 and 31 seconds there is another try. By the last one the storage is back.', next: [WRONG, 'Walk me through it'] },
  { fits: /^no, it is lost/i, doing: 'Checking your answer', text: 'It does arrive. The waits add up: after 1, 3, 7, 15 and 31 seconds there is another try. The storage is back after 20, so the last one works.', next: ['Walk me through it', WRONG] },
  { fits: /understood|quiz|check/i, doing: 'Thinking of a question', text: 'One question.\n\nThe storage is down for **20 seconds**. Does the data of that night still arrive?', choices: ['Yes, it does arrive', 'No, it is lost'] },
  {
    fits: /longer|how would i know/i,
    doing: 'Searching export.ts for what it logs',
    text: 'Today you would not see it well. The export says that it gave up, but not how often it had to wait before.\n\nOne line in the log for each wait would show it. That is a small change, if you want it.',
    next: [WRONG],
    forMain: 'Log one line for each wait in src/lib/retry.ts, with the number of the try and how long it waits.'
  },
  {
    fits: /wrong|risk/i,
    doing: 'Reading schedule.ts',
    text: 'The time limit. The job is cut off after 60 seconds. Two parts that both need all their tries wait 62 seconds together, so the job would be cut off in the middle.\n\nNo test covers this. Raising the limit to three minutes would be the smallest fix.',
    next: ['How would I know that it is down for longer?', CHECK],
    forMain: 'Raise the time limit of the night job in src/jobs/schedule.ts from 60 s to 180 s, and add a test with two slow parts.'
  },
  { fits: /example/i, doing: 'Reading retry.ts', text: 'Think of a phone call to somebody who is busy. You do not dial again every second. You wait a minute, then five, then half an hour.\n\n`backoffDelay()` does the same with seconds: 1, 2, 4, 8 and 16.', next: [CHECK, WRONG] },
  {
    fits: /why (not )?this way|other|queue/i,
    doing: 'Looking up what the main session weighed',
    text: 'I weighed a queue too. It survives an outage of hours, which waiting does not.\n\nWhat decided it: there is one export a night. A queue would mean a service to run, to watch and to empty, for a failure that lasts seconds.\n\nI would choose it if the storage were often down for longer than half a minute.',
    next: ['How would I know that it is down for longer?', WRONG]
  }
]
const WALK: Answer = {
  fits: /./,
  doing: 'Reading retry.ts',
  text: 'Follow one part of the export.\n\n1. It is uploaded. If that works, nothing is different from before.\n2. If the storage is busy, `retry()` waits one second and uploads the same part again.\n3. The wait doubles each time: 1, 2, 4, 8, 16 seconds.\n4. If the last try fails too, the export stops and says why, as it did before.\n\nThe part to look at closely is step 3. Together the waits are 31 seconds, and the job is cut off after 60.',
  next: [WRONG, 'Why this way and not another?']
}
const LONG: Answer = { ...WALK, text: [WALK.text, ...ANSWERS.map((a) => a.text), 'const delay = 2 ** tries * 1000', WALK.text].join('\n\n'), next: [WRONG] }

export interface DemoSideOptions {
  scene: string | undefined
  now(): number
  speed: number
  /** Whether anything was ever said in the ticket's main session. */
  hasTalk(ticketId: string): boolean
  emit(chat: SideChat): void
  emitWords(words: SideWords): void
  /** Types the words into the main session's prompt. */
  type(ticketId: string, text: string): void
}

export function createDemoSide({ scene, now, speed, hasTalk, emit, emitWords, type }: DemoSideOptions): Pick<TdApi['side'], 'read' | 'ask' | 'stop' | 'renew' | 'clear' | 'handOver'> {
  const chats = new Map<string, SideChat>()
  /** Ends the answer that a ticket's chat is writing. */
  const running = new Map<string, () => void>()
  const talk = (): Partial<SideChat> => {
    const at = now() - 40 * 60_000
    const [walk, wrong] = [WALK, ANSWERS.find((a) => a.fits.test(WRONG))!]
    return {
      knowsUntil: at,
      turns: [
        { id: 'demo-1', at, question: 'Walk me through it', answer: walk.text, state: 'done', ...(walk.next && { next: walk.next }) },
        { id: 'demo-2', at: at + 60_000, question: WRONG, about: 'What it means for others', answer: wrong.text, state: 'done', next: wrong.next!, forMain: wrong.forMain! }
      ]
    }
  }
  const without = <K extends keyof SideChat>(chat: SideChat, ...keys: K[]): SideChat => {
    const next = { ...chat }
    for (const k of keys) delete next[k]
    return next
  }
  const chatOf = (ticketId: string): SideChat => {
    const kept = chats.get(ticketId) ?? { ticketId, turns: [], ...(scene === 'behind' && { ...talk(), isBehind: true }), ...(scene === 'dear' && { toRead: { tokens: 355_210, isCold: true } }) }
    const cannot = CANNOT.find((c) => c === scene) ?? (hasTalk(ticketId) ? undefined : 'no-conversation')
    if (cannot) return { ...kept, cannot }
    // Main says what a new branch has to read whenever the next question makes one.
    return without({ ...kept, ...(kept.knowsUntil === undefined && !kept.toRead && !running.has(ticketId) && { toRead: { tokens: 48_000, isCold: false } }) }, 'cannot')
  }
  const save = (chat: SideChat): void => {
    chats.set(chat.ticketId, chat)
    emit(chat)
  }
  const change = (ticketId: string, turnId: string, over: Partial<SideTurn>): void => {
    const chat = chatOf(ticketId)
    save({ ...chat, turns: chat.turns.map((t) => (t.id === turnId ? { ...t, ...over } : t)) })
  }
  const no = (reason: string): SideResult => ({ ok: false, reason })

  /** Word by word, then what stands under it. */
  function write(ticketId: string, turnId: string, a: Answer): void {
    const words = a.text.split(/(?<=\s)/)
    let n = 0
    let timer: ReturnType<typeof setTimeout>
    const text = (): string => words.slice(0, n).join('')
    const end = (over: Partial<SideTurn>): void => {
      clearTimeout(timer)
      running.delete(ticketId)
      const chat = chatOf(ticketId)
      const turns = chat.turns.map((t): SideTurn => {
        if (t.id !== turnId) return t
        const ended = { ...t, answer: text().trimEnd(), ...over }
        delete ended.doing
        return ended
      })
      save({ ...chat, turns })
    }
    running.set(ticketId, () => end({ state: 'stopped' }))
    const next = (): void => {
      if (n === 0) change(ticketId, turnId, { state: 'answering' })
      n++
      emitWords({ ticketId, turnId, answer: text() })
      if (scene === 'waits' && n === Math.min(30, words.length - 1)) return
      if (scene === 'fails' && n === Math.min(24, words.length - 1)) return end({ state: 'failed', why: 'The connection to Claude was lost. What it had written until then stands above.' })
      if (n === words.length) return end({ state: 'done', ...(a.choices && { choices: a.choices }), ...(a.next && { next: a.next }), ...(a.forMain && { forMain: a.forMain }) })
      timer = setTimeout(next, 45 / speed)
    }
    timer = setTimeout(() => {
      change(ticketId, turnId, { doing: a.doing })
      timer = setTimeout(next, 1100 / speed)
    }, 700 / speed)
  }

  return {
    read: async (id) => chatOf(id),
    ask: async (ticketId, q) => {
      const chat = chatOf(ticketId)
      if (chat.cannot) return no('Nothing can be asked here now.')
      if (running.has(ticketId)) return no('One question at a time.')
      if (scene === 'refuses') return no('The answer to the question before is still being saved. Try again.')
      if (chat.turns.some((t) => t.id === q.id)) return { ok: true }
      const turn: SideTurn = { id: q.id, at: now(), question: q.text, answer: '', state: 'waiting', ...(q.about !== undefined && { about: q.about }) }
      save({ ...without(chat, 'toRead'), turns: [...chat.turns, turn], knowsUntil: chat.knowsUntil ?? now() })
      write(ticketId, q.id, scene === 'long' ? LONG : (ANSWERS.find((a) => a.fits.test(q.text)) ?? WALK))
      return { ok: true }
    },
    stop: async (ticketId) => {
      running.get(ticketId)?.()
      return { ok: true }
    },
    renew: async (ticketId) => {
      save(without(chatOf(ticketId), 'knowsUntil', 'isBehind'))
      return { ok: true }
    },
    clear: async (ticketId) => {
      running.get(ticketId)?.()
      save({ ...without(chatOf(ticketId), 'knowsUntil', 'isBehind'), turns: [] })
      return { ok: true }
    },
    handOver: async (ticketId, turnId) => {
      const turn = chatOf(ticketId).turns.find((t) => t.id === turnId)
      if (!turn?.forMain) return no('There is nothing to hand over.')
      if (scene === 'refuses') return no('Claude waits for an answer in the main session. Give it first, then hand this over.')
      type(ticketId, turn.forMain)
      change(ticketId, turnId, { handedAt: now() })
      return { ok: true }
    }
  }
}
