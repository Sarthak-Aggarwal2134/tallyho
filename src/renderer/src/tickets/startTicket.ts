// The window's one way to start or resume a ticket. The dialog that asked is closed by then, so whatever goes wrong is
// kept with the ticket (`startProblem`), where its terminal area shows it.
import { FOLDER_GONE, HALF_MADE, START_CANCELLED, type StartOptions, type StartProblem } from '@shared/ipc'
import type { FolderLook } from '@shared/restore'
import type { Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { cameByItself } from '../popout/front'
import { isPhone } from '../shell/usePhone'
import { paneAt } from '../terminal/presses'
import { selectLayout, selectRunning, useUi } from '../store'

/** What main finds of a folder that is gone. Undefined when it cannot say: then the reason alone is shown. */
const lookAtFolder = async (ticketId: string): Promise<FolderLook | undefined> => {
  try {
    return await getApi().tickets.lookAtFolder(ticketId)
  } catch {
    return undefined
  }
}

/** The terminal takes the place of the page, or lies over it: in Flip, and in a narrow window. */
export const terminalHidesPage = (): boolean => isPhone() || selectLayout(useUi.getState()) === 'flip'

/**
 * `call` gives a folder instead of the ticket when nothing was made. True when Claude Code was started. `keepsPage`: the page has words
 * about it, so the terminal comes only where both can be seen, or when it has the reason why nothing was started. `goesOut`: once it runs
 * its terminal goes into a window of its own, and the reason why it does not run keeps that for the next try.
 */
async function run(ticketId: string, call: () => Promise<Ticket | { folder: FolderLook }>, { options, keepsPage = false, goesOut = false }: { options?: StartOptions; keepsPage?: boolean; goesOut?: boolean } = {}): Promise<boolean> {
  // That press was for the window that stood in front of this one.
  if (cameByItself()) return false
  const ui = useUi.getState()
  const wasDone = ui.tickets[ticketId]?.done
  // The terminal shows "Starting Claude Code" from now, through the worktree and setup, until Claude Code writes (Ruling P20).
  ui.markStarting(ticketId)
  const kept = goesOut ? { goesOut: true as const } : {}
  const pressed = document.activeElement
  /** All of the ticket went into its own window meanwhile: main has told that one, which says it with what can be done. */
  const fail = (problem: StartProblem): void => (useUi.getState().whole.includes(ticketId) ? ui.clearStarting(ticketId) : ui.setStartProblem(ticketId, { ...problem, ...kept }))
  const staysOnPage = keepsPage && terminalHidesPage()
  if (!staysOnPage) ui.showTerminal(ticketId)
  try {
    const result = await call()
    if ('folder' in result) fail({ message: FOLDER_GONE, folder: result.folder })
    else {
      ui.upsertTicket(result)
      if (goesOut) void goOut(ticketId, pressed)
      return true
    }
  } catch (err) {
    const message = errorMessage(err)
    // Marked done meanwhile: the person ended it, so there is nothing to tell.
    if (message === START_CANCELLED) {
      ui.clearStarting(ticketId)
      return false
    }
    const folder = !options && [FOLDER_GONE, HALF_MADE].some((words) => message.startsWith(words)) ? await lookAtFolder(ticketId) : undefined
    if (folder && !wasDone && useUi.getState().tickets[ticketId]?.done) ui.clearStarting(ticketId)
    else fail({ message, ...(options && { options }), ...(folder && { folder }) })
  }
  const now = useUi.getState()
  if (staysOnPage && ticketId in now.startProblem && now.selectedId === ticketId) now.showTerminal()
  return false
}

/**
 * The session runs: its terminal goes into its own window once Claude Code has its prompt. What it asks before that, such as whether to
 * trust the folder, is asked here, and here is the terminal that answers its first questions about terminals. That can take minutes, so
 * the window gets the keyboard only when that is still in this terminal, or where it was at the press. Taken out by hand meanwhile, it has
 * been where this press wanted it: back again since, it stays.
 */
async function goOut(ticketId: string, pressed: Element | null): Promise<void> {
  const { terminal, popouts } = getApi()
  let wasOut = false
  const off = useUi.subscribe((s) => void (wasOut ||= s.out.includes(ticketId)))
  const isUp = await terminal.whenUp(ticketId).catch(() => false)
  off()
  if (!isUp || wasOut) return
  const { selectedId, resting } = useUi.getState()
  const at = document.activeElement
  const isHere = at === null || at === document.body || at === pressed || paneAt(at) === ticketId
  await popouts.open(ticketId, { isChosen: isHere && selectedId === ticketId && resting !== ticketId }).catch(() => undefined)
}

/** Asked for in the ticket's own window, which has no room for the answer: what became of its folder, and what can be done. */
export async function askAboutFolder(ticketId: string): Promise<void> {
  const folder = await lookAtFolder(ticketId)
  const ui = useUi.getState()
  if (selectRunning(ui, ticketId) !== true) ui.setStartProblem(ticketId, { message: FOLDER_GONE, ...(folder && { folder }) })
}

export const startTicket = (ticketId: string, options: StartOptions): Promise<boolean> => run(ticketId, () => getApi().tickets.start(ticketId, options), { options })

export const resumeTicket = (ticketId: string, o: { keepsPage?: boolean; goesOut?: boolean } = {}): Promise<boolean> => run(ticketId, () => getApi().tickets.resume(ticketId), o)

/** Makes the folder again as the panel said, then resumes. When main finds anything else than what was shown, the panel says that. */
export const restoreFolder = (ticketId: string, seal: string, o: { goesOut?: boolean } = {}): Promise<boolean> =>
  run(
    ticketId,
    async () => {
      const result = await getApi().tickets.restore(ticketId, seal)
      return result.ok ? result.ticket : { folder: result.folder }
    },
    o
  )
