// What a small window shows, its ticket's terminal alone or all of the ticket, and the change between the two.
import { flushSync } from 'react-dom'
import type { Face, FaceNow, TdApi } from '@shared/ipc'
import { getApi } from '../api'
import { forgetRead } from '../dashboard/readAnew'
import { leavePage } from '../dashboard/why/sideStore'
import { useUi } from '../store'
import { noteArrival } from './front'
import { isOwnWindow, ownWindow } from './ownWindow'

/** What this window shows from now on. A press on its way to what stood there before approves nothing. */
export function showFace(face: Face): void {
  if (ownWindow.getState().face === face) return
  // Its words go to the app, and main has to have them all before it hears of the change.
  if (face === 'terminal') {
    leavePage()
    const { selectedId } = useUi.getState()
    if (selectedId !== null) forgetRead(selectedId)
  }
  noteArrival()
  flushSync(() => {
    ownWindow.setState({ face })
    // That press was for no terminal: one whose session comes up later takes no keyboard by it.
    useUi.getState().rest()
  })
}

/** The latest that this window has heard of what main says, and how many presses here main has not answered yet. */
let latest: FaceNow | undefined
let pending = 0
/**
 * An answer can come behind what main has told since. And while a press of this window is on its way, what main tells may be from before that: it
 * is shown once main has answered, if it is still so.
 */
function hear(now: FaceNow): void {
  if (latest === undefined || now.n >= latest.n) latest = now
  if (pending === 0) showFace(latest.face)
}

/**
 * Before main is asked what this window is for: a press in the app can change it while the page is still being drawn. Gives how to begin, with
 * what main has answered. What was told by then is newer than that, as main tells of a change only to a page that has asked.
 */
export function listenForFace(popouts: Pick<TdApi['popouts'], 'onFace'>): (answered: Face) => void {
  latest = undefined
  pending = 0
  popouts.onFace((now) => {
    if (isOwnWindow()) hear(now)
    else latest = now
  })
  return (answered) => ownWindow.setState({ face: latest?.face ?? answered })
}

/** A press here. Main has the last word: a press in the app can have crossed this one. */
export function changeTo(face: Face): void {
  pending++
  // The page's last words are before the change, and what it asks for when it comes is after it: main refuses that until then.
  if (face === 'terminal') showFace(face)
  const answer = getApi().popouts.setFace(face)
  showFace(face)
  answer.then(
    (now) => {
      pending--
      if (now) hear(now)
    },
    () => void pending--
  )
}
