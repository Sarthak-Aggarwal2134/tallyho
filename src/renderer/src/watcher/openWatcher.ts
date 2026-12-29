import { WATCHER_TICKET_ID } from '@shared/ticket'
import { useUi } from '../store'

/** Shows the Watcher panel, from wherever. */
export function openWatcher(): void {
  const { setView, setFlipView, select } = useUi.getState()
  setView('dashboard')
  // In Flip, the watcher is on the dashboard face: it has no terminal.
  setFlipView('dashboard')
  select(WATCHER_TICKET_ID)
}
