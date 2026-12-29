// Which window this page is in: the app's, or a small one, and what that shows. Every window has modules of its own, so this is asked where no
// component is, too. It imports nothing: the store and the widths (shell/usePhone.ts) ask it.
import { create } from 'zustand'
import type { Face } from '@shared/ipc'

export const ownWindow = create<{ face: 'app' | Face }>(() => ({ face: 'app' }))
/** A window of one ticket. It has none of the app's layouts, is never a phone however narrow it is, and has no terminal but its own. */
export const isOwnWindow = (): boolean => ownWindow.getState().face !== 'app'
/** All of the ticket is here, and its page nowhere else. */
export const useIsWholeTicket = (): boolean => ownWindow((s) => s.face === 'ticket')
