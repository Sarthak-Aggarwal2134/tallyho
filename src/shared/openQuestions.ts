import { pushTo } from './maps'

/** Asks for a question whose event does not say who asks. */
export const SOMEONE = ''
/** A reminder of a question can be on its way while it is answered. */
const REMINDER_MS = 2000

type Input = Record<string, unknown>

/** What somebody has to answer, as far as the log tells. */
export interface OpenQuestion {
  /** Its call, or its asker where the log never saw the call, and when it was asked: the same for everybody who follows the same log. Asked again it has a new one. */
  id: string
  /** `MAIN`, a helper's id, or `SOMEONE`. */
  asker: string
  /** The helper's kind. */
  agentType?: string
  /** Without it only a notification or an MCP server told of it: what is asked stands in the terminal alone. */
  tool?: string
  input?: Input
  /** When it was asked first. */
  since: number
  /** The user has answered it in the app. It is over only once its asker goes on, as with any other. */
  answered?: { said: 'yes' | 'no'; at: number }
}
/** An id begins with the call, or with this where the log never saw one. */
const NO_CALL = '?'
/** The call that a question with this id is about; undefined when the log never saw it. */
export const callOfQuestion = (id: string): string | undefined => (id === '' || id.startsWith(NO_CALL) ? undefined : id.slice(0, id.lastIndexOf('@')))

/** The questions of one asker. */
interface Asked {
  /** By the call that each is about. */
  ofCall: Map<string, OpenQuestion>
  /** Those about no call known to be open, by what they ask. */
  others: Map<string, OpenQuestion>
  /** When the last of these came, and how many came in that millisecond. */
  last: { at: number; count: number }
}

interface Call {
  id: string
  input: Input
  open: boolean
  asked: boolean
}

/** One asker's calls of one tool, latest last. Those that have ended or were asked about are dropped when a question comes. */
interface ToolCalls {
  all: Call[]
  /** By the JSON text of their input, worked out when a question with an input comes; until then in `unread`. */
  byInput: Map<string, Call[]>
  unread: Call[]
  /** By the same text, those that were asked about by their input. */
  askedByInput: Map<string, Call[]>
}

interface Calls {
  open: Map<string, Call> // by id
  byTool: Map<string, ToolCalls>
}

/** The latest call that is open and has no question yet. */
function takeLatest(calls: Call[] | undefined): Call | undefined {
  let call = calls?.pop()
  while (call && (!call.open || call.asked)) call = calls?.pop()
  return call
}

/**
 * The questions still on screen, followed event by event. No event says that a question is answered, so its asker has to go
 * on: a question is open until the call it is about ends, or its asker starts another call. The end of a call that ran beside
 * it says nothing. The question names no call, but it has the input of the call it is about. Without a known call, any tool
 * event of the asker clears the question; without a known asker, any at all. A prompt is no such sign, whoever wrote it: a
 * message can be sent while a question is on screen, and does not answer it. Main's questions end with its turn at the latest.
 *
 * A helper's question ends only on a fact, as a lost question does not come back: the asker is blocked and sends nothing.
 * Facts are the end of its call and its own next event, as above, and that the helper is gone for certain (createGoneHelpers).
 * Esc is none: it ends Main's turn, and only what ends with that. Which `Agent` call a helper runs for, and so who its caller
 * is, is a guess until the call's end names the helper. That guess ends a question only when it cannot be another call: when
 * none for its type is open any more, Main's included.
 */
export function createOpenQuestions() {
  const questions = new Map<string, Asked>() // by asker; never without a question
  const callsOf = new Map<string, Calls>() // asker -> its calls

  /**
   * The asker's open call of this tool with this input: the latest of equal ones that has no question yet, else the one asked
   * about last, which is asked about again. Without one, its latest open call of the tool that has no question yet.
   */
  const callAskedAbout = (asker: string, tool: string, input: Input | undefined): Call | undefined => {
    const calls = callsOf.get(asker)?.byTool.get(tool)
    if (!calls) return undefined
    if (input === undefined) return takeLatest(calls.all)
    for (const call of calls.unread) if (call.open && !call.asked) pushTo(calls.byInput, JSON.stringify(call.input), call)
    calls.unread = []
    const text = JSON.stringify(input)
    const asked = calls.askedByInput.get(text) ?? []
    const fresh = takeLatest(calls.byInput.get(text))
    if (fresh) pushTo(calls.askedByInput, text, fresh)
    else while (asked.length > 0 && !asked[asked.length - 1]?.open) asked.pop()
    return fresh ?? asked[asked.length - 1] ?? takeLatest(calls.all)
  }

  const mapsOf = (a: Asked): Array<Map<string, OpenQuestion>> => [a.ofCall, a.others]
  function some(is: (q: OpenQuestion) => boolean): boolean {
    for (const asked of questions.values()) for (const map of mapsOf(asked)) for (const q of map.values()) if (is(q)) return true
    return false
  }

  return {
    /** Somebody waits for the user. Not with a question that they have answered here. */
    any: (): boolean => some((q) => !q.answered),
    /** One was answered here only a moment ago. */
    justAnswered: (at: number): boolean => some((q) => q.answered !== undefined && at - q.answered.at < REMINDER_MS),
    /** All that are not over, those that were answered here too. */
    all: (): OpenQuestion[] => [...questions.values()].flatMap((a) => mapsOf(a).flatMap((map) => [...map.values()])),

    ask(asker: string, at: number, tool?: string, input?: Input): void {
      const call = tool === undefined ? undefined : callAskedAbout(asker, tool, input)
      if (call) call.asked = true
      const asked = questions.get(asker) ?? { ofCall: new Map<string, OpenQuestion>(), others: new Map<string, OpenQuestion>(), last: { at: -1, count: 0 } }
      questions.set(asker, asked)
      const [map, key] = call ? [asked.ofCall, call.id] : [asked.others, `${tool ?? ''} ${JSON.stringify(input)}`]
      if (!call) asked.last = { at, count: asked.last.at === at ? asked.last.count + 1 : 1 }
      const before = map.get(key)
      map.set(key, {
        id: call ? `${call.id}@${at}` : `${NO_CALL}${asker}@${at}${asked.last.count === 1 ? '' : `.${asked.last.count}`}`,
        asker,
        ...(tool !== undefined && { tool }),
        ...(input && { input }),
        since: before && !before.answered ? before.since : at
      })
    },
    /** The user has answered this very one in the app. */
    answer(id: string, said: 'yes' | 'no', at: number): void {
      for (const asked of questions.values()) for (const map of mapsOf(asked)) for (const [key, q] of map) if (q.id === id) map.set(key, { ...q, answered: { said, at } })
    },
    callStarts(asker: string, id: string, tool: string, input: Input): void {
      questions.delete(asker)
      questions.delete(SOMEONE)
      const calls: Calls = callsOf.get(asker) ?? { open: new Map(), byTool: new Map() }
      callsOf.set(asker, calls)
      const call: Call = { id, input, open: true, asked: false }
      calls.open.set(id, call)
      const ofTool: ToolCalls = calls.byTool.get(tool) ?? { all: [], byInput: new Map(), unread: [], askedByInput: new Map() }
      calls.byTool.set(tool, ofTool)
      ofTool.all.push(call)
      ofTool.unread.push(call)
    },
    callEnds(asker: string, id: string): void {
      questions.delete(SOMEONE)
      const asked = questions.get(asker)
      asked?.ofCall.delete(id)
      if (asked?.ofCall.size === 0) questions.delete(asker)
      else if (asked) asked.others = new Map()
      const calls = callsOf.get(asker)
      const call = calls?.open.get(id)
      if (call) call.open = false
      calls?.open.delete(id)
    },
    /** The asker's questions are gone; its calls may go on. */
    drop: (asker: string): void => void questions.delete(asker),
    /** The asker has stopped, or its turn is over: its questions and its calls are gone. */
    over(asker: string): void {
      questions.delete(asker)
      callsOf.delete(asker)
    }
  }
}
