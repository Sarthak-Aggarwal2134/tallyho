// Where a small window stands when it changes between its ticket's terminal and all of the ticket, which have a size each.
export interface Size {
  width: number
  height: number
}
export interface Box extends Size {
  x: number
  y: number
}

/** `area`: of the screen that it is on. It keeps its upper left corner as far as it is on that screen as a whole then. */
export function boundsFor(now: Box, size: Size, min: Size, area: Box): Box {
  const width = Math.min(Math.max(size.width, min.width), Math.max(area.width, min.width))
  const height = Math.min(Math.max(size.height, min.height), Math.max(area.height, min.height))
  const within = (at: number, from: number, room: number, own: number): number => Math.max(from, Math.min(at, from + room - own))
  return { x: within(now.x, area.x, area.width, width), y: within(now.y, area.y, area.height, height), width, height }
}
