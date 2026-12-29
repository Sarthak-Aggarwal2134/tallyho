// A page in a window of its own changes nothing and types nothing (docs/architecture/windows.md): what would type into a session's terminal, start
// something, build or save leads to the app there.
import { createContext, useContext } from 'react'
import type { AppPart } from '@shared/ipc'
import { getApi } from '../api'

/** True in such a window. Main refuses the calls all the same (gate.ts). */
export const OnlyReads = createContext(false)

/** In such a window: the way to the ticket's page in the app, at a certain part of it. Undefined in the app itself. */
export function useLeadsToApp(): ((part: AppPart) => void) | undefined {
  return useContext(OnlyReads) ? leadToApp : undefined
}
const leadToApp = (part: AppPart): void => getApi().popouts.openPage(part)
