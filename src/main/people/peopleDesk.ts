// "What people get" of the tickets: what Claude is told, what is kept of its answer, which rows a later change has touched, and the user's marks. Who may start
// a run, when it ends and what is old is the same as for each run that reads a change (codeRun/runDesk.ts). Two presses start one: `follow` and `lookAgain`.
import { inOrder, trueOf, draftFor, type Mark, type PeopleReading, type PeopleState, type RowAt, type Surface, type ToldResult } from '@shared/people'
import { showUnseenName } from '@shared/sanitize'
import { isTestFile } from '@shared/changeImpact'
import { createPlaceLook } from '../board/places'
import { changedLinesOf, isGenerated, listChange, tellChange, type TicketChange } from '../board/ticketDiff'
import { buildBoardEnv, buildPeopleArgs } from '../claude/args'
import { createAnswerReader } from '../codeRun/answerReader'
import { createRunDesk, type Run, type RunDesk, type RunDeskDeps, type RunLimits, type Talk } from '../codeRun/runDesk'
import { createTypist, type TerminalWay } from '../diff/typist'
import { UnreadableFileError, writeText } from '../store/files'
import type { TicketSummary } from '@shared/summary'
import { fitPeople, sameWords, type Fitted } from './fitPeople'
import { isSaidOf, openPagesFile, type PagesFile } from './pagesFile'
import { openPeopleFile, type KeptReading, type KeptRow, type PeopleBook, type PeopleFile } from './peopleFile'
import { createWordLook, messagesOf, printOf } from './peopleGit'
import { PEOPLE_RULES, PEOPLE_SCHEMA, peopleMessage } from './peoplePrompt'
import { ANSWER_WORDS, NONE_CLEAR, NONE_FOLLOWED, NO_FORM, TELL_WORDS, tooLarge, WORDS, MINUTES } from './peopleWords'

/** What the rules were measured with. */
export const PEOPLE_MODEL = { model: 'sonnet', effort: 'medium' } as const
export const PEOPLE_LIMITS: RunLimits = { atOnce: 2, runMs: MINUTES * 60_000, lookMs: 1000 }
/** Changed files of code. A guess, to be set from use. */
const MOST_FILES = 40

export interface PeopleDeskDeps extends RunDeskDeps {
  root: string
  /** The rules of a run. Rewritten before each. */
  promptFile: string
  summary(id: string): Promise<TicketSummary | null>
  onChanged(ticketId: string, state: PeopleState): void
  terminal: TerminalWay
  env?: NodeJS.ProcessEnv
  /** Defaults to git. Tests pass fakes. */
  change?: { list: typeof listChange; tell: typeof tellChange; lines: typeof changedLinesOf; messages: typeof messagesOf; words: typeof createWordLook }
  limits?: Partial<RunLimits>
}

/** `again`: only these rows of the list that was read then. */
type Wants = { again?: { list: number; rows: number[] } }
interface File {
  book: PeopleFile
  pages: PagesFile | undefined
  repo: string | undefined
}
/** Rows that were read from files which have changed since. */
type Touched = number[]
type Its = Talk<File, Wants, Touched>

/** None of these rejects, but for the work of `away`. */
export interface PeopleDesk extends Pick<RunDesk<File, Wants, Touched, PeopleState>, 'read' | 'stop' | 'onEvent' | 'onTicket' | 'leave' | 'away' | 'stopAll'> {
  /** Only for a press of the user. */
  follow(ticketId: string): Promise<PeopleState>
  /** Only for a press of the user. */
  lookAgain(ticketId: string, list: number, isAll?: boolean): Promise<PeopleState>
  mark(ticketId: string, at: RowAt, mark: Mark | null): Promise<PeopleState>
  whose(ticketId: string, list: number, surface: string, whose: 'product' | 'tests' | null): Promise<PeopleState>
  /** Only for a press of the user. */
  toClaude(ticketId: string, at: RowAt): Promise<ToldResult>
}

/** The documents of a repo are no part of what was measured, and a lock file was written by a program. */
const isLeftOut = (path: string): boolean => isGenerated(path) || /^docs\//i.test(path)
const treeOfRow = (list: KeptReading, r: KeptRow): string | undefined => r.tree ?? list.tree
/** The code that all of the list was read from. Of rows from several, all of these together: that is never the code of now. */
function treeOf({ book: { kept } }: File): string | undefined {
  if (!kept) return undefined
  const all = kept.now.rows.length === 0 ? [kept.now.tree] : kept.now.rows.map((r) => treeOfRow(kept.now, r))
  return all.includes(undefined) ? undefined : [...new Set(all)].join('+')
}
const rowAt = (book: PeopleBook | undefined, at: RowAt): KeptRow | undefined => (book?.now.readAt === at.list ? book.now.rows.find((r) => r.id === at.row && r.readAt === at.readAt) : undefined)
function without<T extends object, K extends keyof T>(its: T, ...keys: K[]): Omit<T, K> {
  const rest = { ...its }
  for (const k of keys) delete rest[k]
  return rest
}
const layersAre = ({ kept, sent, shown }: Pick<KeptRow, 'kept' | 'sent' | 'shown'>): Pick<KeptRow, 'kept' | 'sent' | 'shown'> => ({ kept, sent, shown })
/** Its words, and what was not read. A place may be another one. */
const wordsOf = (r: Pick<KeptRow, 'kept' | 'sent' | 'shown'>): string => [r.kept, r.sent, r.shown].map((l) => (l.is === 'read' ? `${sameWords(l.surface ?? '')}: ${sameWords(l.says)}` : '-')).join('\n')

export function createPeopleDesk(deps: PeopleDeskDeps): PeopleDesk {
  const change = deps.change ?? { list: listChange, tell: tellChange, lines: changedLinesOf, messages: messagesOf, words: createWordLook }
  const typist = createTypist({ ...deps.terminal, now: deps.now }, TELL_WORDS)

  let pages: Promise<PagesFile> | undefined
  /** Without it no word of the user counts, and none can be kept: he hears that when he gives one. */
  const openPages = (): Promise<PagesFile | undefined> => {
    pages ??= openPagesFile(deps.root)
    return pages.catch((err: unknown) => {
      pages = undefined
      deps.onError(err)
      return undefined
    })
  }

  const withSaid = (surfaces: readonly Surface[], { pages: its, repo }: File): Surface[] =>
    surfaces.map((s) => {
      const said = its?.of(repo).findLast((p) => isSaidOf(s, p))
      return said ? { ...s, whose: said.whose, isSaid: true as const } : { ...s }
    })
  /** As a window gets it: in its order, and without what only main needs. */
  function shown(reading: KeptReading, file: File): PeopleReading {
    const surfaces = withSaid(reading.surfaces, file)
    return {
      ...without(reading, 'tree'),
      surfaces,
      rows: inOrder(reading.rows, surfaces).map((r) => without(r, 'files', 'tree'))
    }
  }
  /** What a look again is about: what a change has touched, and what Claude was told of since it was read. */
  function toAskAgain({ file, seen }: Its): number[] {
    const rows = file.book.kept?.now.rows ?? []
    return seen === undefined ? [] : rows.filter((r) => seen.includes(r.id) || (r.toldAt !== undefined && r.toldAt > r.readAt)).map((r) => r.id)
  }

  const runs = createRunDesk<File, Wants, Touched, PeopleState>(deps, { ...PEOPLE_LIMITS, ...deps.limits }, WORDS, {
    async open(ticketId) {
      const [book, its, ticket] = await Promise.all([openPeopleFile(deps.root, ticketId), openPages(), deps.ticket(ticketId)])
      return { book, pages: its, repo: ticket?.repoPath }
    },
    treeOf,
    hasKept: ({ book }) => book.kept !== undefined,
    unreadable: (err) => ({ now: null, isUnreadable: true, cannot: err instanceof UnreadableFileError ? err.message : 'What people get cannot be read for this ticket: try again.' }),
    onChanged: deps.onChanged,
    list: change.list,
    whyNot({ files }) {
      const code = files.filter((f) => !isLeftOut(f.path) && !isTestFile(f.path))
      if (files.every((f) => isLeftOut(f.path))) return 'Only documents and lock files have changed, and those are not followed.'
      return code.length > MOST_FILES ? tooLarge(code.length) : undefined
    },
    refuses(file, { again }) {
      if (!again) return undefined
      if (file.book.kept?.now.readAt !== again.list) return 'Another list was made meanwhile: look at that one.'
      return again.rows.length === 0 ? 'None of these situations was read from a file that has changed.' : undefined
    },

    async looked({ ticketId, file }) {
      const folder = (await deps.ticket(ticketId))?.worktreePath
      const rows = file.book.kept?.now.rows ?? []
      const known = new Map<string, Promise<string | undefined>>()
      const nowOf = (path: string): Promise<string | undefined> => {
        const its = known.get(path) ?? (folder === undefined ? Promise.resolve(undefined) : printOf(folder, path))
        known.set(path, its)
        return its
      }
      const touched = await Promise.all(rows.map(async (r) => r.files.length === 0 || (await Promise.all(r.files.map(async (f) => f.print === undefined || (await nowOf(f.path)) !== f.print))).includes(true)))
      return rows.filter((_, i) => touched[i]).map((r) => r.id)
    },

    stateOf(talk, common) {
      const { file, run } = talk
      const { kept, isUnreadable } = file.book
      return {
        now: kept ? shown(kept.now, file) : null,
        ...(kept?.earlier && { earlier: shown(kept.earlier, file) }),
        ...(isUnreadable && { isUnreadable: true as const }),
        ...common,
        ...(common.isOld && kept && talk.seen !== undefined && { again: { touched: talk.seen, ask: toAskAgain(talk), before: kept.now.rows.filter((r) => treeOfRow(kept.now, r) !== talk.treeNow).map((r) => r.id) } }),
        ...(common.run && { run: { ...common.run, ...(run?.wants.again && { again: run.wants.again.rows.length }) } })
      }
    },

    async prepare({ ticketId, file }, run, { ticket, folder, change: all }) {
      const its: TicketChange = { ...all, files: all.files.filter((f) => !isLeftOut(f.path)) }
      file.repo = ticket.repoPath
      const { again } = run.wants
      const [told, messages, summary] = await Promise.all([
        change.tell(folder, its),
        change.messages(folder, its.since).catch((err: unknown) => (deps.onError(err), '')),
        deps.summary(ticketId).catch((err: unknown) => void deps.onError(err))
      ])
      // Nothing is committed yet: then the words of the session about it, or at least what the ticket is about.
      const message = messages || [ticket.title, summary?.why.short, summary?.what.short].filter(Boolean).join('\n\n')
      const rows = again && file.book.kept?.now.rows.filter((r) => again.rows.includes(r.id))
      await writeText(deps.promptFile, `${PEOPLE_RULES}\n`)
      return {
        start: {
          kind: 'people',
          args: buildPeopleArgs({ systemPromptFile: deps.promptFile, schema: PEOPLE_SCHEMA, ...PEOPLE_MODEL }),
          env: buildBoardEnv(deps.env ?? process.env, PEOPLE_MODEL.effort),
          input: peopleMessage({ told, message, said: file.pages?.of(ticket.repoPath) ?? [], ...(rows && { again: rows }) })
        },
        reader: createAnswerReader(ANSWER_WORDS),
        asked: `${PEOPLE_MODEL.model} and ${PEOPLE_MODEL.effort} effort${rows ? `, ${rows.length} again` : ''}`,
        async finish(answer) {
          const fitted = await fitPeople(answer, { place: createPlaceLook(folder), words: change.words(folder), changed: change.lines(folder, its), print: (path) => printOf(folder, path, run.startedAt) })
          if (fitted === undefined) return { failure: NO_FORM }
          if (again) return 'nothing' in fitted ? { failure: NONE_FOLLOWED } : lookedAgain(file.book, run, fitted)
          if (!('nothing' in fitted) && fitted.rows.length === 0) return { failure: NONE_CLEAR(fitted.unclear) }
          return { save: () => file.book.save(newBook(file.book.kept, run, fitted, told.missing.map((m) => m.path), all.files.filter((f) => isLeftOut(f.path)).map((f) => showUnseenName(f.path)))) }
        }
      }
    }
  })

  function newBook(before: PeopleBook | undefined, run: Run<Wants>, fitted: Fitted | { nothing: string }, noRoom: string[], leftOut: string[]): PeopleBook {
    const readAt = deps.now()
    const list = 'nothing' in fitted ? { nothing: fitted.nothing, surfaces: [], rows: [], unclear: 0 } : { ...fitted, rows: fitted.rows.map((r, i): KeptRow => ({ ...r, id: i + 1, readAt })) }
    // One without a row has no mark to keep.
    const earlier = before && before.now.rows.length > 0 ? before.now : before?.earlier
    return { now: { readAt, ...(run.tree !== undefined && { tree: run.tree }), ...list, noRoom, leftOut }, ...(earlier && { earlier }) }
  }

  /** The rows that Claude followed again, each known by its situation. One that it left out stays as it was, and is still old. */
  function lookedAgain(book: PeopleFile, run: Run<Wants>, { rows, surfaces }: Fitted): { save(): Promise<void> } | { failure: string } {
    const asked = run.wants.again!.rows
    const found = new Map(book.kept!.now.rows.filter((r) => asked.includes(r.id)).flatMap((r) => {
      const its = rows.find((n) => sameWords(n.situation) === sameWords(r.situation))
      return its ? [[r.id, its] as const] : []
    }))
    if (found.size === 0) return { failure: NONE_FOLLOWED }
    return {
      save() {
        // As it is by now: a mark can have been set meanwhile.
        const kept = book.kept!
        const at = deps.now()
        const next = kept.now.rows.map((r): KeptRow => {
          const its = found.get(r.id)
          if (!its) return r
          const row = { ...its, tree: run.tree ?? '?', id: r.id, situation: r.situation, readAt: at, ...(r.toldAt !== undefined && { toldAt: r.toldAt }) }
          return wordsOf(its) === wordsOf(r) ? { ...row, isSame: true, ...(r.mark && { mark: r.mark }) } : { ...row, then: layersAre(r) }
        })
        const named = new Set(next.flatMap((r) => (r.shown.is === 'read' ? (r.shown.surface ?? []) : [])))
        const fresh = surfaces.filter((s) => named.has(s.name) && !kept.now.surfaces.some((k) => k.name === s.name))
        const look = { at, rows: found.size, missed: asked.length - found.size }
        return book.save({ ...kept, now: { ...kept.now, rows: next, surfaces: [...kept.now.surfaces, ...fresh], look } })
      }
    }
  }

  /** The state after a small change of the user's own, which is on disk by then. */
  async function changed(ticketId: string, work: (talk: Its) => Promise<void> | undefined): Promise<PeopleState> {
    const talk = await runs.talk(ticketId).catch(() => undefined)
    if (!talk) return runs.read(ticketId)
    const saved = work(talk)
    if (saved) {
      runs.show(talk)
      await runs.saving(talk, saved)
    }
    return runs.state(talk)
  }
  const withRow = (book: PeopleBook, id: number, of: (r: KeptRow) => KeptRow): PeopleBook => ({ ...book, now: { ...book.now, rows: book.now.rows.map((r) => (r.id === id ? of(r) : r)) } })

  return {
    read: runs.read,
    stop: runs.stop,
    onEvent: runs.onEvent,
    onTicket: runs.onTicket,
    leave: runs.leave,
    away: runs.away,
    stopAll: runs.stopAll,

    follow: (ticketId) => runs.press(ticketId, {}),

    async lookAgain(ticketId, list, isAll = false) {
      const talk = await runs.talk(ticketId).catch(() => undefined)
      // Of code that is the same nothing is asked twice, not even all.
      const all = isAll && talk?.seen !== undefined ? talk.file.book.kept?.now.rows.map((r) => r.id) : undefined
      return runs.press(ticketId, { again: { list, rows: all ?? (talk ? toAskAgain(talk) : []) } })
    },

    mark: (ticketId, at, mark) =>
      changed(ticketId, ({ file: { book } }) => {
        const row = rowAt(book.kept, at)
        if (!row) return undefined
        return book.save(withRow(book.kept!, row.id, (r) => (mark === null ? without(r, 'mark') : { ...r, mark: { is: mark, at: deps.now() } })))
      }),

    whose: async (ticketId, list, name, whose) => {
      const repo = (await deps.ticket(ticketId))?.repoPath
      const its = await openPages()
      return changed(ticketId, (talk) => {
        const { file } = talk
        const surface = file.book.kept?.now.readAt === list ? file.book.kept.now.surfaces.find((s) => s.name === name) : undefined
        if (!surface || repo === undefined || !its) return undefined
        Object.assign(file, { pages: its, repo })
        return its.say(repo, surface, whose, deps.now())
      })
    },

    toClaude: (ticketId, at) =>
      typist.begin(ticketId, async () => {
        const talk = await runs.talk(ticketId).catch(() => undefined)
        if (!talk) return { ok: false, reason: 'What people get cannot be read for this ticket: try again.' }
        const { book } = talk.file
        const told = await typist.type(ticketId, {
          of: () => {
            const row = rowAt(book.kept, at)
            return row && JSON.stringify([layersAre(row), row.situation, trueOf(row, withSaid(book.kept!.now.surfaces, talk.file))])
          },
          make: async () => draftFor(rowAt(book.kept, at)!, withSaid(book.kept!.now.surfaces, talk.file))
        })
        const row = told.ok ? rowAt(book.kept, at) : undefined
        // It stands in the terminal, whatever becomes of the note about it.
        if (row) {
          const saved = book.save(withRow(book.kept!, row.id, (r) => ({ ...r, toldAt: deps.now() })))
          runs.show(talk)
          await runs.saving(talk, saved)
        }
        return told
      })
  }
}
