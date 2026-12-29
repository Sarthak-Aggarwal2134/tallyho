// Where the facts beside a story come from: git and the app's own looks, by the calls of the tabs Changes and Testing. Claude's words are never asked
// for them. The example has a source of its own, with nothing of the user's.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BoardStory, StepCode } from '@shared/board'
import { isTestFile } from '@shared/changeImpact'
import { ON_TICKET, type DiffFile, type DiffList, type ReadBody } from '@shared/diff'
import type { PullResult } from '@shared/pulls'
import type { Saw } from '@shared/saw'
import type { TestsNow } from '@shared/testing/judge'
import { errorMessage, getApi } from '../../../api'
import { isCountable, testsMore } from './newTests'
import { isOnlyComments, type Known } from './storyParts'

export interface StorySource {
  list(): Promise<DiffList>
  file(path: string): Promise<ReadBody>
  /** Also one that is large. */
  whole(path: string): Promise<ReadBody>
  saw(): Promise<Saw>
  /** The code of one step of the path. */
  step(service: number, step: number): Promise<StepCode>
  /** Asks GitHub, so only for a press of the user. Absent where it leads elsewhere, or where there is none. */
  look?(): Promise<PullResult>
}
/** `drawnAt`: of the board that is shown. */
export const sourceOf = (ticketId: string, mayAsk: boolean, drawnAt: number): StorySource => ({
  list: async () => getApi().diff.list(ticketId),
  file: async (path) => getApi().diff.file(ticketId, ON_TICKET, path, false),
  whole: async (path) => getApi().diff.file(ticketId, ON_TICKET, path, true),
  saw: async () => getApi().testing.saw(ticketId),
  step: async (service, step) => getApi().board.step(ticketId, { drawnAt, service, step }),
  ...(mayAsk && { look: async () => getApi().diff.pull(ticketId, null) })
})

export interface StoryFacts {
  known: Known
  /** When the pull request was read. */
  pullAt?: number
  /** Of the whole change, by git. */
  size?: { files: number; added: number; removed: number }
  /** The files of the change, once git has said them. */
  files?: readonly DiffFile[]
  paths?: ReadonlySet<string>
  /** Those of them in which only comments differ, as far as it was looked at. */
  onlyComments?: ReadonlySet<string>
  look?: (() => void) | undefined
  isLooking: boolean
  /** Why GitHub could not be asked. */
  problem?: string
}

/** More files are not read for a number. */
const MOST_TEST_FILES = 30
/** How many tests the change has more than before. Undefined when that cannot be told: a language that is not known, a file that is too large, too many. */
async function newTestsOf(files: readonly DiffFile[], whole: StorySource['whole']): Promise<number | undefined> {
  const its = files.filter((f) => f.isNow === undefined && isTestFile(f.path) && isCountable(f.path) !== 'data')
  if (its.length > MOST_TEST_FILES || its.some((f) => isCountable(f.path) === 'no')) return undefined
  const counts = await Promise.all(its.map(async ({ path }) => whole(path).then((body) => (body.is === 'lines' ? testsMore(body.hunks, path) : body.is === 'nothing' ? 0 : undefined), () => undefined)))
  return counts.includes(undefined) ? undefined : Math.max(0, counts.reduce<number>((n, c) => n + c!, 0))
}

/** Only small files are looked at, and only a few: it is a word at the edge. */
const LOOKED_AT = { files: 6, lines: 30 }
async function commentsIn(files: readonly DiffFile[], file: StorySource['file']): Promise<ReadonlySet<string>> {
  const small = files.filter((f) => f.state === 'changed' && !isTestFile(f.path) && (f.added ?? Infinity) + (f.removed ?? 0) <= LOOKED_AT.lines).slice(0, LOOKED_AT.files)
  const its = await Promise.all(small.map(async ({ path }) => file(path).then((body) => (body.is === 'lines' && isOnlyComments(body.hunks, path) ? [path] : []), () => [])))
  return new Set(its.flat())
}

/** `turns`: how many turns of Claude are over, as after each the code can be another one. */
export function useStoryFacts(source: StorySource, story: BoardStory | undefined, tests: TestsNow['is'], turns: number): StoryFacts {
  const [list, setList] = useState<Extract<DiffList, { kind: 'ok' }> | undefined>()
  const [newTests, setNewTests] = useState<number | undefined>()
  const [onlyComments, setOnlyComments] = useState<ReadonlySet<string>>(new Set())
  const [saw, setSaw] = useState<Saw | undefined>()
  /** Before which turn GitHub said that there is no pull request: Claude can have opened one since. */
  const [noneAt, setNoneAt] = useState<number | undefined>()
  const [isLooking, setLooking] = useState(false)
  const [problem, setProblem] = useState<string | undefined>()
  const [looks, setLooks] = useState(0)
  const asking = useRef(false)

  useEffect(() => {
    let isOver = false
    // What cannot be read now is not known: it stands nowhere, and neither does what was read before.
    void source.saw().then(
      (s) => isOver || setSaw(s),
      () => isOver || setSaw(undefined)
    )
    return () => {
      isOver = true
    }
  }, [source, turns, looks])
  useEffect(() => {
    if (!story) return
    let isOver = false
    const read = async (): Promise<void> => {
      const its = await source.list().catch(() => undefined)
      if (isOver) return
      const isRead = its?.kind === 'ok'
      setList(isRead ? its : undefined)
      const n = isRead ? await newTestsOf(its.files, source.whole) : undefined
      if (isOver) return
      setNewTests(n)
      const comments = isRead ? await commentsIn(its.files, source.file) : new Set<string>()
      if (!isOver) setOnlyComments(comments)
    }
    void read()
    return () => {
      isOver = true
    }
  }, [source, story, turns])

  const ask = source.look
  const look = useCallback(() => {
    if (!ask || asking.current) return
    asking.current = true
    setLooking(true)
    setProblem(undefined)
    void ask()
      .then(
        (r) => {
          setNoneAt(!r.ok && r.why === 'none' ? turns : undefined)
          if (!r.ok && r.why !== 'none') setProblem(r.reason)
        },
        (err: unknown) => setProblem(errorMessage(err))
      )
      .finally(() => {
        asking.current = false
        setLooking(false)
        setLooks((n) => n + 1)
      })
  }, [ask, turns])

  return useMemo(() => {
    const pull = saw?.pull
    const files = list?.files.filter((f) => f.isNow === undefined)
    return {
      known: { pull: pull ?? (noneAt === turns ? 'none' : undefined), isPullOfNow: saw?.isPullOfNow, newTests, tests },
      ...(pull && { pullAt: pull.readAt }),
      ...(files && { files, onlyComments, size: { files: files.length, added: files.reduce((n, f) => n + (f.added ?? 0), 0), removed: files.reduce((n, f) => n + (f.removed ?? 0), 0) }, paths: new Set(files.map((f) => f.path)) }),
      look: ask && look,
      isLooking,
      ...(problem !== undefined && { problem })
    }
  }, [saw, list, onlyComments, noneAt, turns, newTests, tests, ask, look, isLooking, problem])
}
