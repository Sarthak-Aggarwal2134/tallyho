// Which page a window gets. Both windows load the same address, and main says which one this is.
import type { ReactNode } from 'react'
import { getApi } from '../api'
import { useUi } from '../store'
import { leaveTerminal } from '../terminal/rest'
import { startWithoutReplies } from '../dashboard/replyStore'
import { noteArrival } from './front'
import { listenForFace } from './face'
import { PageWindow } from './PageWindow'
import { SmallWindow } from './SmallWindow'

/** What stands in the place of the browser's own already: once is enough. */
const ours = new WeakSet<object>()

/**
 * A window of one ticket keeps nothing: what the app remembers in this browser (its columns, sizes, tab and fonts) is the app's own window's, and
 * both would write to the same place. For all that is saved there, whoever saves it. What is written here is there for this window alone and goes
 * with it, as a mark that is taken off has to stay off.
 */
export function keepNothing(storage: Storage = localStorage): void {
  const kind = Object.getPrototypeOf(storage) as Storage
  const { getItem, setItem } = kind
  if (ours.has(setItem)) return
  const own = new WeakMap<Storage, Map<string, string | null>>()
  const of = (its: Storage): Map<string, string | null> => own.get(its) ?? (own.set(its, new Map()), own.get(its)!)
  const instead: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'clear'> & ThisType<Storage> = {
    getItem(key) {
      return of(this).has(key) ? of(this).get(key)! : getItem.call(this, key)
    },
    setItem(key, value) {
      of(this).set(key, String(value))
    },
    removeItem(key) {
      of(this).set(key, null)
    },
    clear() {
      for (const key of [...Object.keys(this), ...of(this).keys()]) of(this).set(key, null)
    }
  }
  ours.add(instead.setItem)
  for (const [name, value] of Object.entries(instead)) Object.defineProperty(kind, name, { configurable: true, writable: true, value })
}

/** Asked once, before the first drawing: the app's page in a small window would be a second app. `app`: the page of the app itself. */
export async function pageFor(app: ReactNode): Promise<ReactNode> {
  // Before the question: a window that comes to the front by itself in the next moment is asked too, and main takes no key from it until
  // its page has answered.
  const { popouts } = getApi()
  popouts.onRest((n, isByItself) => {
    // First: from the moment in which main hears that nobody is in a terminal, it takes presses from here again.
    noteArrival(isByItself)
    leaveTerminal()
    popouts.rested(n)
  })
  const beginWith = listenForFace(popouts)
  const tellCovered = (): void => popouts.covered(document.visibilityState === 'hidden')
  document.addEventListener('visibilitychange', tellCovered)
  tellCovered()
  // Without an answer it is the app's: that one main always knows, and it refuses the others whatever they show.
  const self = await popouts.self().catch(() => ({ is: 'app' }) as const)
  if (self.is === 'app') return app
  if (self.is === 'none') return null
  keepNothing()
  const { ticketId, isOnTop } = self
  if (self.is === 'page') {
    useUi.setState({ selectedId: ticketId, resting: ticketId })
    return <PageWindow ticketId={ticketId} page={self.page} isOnTop={isOnTop} spot={self.spot} />
  }
  const { isChosen, face, to } = self
  beginWith(face)
  // The app's own, read before this page knew what it is.
  startWithoutReplies()
  noteArrival()
  // Nobody is in the terminal of a window that opened by itself.
  useUi.setState({ selectedId: ticketId, resting: isChosen ? null : ticketId })
  return <SmallWindow ticketId={ticketId} isOnTop={isOnTop} to={to} />
}
