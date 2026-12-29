import { join } from 'node:path'
import { TICKET_ID_PATTERN } from '@shared/ticket'

export class InvalidTicketIdError extends Error {
  constructor(id: string) {
    super(`Invalid ticket id: ${JSON.stringify(id)}`)
    this.name = 'InvalidTicketIdError'
  }
}

/** App data root. Electron is imported lazily so tests that use the store never load Electron. */
export async function appDataRoot(): Promise<string> {
  const { app } = await import('electron')
  return app.getPath('userData')
}

/** The only place ticket paths are built; rejects ids that could escape `<root>/tickets/`. */
export function ticketDir(root: string, id: string): string {
  if (!TICKET_ID_PATTERN.test(id)) throw new InvalidTicketIdError(id)
  return join(root, 'tickets', id)
}
