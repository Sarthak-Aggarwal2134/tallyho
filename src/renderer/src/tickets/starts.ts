// A Start or Resume that was pressed in another window, and is on its way when the ticket's page comes here, or began while it is here.
import type { TdApi } from '@shared/ipc'
import { useUi } from '../store'

/** `own`: in the window of one ticket. */
export function listenForStarts({ tickets }: Pick<TdApi, 'tickets'>, own?: string): () => void {
  const heard = new Set<string>()
  const put = (id: string, since: number | null): void => {
    if (own !== undefined && id !== own) return
    if (since === null) useUi.getState().clearStarting(id)
    else if (!(id in useUi.getState().startingSince)) useUi.getState().markStarting(id, since)
  }
  const off = tickets.onStarting((id, since) => {
    heard.add(id)
    put(id, since)
  })
  // What was told meanwhile is newer.
  tickets.starting().then((all) => Object.entries(all).forEach(([id, since]) => heard.has(id) || put(id, since)), () => undefined)
  return off
}
