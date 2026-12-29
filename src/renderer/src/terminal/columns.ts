// Which tickets stand beside each other, in which order, and how wide: worked out here, kept in the store, drawn by the terminal's area.
import { WATCHER_TICKET_ID } from '@shared/ticket'

/** Claude Code's own screen could not be measured at less (docs/architecture/window.md). */
const MIN_CHARACTERS = 60
/** The 14 px that xterm keeps for its scrollbar, and the space at the sides of a column (styles/columns.css). */
const BESIDE_TEXT = 14 + 18
/** The narrowest column, for characters of this width. xterm rounds a whole line to a pixel, which can make them a little wider. */
export const minColumn = (charWidth: number): number => Math.ceil(MIN_CHARACTERS * charWidth + 0.5) + BESIDE_TEXT
const MAX_COLUMNS = 4
/** What stands beside the columns: the margin at the window's edge, and the sidebar at its narrowest or, hidden, the same margin again. */
const MARGIN = 8
const SIDEBAR = 46 + 220

/** How many columns a window has room for. */
export const columnRoom = (windowWidth: number, least: number, hasSidebar = true): number =>
  Math.min(MAX_COLUMNS, Math.max(1, Math.floor((windowWidth - MARGIN - (hasSidebar ? SIDEBAR : MARGIN)) / least)))

export interface Columns {
  /** The active one, and the only one that the keyboard, the page and the tabs are about. */
  selectedId: string | null
  /** The others, the one first that was active last. Empty while there is only one ticket, and then so is `places`. */
  beside: string[]
  /** All of them from left to right. Nobody's place changes when another one becomes active. */
  places: string[]
  /** The tickets whose terminal is in a window of its own: none of them is a column, and one that is open has its page, as the watcher has. */
  out?: string[]
}

const isTicket = (id: string | null): id is string => id !== null && id !== WATCHER_TICKET_ID
const isColumn = (c: Columns, id: string | null): id is string => isTicket(id) && c.out?.includes(id) !== true
const without = (list: string[], id: string): string[] => list.filter((x) => x !== id)

/** One ticket alone is no column. */
const tidy = (c: Columns): Columns => (c.beside.length > 0 ? c : { selectedId: c.selectedId, beside: [], places: [] })

/** The user opens a ticket: in the column that it has already, or else in the active one. */
export function opened(c: Columns, id: string | null): Columns {
  const { selectedId, beside, places } = c
  if (id === selectedId) return c
  if (beside.length === 0) return { ...c, selectedId: id }
  const others = isColumn(c, selectedId) ? [selectedId, ...beside] : beside
  // The watcher and the empty page are no columns: all of them wait behind.
  if (!isColumn(c, id)) return { selectedId: id, beside: others, places }
  if (others.includes(id)) return tidy({ selectedId: id, beside: without(others, id), places })
  const [gone, ...rest] = others
  return tidy({ selectedId: id, beside: rest, places: places.map((x) => (x === gone ? id : x)) })
}

/**
 * The user opens a ticket beside the active one, which stays the active one. `at`: its place, else to the right of that one. Beyond
 * `room` the one goes that was not active for the longest time.
 */
export function openedBeside(c: Columns, id: string, room: number, at?: number): Columns {
  const { selectedId, beside } = c
  if (!isColumn(c, id) || !isColumn(c, selectedId) || id === selectedId || beside.includes(id) || room < 2) return opened(c, id)
  const others = [id, ...beside].slice(0, room - 1)
  const places = beside.length > 0 ? [...c.places] : [selectedId]
  places.splice(at ?? places.indexOf(selectedId) + 1, 0, id)
  return { selectedId, beside: others, places: places.filter((x) => x === selectedId || others.includes(x)) }
}

/** Of these tickets the ones that would stand beside each other: as many as fit, in this order. Less than two are none. */
export function fitting(c: Pick<Columns, 'out'>, ids: readonly string[], room: number): string[] {
  const all = [...new Set(ids)].filter((id) => isColumn({ selectedId: null, beside: [], places: [], ...c }, id)).slice(0, room)
  return all.length < 2 ? [] : all
}

/** Several are opened at once, in the place of whatever stood there. The first one is the active one. */
export function openedTogether(c: Columns, ids: readonly string[], room: number): Columns {
  const [first, ...beside] = fitting(c, ids, room)
  return first === undefined ? c : { selectedId: first, beside, places: [first, ...beside] }
}

/** A column goes. The one that was active before it takes over. */
export function closed(c: Columns, id: string): Columns {
  const places = without(c.places, id)
  if (id !== c.selectedId) return tidy({ ...c, beside: without(c.beside, id), places })
  const [next = null, ...beside] = c.beside
  return tidy({ selectedId: next, beside, places })
}

/** A ticket's terminal goes into a window of its own: its column closes. The page of the only ticket stays. */
export const wentOut = (c: Columns, id: string): Columns => (c.places.includes(id) ? closed(c, id) : c)

/**
 * The terminal of the ticket at hand is back, while columns wait behind its page: it is one of them from now on, to the right of the one
 * that was active last. Beyond the most there can be the one goes that was not active for the longest time.
 */
export function cameBack(c: Columns, id: string): Columns {
  const [last, ...rest] = c.beside
  if (id !== c.selectedId || last === undefined || c.places.includes(id)) return c
  const { beside, places } = openedBeside({ selectedId: last, beside: rest, places: c.places }, id, MAX_COLUMNS)
  return { selectedId: id, beside: [last, ...without(beside, id)], places }
}

/** Tickets went into others (`homeOf`): their column shows that one, or closes when it is there already, or in a window of its own. */
export function moved(c: Columns, homeOf: (id: string) => string): Columns {
  const selectedId = c.selectedId === null ? null : homeOf(c.selectedId)
  const once = (list: string[]): string[] => [...new Set(list.map(homeOf))].filter((id) => c.out?.includes(id) !== true)
  return tidy({ selectedId, beside: once(c.beside).filter((id) => id !== selectedId), places: once(c.places) })
}

/** The columns that are on screen, from left to right: with too little room the active one and those that were active last. */
export function columnsFor(c: Columns, room: number): string[] {
  const { selectedId, beside, places } = c
  if (room < 2 || beside.length === 0 || !isColumn(c, selectedId)) return []
  const seen = [selectedId, ...beside.slice(0, room - 1)]
  return places.filter((id) => seen.includes(id))
}

/** Where the lines between `count` columns stand, in px. `edges`: shares of the width as the user left them; of another number of columns they say nothing. `least`: the narrowest column. */
export function columnEdges(count: number, edges: readonly number[], width: number, least: number): number[] {
  const shares = edges.length === count - 1 ? edges : Array.from({ length: count - 1 }, (_, i) => (i + 1) / count)
  const at = shares.map((share) => Math.round(share * width))
  for (let i = 0; i < at.length; i++) at[i] = Math.max(at[i]!, (at[i - 1] ?? 0) + least)
  for (let i = at.length - 1; i >= 0; i--) at[i] = Math.min(at[i]!, (at[i + 1] ?? width) - least)
  return at
}

// ---------- kept across starts ----------

const KEY = 'td.columns'
export type SavedColumns = Columns & { edges: number[] }

export function saveColumns({ selectedId, beside, places, edges }: SavedColumns): void {
  try {
    if (beside.length === 0) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, JSON.stringify({ selectedId, beside, places, edges }))
  } catch {
    // Blocked storage: they are just not there after a restart.
  }
}

/** What was saved, of the tickets that are still there (`isShown`). Null without two of them. */
export function readColumns(isShown: (id: string) => boolean): SavedColumns | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Record<string, unknown> | null
    const ids = (list: unknown): string[] => (Array.isArray(list) ? [...new Set(list.filter((id): id is string => typeof id === 'string' && isTicket(id) && isShown(id)))] : [])
    const places = ids(saved?.['places']).slice(0, MAX_COLUMNS)
    if (places.length < 2) return null
    const recent = [...new Set([...ids([saved?.['selectedId']]), ...ids(saved?.['beside']), ...places])].filter((id) => places.includes(id))
    const edges = Array.isArray(saved?.['edges']) ? saved['edges'].filter((x): x is number => typeof x === 'number' && x > 0 && x < 1) : []
    return { selectedId: recent[0]!, beside: recent.slice(1), places, edges }
  } catch {
    return null
  }
}
