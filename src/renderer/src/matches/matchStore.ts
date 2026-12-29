// Tickets that look like the same work, in the window (docs/architecture/matches.md): what main tells, and when the question opens. What is asked about,
// and from when on, main says. Here is only whether the user's hands are still.
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import type { TdApi } from '@shared/ipc'
import { NO_MATCHES, type AskedGroup, type MatchView } from '@shared/matches'
import { getApi } from '../api'
import { selectQuestionCount } from '../questions/questionsStore'
import { useUi } from '../store'
import { questionIsNext } from '../watcher/slackQuestion'
import { useStillMoment } from '../watcher/stillMoment'

interface MatchState {
  view: MatchView
  /** What the open question is about: as it was when it opened, for main counts it as asked from then on. */
  open: { groups: AskedGroup[]; byItself: boolean } | null
  /** When it last opened by itself in this window: should main not hear of that, it does not come again and again. */
  openedAt: number
}
const FIRST: MatchState = { view: NO_MATCHES, open: null, openedAt: -Infinity }
export const useMatches = create<MatchState>(() => FIRST)
/** For tests: as after a start of the app. */
export const resetMatches = (): void => useMatches.setState(FIRST, true)
export const closeMatches = (): void => useMatches.setState({ open: null })
/** For a press on the line of a ticket. */
export const openMatch = (group: Omit<AskedGroup, 'among'>): void => useMatches.setState({ open: { groups: [{ ...group, among: group.ids }], byItself: false } })

export function listenForMatches(api: Pick<TdApi, 'matches'>): () => void {
  let isNew = false
  const off = api.matches.onChanged((view) => {
    isNew = true
    useMatches.setState({ view })
  })
  // What was told while this was on its way is newer.
  api.matches.view().then((view) => !isNew && useMatches.setState({ view }), (err: unknown) => console.error('Matches', err))
  return off
}

const DAY = 24 * 60 * 60 * 1000

/** `ready`: App has no dialog of its own open, shows no welcome, and no tour shows or is about to. */
export function useMatchQuestion(ready: boolean): void {
  const mayAskAt = useMatches((s) => (s.view.question.length > 0 && s.view.mayAskAt !== null ? Math.max(s.view.mayAskAt, s.openedAt + DAY) : null))
  const [isTime, setTime] = useState(false)
  useEffect(() => {
    setTime(false)
    if (mayAskAt === null) return
    const timer = setTimeout(() => setTime(true), Math.min(Math.max(0, mayAskAt - Date.now()), DAY))
    return () => clearTimeout(timer)
  }, [mayAskAt])
  useStillMoment(ready && isTime, {
    isOver: () => useMatches.getState().open !== null || useMatches.getState().view.question.length === 0,
    // Whatever Claude waits for comes first, and the question about Slack.
    isHeld: () => questionIsNext() || selectQuestionCount(useUi.getState()) > 0,
    open() {
      const { question } = useMatches.getState().view
      useMatches.setState({ open: { groups: question, byItself: true }, openedAt: Date.now() })
      // Those that find no room in it too: they are lines from now on.
      getApi().matches.asked(question.map((g) => g.among)).catch((err: unknown) => console.error('Matches', err))
    }
  })
}
