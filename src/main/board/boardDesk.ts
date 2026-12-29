// The boards of the tickets: what Claude is told of a change, what is made of its answer, and the code of a step. Who may draw, when a run ends and what
// is old is the same as for each run that reads a change (codeRun/runDesk.ts). Only a press starts one (`draw`), and none outlives this desk (`stopAll`).
import { homedir } from 'node:os'
import type { BoardState, StepAt, StepCode } from '@shared/board'
import type { CodeGraph } from '@shared/codeGraph'
import type { TicketSummary } from '@shared/summary'
import { buildBoardArgs, buildBoardEnv } from '../claude/args'
import { createRunDesk, type RunDesk, type RunDeskDeps, type RunLimits, type RunWords } from '../codeRun/runDesk'
import { UnreadableFileError, writeText } from '../store/files'
import { openBoardFile, type BoardFile } from './boardFile'
import type { LendCode } from '../codeTool/codeLoan'
import { BOARD_MODEL, type BoardModel } from './boardModel'
import { boardMessage, boardPrompt, BOARD_SCHEMA } from './boardPrompt'
import { createBoardReader, NO_FORM, TOO_LONG_MINUTES } from './boardStream'
import { fitBoard } from './fitBoard'
import { packageFolders } from './packages'
import { createPlaceLook } from './places'
import { createStepLook, readStep, type StepWhere } from './steps'
import { changedLinesOf, listChange, tellChange } from './ticketDiff'

export type BoardLimits = RunLimits
export const BOARD_RUN_LIMITS: BoardLimits = { atOnce: 2, runMs: TOO_LONG_MINUTES * 60_000, lookMs: 1000 }

const WORDS: RunWords = {
  name: 'Board',
  cannot: {
    noFolder: 'This ticket has no folder yet, so there is no change to draw.',
    noRepo: 'This ticket works without a repository, so there is no change to draw.',
    gone: "The ticket's folder is not there: resume the ticket to bring it back, then draw the board.",
    noClaude: 'Claude Code was not found on this Mac: install it, then draw the board.',
    noVersion: 'Claude Code could not be asked for its version: try again.',
    old: 'This Claude Code is too old to draw a board: update it, then try again.',
    nothing: 'Nothing has changed on this ticket yet, so there is nothing to draw.',
    takenBack: 'The change that Claude looked at is not there any more, and nothing else is changed on this ticket.',
    noGit: 'Git could not say what changed in the folder of this ticket: look at the Changes tab.'
  },
  busy: 'Boards of other tickets are being drawn: wait for one of them, or stop it, then draw this one.',
  away: "The ticket's folder is being removed or made again: draw the board when that is done.",
  moved: 'The ticket got another folder in the middle, so the app ended the drawing: draw the board again.',
  news: 'The ticket changed while the app looked at its code, so nothing was drawn: draw the board again.',
  notStarted: 'The drawing could not be started: try again.',
  notFinished: 'The answer of Claude could not be read: draw the board again.',
  notSaved: 'The board could not be saved. It stays here until the app is closed.'
}

export interface BoardDeskDeps extends RunDeskDeps {
  root: string
  /** Rewritten before each run. */
  promptFile: string
  summary(id: string): Promise<TicketSummary | null>
  onChanged(ticketId: string, state: BoardState): void
  /** The tool that asks the code index, for one run. Absent: none has it. */
  lendCode?: LendCode
  env?: NodeJS.ProcessEnv
  /** The code graph of the ticket's folder as it is. Only of a ticket with a repo: a folder without one can be any, such as the home folder. */
  graph?(folder: string): Promise<CodeGraph | null>
  /** Defaults to git. Tests pass fakes. */
  change?: { list: typeof listChange; tell: typeof tellChange; lines?: typeof changedLinesOf }
  /** Never the ticket's, and never left to Claude Code. */
  model?: BoardModel
  /** The user's own folder, where Go keeps its modules. */
  home?: string
  limits?: Partial<BoardLimits>
}

/** None of these rejects, but for the work of `away`. */
export interface BoardDesk extends Pick<RunDesk<BoardFile, undefined, undefined, BoardState>, 'read' | 'stop' | 'onEvent' | 'onTicket' | 'leave' | 'away' | 'stopAll'> {
  /** Only for a press of the user. */
  draw(ticketId: string): Promise<BoardState>
  /** The code of one step of the board, as it is now. */
  step(ticketId: string, at: StepAt): Promise<StepCode>
}

/** How long the code of a step waits for the graph. */
const GRAPH_WAIT_MS = 3000

export function createBoardDesk(deps: BoardDeskDeps): BoardDesk {
  const model = deps.model ?? BOARD_MODEL
  const change = { lines: changedLinesOf, ...(deps.change ?? { list: listChange, tell: tellChange }) }
  const whereOf = (folder: string, repo: string | undefined, files: readonly string[]): StepWhere => ({ folder, repo: repo ?? folder, files, env: deps.env ?? process.env, home: deps.home ?? homedir() })

  const runs = createRunDesk<BoardFile, undefined, undefined, BoardState>(deps, { ...BOARD_RUN_LIMITS, ...deps.limits }, WORDS, {
    open: (ticketId) => openBoardFile(deps.root, ticketId),
    treeOf: ({ kept }) => kept?.tree,
    hasKept: ({ kept }) => kept !== undefined,
    unreadable,
    onChanged: deps.onChanged,
    list: change.list,
    stateOf: ({ file: { kept, isUnreadable } }, common) => ({ kept: kept ? { drawnAt: kept.drawnAt, drawn: kept.drawn } : null, ...(isUnreadable && { isUnreadable: true as const }), ...common }),

    async prepare({ ticketId, file }, run, { ticket, folder, change: its }) {
      const where = whereOf(folder, ticket.repoPath, its.files.map((f) => f.path))
      const [told, summary, packages] = await Promise.all([change.tell(folder, its), deps.summary(ticketId).catch((err: unknown) => void deps.onError(err)), packageFolders(where).catch(() => [])])
      const loan = ticket.repoPath === undefined ? undefined : await deps.lendCode?.({ folder, repo: ticket.repoPath })
      const hasCode = loan !== undefined
      // A file for each of the two, as another run may be about to read the other.
      const systemPromptFile = hasCode ? deps.promptFile.replace(/(\.md)?$/, '-code$1') : deps.promptFile
      try {
        await writeText(systemPromptFile, boardPrompt(hasCode))
      } catch (err) {
        void loan?.end()
        throw err
      }
      return {
        start: {
          kind: 'board',
          args: buildBoardArgs({ systemPromptFile, codeConfig: loan?.configFile, schema: BOARD_SCHEMA, ...model }),
          env: buildBoardEnv(deps.env ?? process.env, model.effort),
          input: boardMessage(told, summary ?? undefined, packages.map((p) => p.root))
        },
        reader: createBoardReader({ hasCode }),
        asked: `${model.model} and ${model.effort} effort`,
        end: () => void loan?.end(),
        async finish(answer) {
          const drawn = await fitBoard(answer, createPlaceLook(folder), createStepLook(where, change.lines(folder, its)))
          return drawn ? { save: () => file.save({ drawnAt: deps.now(), ...(run.tree !== undefined && { tree: run.tree }), drawn }) } : { failure: NO_FORM }
        }
      }
    }
  })

  return {
    read: runs.read,
    draw: (ticketId) => runs.press(ticketId, undefined),
    stop: runs.stop,
    onEvent: runs.onEvent,
    onTicket: runs.onTicket,
    leave: runs.leave,
    away: runs.away,
    stopAll: runs.stopAll,

    async step(ticketId, { drawnAt, service, step }) {
      const [talk, ticket] = await Promise.all([runs.talk(ticketId), deps.ticket(ticketId)])
      const { kept } = talk.file
      const story = kept?.drawnAt === drawnAt && kept.drawn.kind === 'board' ? kept.drawn.board.services[service]?.story : undefined
      const its = story?.path?.steps[step]
      const folder = ticket?.worktreePath
      if (!story || !its || folder === undefined) return { is: 'unread' }
      // The same folders of packages as when it was drawn: those around all that changed.
      const now = its.library ? await change.list(folder).then((c) => c.files.map((f) => f.path), () => []) : []
      const where = whereOf(folder, ticket?.repoPath, [...now, ...[story.now, ...story.path!.steps].flatMap((s) => (s.file === undefined || ('library' in s && s.library) ? [] : [s.file]))])
      // A first reading of a large repo takes long: then the step stands without who uses it, and has it at the next press.
      const graph = its.library || ticket?.repoPath === undefined ? undefined : await within(GRAPH_WAIT_MS, deps.graph?.(folder).catch(() => undefined))
      return runs.inFolder(ticketId, readStep(its, where, graph ?? undefined))
    }
  }
}

/** What `of` gives, when it is soon enough. */
async function within<T>(ms: number, of: Promise<T> | undefined): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), ms)))
  try {
    return await Promise.race([of, late])
  } finally {
    clearTimeout(timer)
  }
}

/** There is no file that could be written either. */
const unreadable = (err: unknown): BoardState => ({ kept: null, isUnreadable: true, cannot: err instanceof UnreadableFileError ? err.message : 'The board of this ticket cannot be read: try again.' })
