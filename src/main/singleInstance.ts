// One copy of the app per data folder: two would each run a watcher and write over each other's settings and tickets, for
// the ordered writes hold within one process only.
import { APP_NAME } from './identity'

/** The parts of Electron's `app` that the lock touches. */
export interface LockableApp {
  /** False when another copy has the lock for this `userData` folder; that copy then gets 'second-instance'. */
  requestSingleInstanceLock(): boolean
  on(event: 'second-instance', listener: () => void): unknown
  quit(): void
}

/**
 * True for the first copy, which comes to the front (`showWindow`) when another is opened. False for that other copy: it
 * is quitting, and must open nothing in the data folder. Electron ties the lock to `userData`, so ask only after that is
 * set: a test run's throwaway folder then never meets a running app.
 */
export function takeSingleInstanceLock(app: LockableApp, showWindow: () => void): boolean {
  if (!app.requestSingleInstanceLock()) {
    // For a start from a terminal, which would otherwise end without a word.
    console.log(`${APP_NAME} is already open; its window was brought to the front.`)
    app.quit()
    return false
  }
  app.on('second-instance', showWindow)
  return true
}
