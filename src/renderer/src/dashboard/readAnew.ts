// What a window has read of a ticket for its page, once, or was told by a press there. When the page goes to another window it is forgotten here:
// main tells the window without the page nothing of it, and in the other one something else can be read or pressed. So it is read anew when the
// page is back. What a tab reads each time it opens needs nothing, nor what main tells every window. What it tells the app and the window with the
// page, such as the tickets that change one file, is forgotten in that window alone: the list of the app goes on showing it.
import { forgetMemory } from '../memory/memoryStore'
import { isOwnWindow } from '../popout/ownWindow'
import { forgetSame } from '../same/sameStore'
import { useUi } from '../store'
import { forgetPull } from './changes/pullStore'
import { forgetStatus } from './JiraStatus'
import { forgetChoice } from './ModelChoice'

export function forgetRead(ticketId: string): void {
  for (const forget of [forgetMemory, forgetPull, forgetStatus, forgetChoice]) forget(ticketId)
  if (isOwnWindow()) forgetSame(ticketId)
}

/** In the app: of each ticket that goes out as a whole. */
export const forgetWhenOut = (): (() => void) =>
  useUi.subscribe(({ whole }, { whole: before }) => {
    if (whole !== before) for (const id of whole) if (!before.includes(id)) forgetRead(id)
  })
