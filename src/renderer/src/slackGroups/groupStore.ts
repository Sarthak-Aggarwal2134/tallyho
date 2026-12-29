// Which Slack groups the user may be in, in the window (docs/architecture/slack-groups.md): what main tells, and the question while it is open.
import { create } from 'zustand'
import { NO_GROUPS, type GroupCandidate, type GroupsView } from '@shared/groupCandidates'
import type { TdApi } from '@shared/ipc'

interface GroupState {
  view: GroupsView
  /** The groups that the open question is about, as they were when it opened: nothing moves under the hand. */
  open: GroupCandidate[] | null
}
export const useGroups = create<GroupState>(() => ({ view: NO_GROUPS, open: null }))
/** For tests: as after a start of the app. */
export const resetGroups = (): void => useGroups.setState({ view: NO_GROUPS, open: null }, true)
/** Only by a press. */
export const openGroups = (): void => useGroups.setState((s) => ({ open: s.view.candidates.length > 0 ? s.view.candidates : null }))
export const closeGroups = (): void => useGroups.setState({ open: null })

export function listenForGroups(api: Pick<TdApi, 'slackGroups'>): () => void {
  let isNew = false
  const off = api.slackGroups.onChanged((view) => {
    isNew = true
    useGroups.setState({ view })
  })
  // What was told while this was on its way is newer.
  api.slackGroups.view().then((view) => !isNew && useGroups.setState({ view }), (err: unknown) => console.error('Slack groups', err))
  return off
}

/**
 * What the line in the list says, or null. It counts the groups that were tagged where the user writes. One that was tagged elsewhere is
 * told of only until the user has answered once: a big company has many, and after that Settings lead to them.
 */
/** Not before Slack was looked through, which takes a few checks: it would ask again after each of them. */
export function lineWords({ candidates, hasAnswered, isDue }: GroupsView, hasGroups: boolean): string | null {
  if (isDue) return null
  const near = candidates.filter((c) => c.isNear).length
  const n = near > 0 ? near : hasAnswered ? 0 : candidates.length
  if (n === 0) return null
  return `${n}${hasGroups ? ' more' : ''} Slack ${n === 1 ? 'group was' : 'groups were'} tagged${near > 0 ? ' where you write' : ' in the last 30 days'}.`
}
