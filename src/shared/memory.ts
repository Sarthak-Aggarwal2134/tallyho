// How full Claude's memory of a ticket's conversation is, and what is kept from before each time that Claude Code made it shorter
// (src/main/memory/). A number that nobody knows for certain is not there: nothing here is a guess.

/** How many checkpoints a ticket keeps, and how much each of them. */
export const KEPT_CHECKPOINTS = 5
export const MAX_KEPT_COMMANDS = 200
export const MAX_COMMAND_CHARS = 500
export const MAX_KEPT_SUMMARY = 60_000

export type MemoryReading =
  | { is: 'unknown' }
  /** It was made shorter, and Claude has not answered since. */
  | { is: 'shortened' }
  | {
      is: 'known'
      /** What the conversation held with Claude's last answer. */
      tokens: number
      /** The hundred percent: where Claude Code shortens (`own`, `usual`), or else all that the model can hold. */
      of: number
      /**
       * `own`: from the user's settings of Claude Code. `off`: they turn the shortening off. `usual`: nothing is set, and by Claude Code's
       * documents it shortens such a conversation near there. Otherwise nobody knows when it shortens.
       */
      limit: 'own' | 'off' | 'usual' | 'unknown'
      /** When that answer came. Absent when the record does not tell. */
      at?: number
    }

/** How a command ended. `ended`: it did, and nothing says how. `unseen`: no end was seen. */
export const COMMAND_ENDS = ['well', 'failed', 'cut-off', 'background', 'ended', 'unseen'] as const
export type CommandEnd = (typeof COMMAND_ENDS)[number]

export interface KeptCommand {
  at: number
  command: string
  /** Its end is missing: it was too long. */
  isCut?: boolean
  end: CommandEnd
  /** The first line of what a failed one said. */
  error?: string
  /** The kind of helper that ran it; absent for the main Claude. */
  helper?: string
}
export interface KeptWay {
  name: string
  gist: string
  /** Claude thought of it only when it wrote the summary. */
  isLate?: boolean
  con?: string
}
export interface KeptIdea {
  name: string
  what: string
}

/** What the header needs of a checkpoint. */
export interface CheckpointHead {
  id: string
  /** When Claude Code began to shorten. */
  at: number
  /** When it said that it had. Absent: that was never heard. */
  endedAt?: number
  /** The user has read it, or closed the line that tells of it. */
  isRead?: boolean
}
export interface Checkpoint extends CheckpointHead {
  by?: 'manual' | 'auto'
  /** Of this conversation, the latest first. */
  commands: KeptCommand[]
  /** So many earlier ones are not kept. */
  left: number
  /** Those that were not taken. With `noneTaken` all of them, as none was marked as the one that was. */
  ways: KeptWay[]
  noneTaken?: boolean
  ideas: KeptIdea[]
  /** The ticket had ways or ideas of another conversation. They are not here: Claude did not know them in this one. */
  leftOut?: boolean
  /** What Claude Code goes on with. */
  summary?: string
  /** How long it was, when only the beginning is kept. */
  summaryChars?: number
}

export interface TicketMemory {
  ticketId: string
  reading: MemoryReading
  /** The latest first. */
  checkpoints: CheckpointHead[]
}

/** In whole percent, never more than 100: a conversation can go a little over the place where it is shortened. */
export const percentOf = (r: Extract<MemoryReading, { is: 'known' }>): number => Math.min(100, Math.max(1, Math.floor((r.tokens / r.of) * 100)))

export type MemoryLevel = 'plenty' | 'high' | 'full'
/** Claude Code shortens a little before its size: at 367,000 of 400,000 by its documents, which is 92%. Red has to come well before that. */
export const levelOfMemory = (percent: number): MemoryLevel => (percent >= 85 ? 'full' : percent >= 70 ? 'high' : 'plenty')

/** The shortening that the line under the header tells of: the latest one that is over for certain, until somebody has read it. */
export function untold({ checkpoints }: Pick<TicketMemory, 'checkpoints'>): CheckpointHead | undefined {
  const latest = checkpoints.find((c) => c.endedAt !== undefined)
  return latest?.isRead ? undefined : latest
}
