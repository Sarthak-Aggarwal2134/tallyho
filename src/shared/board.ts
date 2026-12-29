// The service board of a change: the service that changed, who calls it, what it calls, and what goes in and comes back, before and now
// (docs/specs/2026-12-28-service-board-design.md). Claude draws it in a run of its own (src/main/board/), the app checks and keeps it.
// Beside its parts a service has the story of its change (`BoardStory`): one example that happens, how it ended before and how it ends now.

export const BOARD_KINDS = ['service', 'program', 'store', 'file', 'queue', 'log', 'person', 'outside', 'model', 'clock'] as const
export type BoardKind = (typeof BOARD_KINDS)[number]

/** Entries. What is more is cut, and the board says how many are missing. */
export const BOARD_LIMITS = { services: 3, steps: 6, neighbours: 3, values: 4, facts: 4, cases: 6, wrong: 3 } as const
/** Characters. */
export const BOARD_CHARS = { headline: 90, name: 30, does: 80, situation: 60, text: 110, how: 60, type: 16, value: 60, line: 160 } as const

/**
 * One value that goes in or comes back, by its name in the code, with an example. `before` and `now` are the same when it did not change; one of them
 * is missing when it is new or gone, and both when there is no example: it did not change then either. An empty text is a value.
 */
export interface BoardValue {
  name: string
  type?: string
  before?: string
  now?: string
  /** The old one was the problem. */
  fails?: true
}

export interface BoardPlace {
  /** From the root of the repository. Only a file that is there, and a line that it has: main has looked. */
  file?: string
  line?: number
}

export interface BoardStep extends BoardPlace {
  text: string
  /** `new`: the change made it. `fails`: here it went wrong before. */
  mark?: 'new' | 'fails'
}

/** Who calls the service, or what it calls. */
export interface BoardNeighbour extends BoardPlace {
  name: string
  does?: string
  kind: BoardKind
  /** Of the whole line: nothing went over it before, or nothing does now. Only when Claude has said so: what its values leave out is no sign of it. */
  mark?: 'new' | 'gone'
  /** The call as it stands in the code. */
  how?: string
  /** Only when it was another one. */
  howBefore?: string
  in: BoardValue[]
  out: BoardValue[]
  /** Where the example values are from. `made-up` is said on the board. */
  sample?: 'test' | 'code' | 'made-up'
  wrong: string[]
}

export const hasChanged = (v: BoardValue): boolean => v.before !== v.now

/** Entries of a story. */
export const STORY_LIMITS = { chips: 3, columns: 2, explains: 8, tests: 4, steps: 8 } as const
/** Characters of a story, so that a full one fits at 1,190 x 770. */
export const STORY_CHARS = { start: 90, chip: 28, does: 58, real: 44, note: 110, means: 160, end: 30, who: 20, verb: 10, size: 64, from: 40, risk: 116, example: 36, when: 30, foot: 92, explain: 110, whyHere: 80, know: 130, test: 64, measure: 30, unit: 10, often: 16, subject: 30, stepAs: 30, stepSays: 120, tested: 90 } as const

/** A part of the start that the story is about, by its text. A box that keeps it shows it again, and one that drops it shows it crossed out. */
export interface StoryChip {
  text: string
  /** As it stands in the code. */
  real?: string
}
/** One box: a plain sentence, and below a line the real thing. */
export interface StoryBox extends BoardPlace {
  /** Who does it, by the name that the part has on the whole board. */
  who?: string
  text: string
  /** The words of `text` that matter most: they stand in it, letter for letter. */
  key?: string
  /** A message, a field, a call, as somebody would find it in the code or in a log. */
  real?: string
  /** One or two more sentences. Of the start: why it is so, or how often; of what the part does: how it comes to that; of an end, with more room: what follows for them. */
  note?: string
  /** The chips of the start, by their number, that are still there, and those that are dropped here. */
  keeps?: number[]
  drops?: number[]
}
export interface StoryStart extends StoryBox {
  chips: StoryChip[]
}
/** How it ends for somebody. `is`: absent when it is neither good nor bad, or when nobody has measured it. */
export interface StoryEnd extends StoryBox {
  is?: 'good' | 'bad'
}
/** What one of those gets who are touched: a user, whoever runs it, a database, an attacker. `verb`: the one that fits, "sees" when it is absent. */
export interface StoryColumn {
  who: string
  verb?: string
  before?: StoryEnd
  now?: StoryEnd
}
/** What became faster or smaller, on one scale. `by`: who has measured it. */
export interface StoryMeasure {
  what: string
  unit: string
  before: number
  now: number
  /** With what, and how often. */
  how: string
  by: string
}
/** How far the case came at a step: it ran, it ended there with an error, it never came there though the code is there, or there was no such step. */
export const STEP_MARKS = ['ran', 'stopped', 'skipped', 'absent'] as const
export type StepMark = (typeof STEP_MARKS)[number]
/** One function on the way of the case. That it is there, where, whose it is and whether it changed says main; the order and the marks are Claude's. */
export interface StoryStep {
  /** As in the code: it stands on this line. */
  name: string
  /** Of the user's own from the root of the folder, of a library from the folder of the packages on. */
  file: string
  line: number
  /** The last line of it, as far as main can tell. */
  to?: number
  /** A fingerprint of the line, by which main finds it again when it stands elsewhere. */
  print?: string
  /** A fingerprint of all its lines: with others in it nobody knows where those of `key` are. */
  whole?: string
  /** Not the user's code. `version`: the installed one. */
  library?: { name: string; version?: string }
  /** What it is in plain words, where the name says nothing. */
  as?: string
  /** Git has changed lines in it. */
  isChanged?: true
  /** Nobody can tell whether it has. */
  isUnsure?: true
  before: StepMark
  now: StepMark
  /** What it does in this case, what happened there before, and what happens now. */
  says?: string
  was?: string
  is?: string
  /** The lines in it that matter for the case. */
  key?: { line: number; to: number }
  /** So many steps right before it are only passed through, and stand nowhere. */
  passed?: number
}
/** Where the change sits on the run of the case. Never without a step that changed. `caught`, `from` and `to`: which of the steps. */
export interface StoryPath {
  steps: StoryStep[]
  /** Where the error of the step that stopped was caught. */
  caught?: number
  /** What the tests of this case run: from which step to which, and what is a stand-in. */
  tested?: { from?: number; to?: number; says?: string }
}

/** Whether a test covers it. `none`: Claude has looked and found none. Absent: it did not say. */
export type StoryTest = BoardPlace | 'none'

/**
 * One example that happens: the same start, how it ended before, and how it ends now. All of it is Claude's word, but for the places, which main has
 * looked at. What Claude did not say is not there, and nothing in the app fills it.
 */
export interface BoardStory {
  /** Something that was not there before, or something that is only faster. Absent: it works differently. */
  kind?: 'new' | 'faster'
  start: StoryStart
  /** Of something new it says that it was not there, and it has no ends. */
  before?: StoryBox
  now: StoryBox
  columns: StoryColumn[]
  /** How large the trouble was. Never without where the numbers stand. */
  size?: { text: string; key?: string; more?: string; moreKey?: string; from: string }
  /** Only of something faster. `none`: nobody has measured it. */
  measure?: StoryMeasure | 'none'
  /** `none`: Claude looked for one and found none. */
  risk?: ({ text: string; example?: string; test?: StoryTest } & BoardPlace) | 'none'
  /** The most important other case: "If " and `when`. */
  other?: { when: string; text: string }
  stays?: string
  /** Why the change stands at this place and at no other. */
  whyHere?: string
  /** What single lines of the change do, in the order in which somebody should read them: where it is hooked in comes first. */
  explains: Array<{ file: string; line: number; text: string; /** Of the line, by which it is found when it stands elsewhere (linePrint.ts). */ print?: string }>
  /** A version, a trap: what to know before one changes it again. `by`: whose word that is. Absent: Claude's. */
  know?: { text: string; by?: 'author' | 'code' }
  tests: Array<BoardPlace & { says: string }>
  /** Absent: nothing of it runs, or Claude did not say it. */
  path?: StoryPath
  /** Claude told one, and main knows of no step on it that it changed. */
  isPathLost?: true
}

export interface BoardService extends BoardPlace {
  name: string
  does?: string
  /** What all the examples on this board show, before and now, in a few words. */
  situation?: string
  kind: BoardKind
  /** The step that failed. An older board has those that went well too, and nothing shows them. */
  before: BoardStep[]
  /** Empty: Claude did not say them. */
  now: BoardStep[]
  /** When it runs, its limits, its settings. */
  facts: BoardValue[]
  calledBy: BoardNeighbour[]
  calls: BoardNeighbour[]
  /** Absent: it was drawn before there were stories, or Claude has told none that holds together. */
  story?: BoardStory
}

export interface BoardCase {
  when: string
  /** Missing: Claude did not say it. */
  before?: string
  /** Missing: the same as before. */
  now?: string
  /** What follows from it for whoever it is. Missing: Claude had nothing to add, or it was drawn before this was asked. */
  note?: string
  /** Whether that was good or bad for whoever sees it. */
  was?: 'good' | 'bad'
  is?: 'good' | 'bad'
  /** It is not what the change was made for, and it can happen now. */
  isRisk?: true
  /** How often, as a number that stands somewhere (`Board.oftenIn` says in which time). */
  often?: string
  test?: StoryTest
}

export interface Board {
  headline: string
  services: BoardService[]
  cases: BoardCase[]
  /** Who or what all the cases begin with: "the storage", when each `when` goes on with "fails once". Absent: each is a sentence of its own. */
  casesOf?: string
  /** "in 30 days" */
  oftenIn?: string
  /** The one thing to look at. */
  watch?: string
}

/** `nothing`: nobody would notice this change, and why, in one sentence. */
export type Drawn = { kind: 'board'; board: Board } | { kind: 'nothing'; why: string }

export interface KeptBoard {
  drawnAt: number
  drawn: Drawn
}

/** What a window knows of a ticket's board. */
export interface BoardState {
  /** Null: none was drawn yet. */
  kept: KeptBoard | null
  /** The file is there and cannot be read. Drawing again writes a new one beside it, and the old one stays. */
  isUnreadable?: true
  /** The code is another one than it was drawn from. Undefined: nobody can tell. */
  isOld?: boolean
  /** It is being drawn. `doing`: what Claude reads now, in a few words. */
  run?: { startedAt: number; doing?: string }
  /** Why the last try gave none. It goes with the next try. */
  failure?: string
  /** The board is old, and nothing is changed on the ticket any more: `cannot` says that. */
  isTakenBack?: true
  /** Why it cannot be drawn now: nothing changed, no folder, or a Claude Code that is too old. */
  cannot?: string
}

/** Which step: of the board of that time, as another one may have been drawn since. */
export interface StepAt {
  drawnAt: number
  service: number
  step: number
}
export interface StepUse {
  name: string
  file: string
  line?: number
}
/** The code of a step as it is now. It is read for the window alone, and kept nowhere. Rows that are left out show by their numbers. */
export type StepCode =
  | {
      is: 'lines'
      rows: Array<{ at: number; text: string; isKey?: true }>
      /** Its last line, as far as main can tell. */
      to?: number
      /** By the code graph, and only where that knows the function: who calls it, and what it calls. `count`: of all, `some` the first of them. */
      usedBy?: { count: number; some: StepUse[] }
      uses?: { count: number; some: StepUse[] }
    }
  /** The file was read, and it is not in it. */
  | { is: 'gone' }
  /** It could not be looked for: another board, no such file, another version of the library. */
  | { is: 'unread' }

/** In points of the page. */
export interface PagePart {
  x: number
  y: number
  width: number
  height: number
}

export interface BoardApi {
  read(ticketId: string): Promise<BoardState>
  /** Uses some of the user's limit: only for a press of theirs. Resolves once it runs, or says in the state why not. */
  draw(ticketId: string): Promise<BoardState>
  stop(ticketId: string): Promise<void>
  step(ticketId: string, at: StepAt): Promise<StepCode>
  /** This part of the window that asks, as it is seen now, as a PNG. Null: there is no picture of it. */
  picture(ticketId: string, part: PagePart): Promise<Uint8Array | null>
  /** Puts a PNG on the clipboard. False: it is not there. */
  copyPicture(ticketId: string, png: Uint8Array): Promise<boolean>
  onChanged(cb: (ticketId: string, state: BoardState) => void): () => void
}
