// Where somebody is on the board of a ticket, for the press that opens it in its own window: that begins there. For as long as this window lives.
import type { BoardSpot } from '@shared/ipc'

const spots = new Map<string, BoardSpot>()
export const keepSpot = (ticketId: string, spot: BoardSpot | undefined): void => void (spot ? spots.set(ticketId, spot) : spots.delete(ticketId))
export const spotOf = (ticketId: string): BoardSpot | undefined => spots.get(ticketId)
