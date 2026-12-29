// A press outside the page wants it at a certain tab: at the tests in a column's header, for a plan, in the window of the graph.
import { create } from 'zustand'
import { selectColumnsWait, selectFlipFace, selectIsSplit, selectLayout, useUi, type Tab } from '../store'

/**
 * The ticket whose page is to leave its first tab, until it has. `graph`: what the tab Graph is to show there, its board or one of the two that
 * a window of the graph has.
 */
export const useAskedTab = create<{ id: string | null; graph?: 'board' | 'graph' | undefined }>(() => ({ id: null }))

/** Opens the page of a ticket so that it is seen: over the columns where there are some, turned to it where it shares its place with the terminal, and with no terminal over it in a narrow window. */
export function openPageOf(ticketId: string): void {
  const ui = useUi.getState()
  ui.setView('dashboard')
  ui.select(ticketId)
  ui.setPhoneTerminalOpen(false)
  const now = useUi.getState()
  if (selectIsSplit(now) || selectColumnsWait(now)) ui.setPageOpen(true)
  else if (selectLayout(now) === 'flip' && selectFlipFace(now) === 'terminal') ui.setFlipView('dashboard')
}

/** Opens no page: who calls it does. A page that would stay on its first tab goes to this one too. */
export function askForTab(ticketId: string, tab: Tab, graph?: 'board' | 'graph'): void {
  useAskedTab.setState({ id: ticketId, graph })
  useUi.getState().setTab(tab)
}
