// Which press on "Mark done" has marked which ticket, while the app runs: "Undo" and "Reopen" open what one press had marked, also when a file could
// not be written on the way there or back (docs/architecture/joined.md). It goes by the ticket and not by its row, as rows are joined and separated.
import type { Ticket } from '@shared/ticket'

interface Press {
  n: number
  /** All that stood in the row then, done ones too. */
  saw: Set<string>
  /** Everything was written. Until then, and after an Undo that failed at one of them, the next press goes on with this one. */
  isOver: boolean
}

export interface Presses {
  /**
   * Before the first of `marks` is written. `parts`: all of the row, the lead first. Gives the tickets whose mark is of this press, those of the
   * one that it goes on with among them, and what is to be called once all of it is written.
   */
  begin(parts: readonly Ticket[], marks: readonly Ticket[]): { its: string[]; over(): void }
  /**
   * The done ones of the row that are to be open again. `named`: the ticket at whose line "Undo" was pressed: what its press has marked. Without it
   * what the last press has marked, and what was joined to the row since. A done row of which nobody knows any press is opened whole.
   */
  toOpen(parts: readonly Ticket[], named?: string): Ticket[]
  /** The ticket, and those that the same press has marked. */
  sameAs(ticketId: string): string[]
  /** The ticket right before the press that has marked it. */
  before(ticketId: string): Ticket | undefined
  /** It is really open again. */
  opened(ticketId: string): void
  /** It could not be opened: the next "Mark done" goes on with the press that had marked it. */
  notOpened(ticketId: string): void
}

export function createPresses(): Presses {
  const marks = new Map<string, { press: Press; before: Ticket }>()
  let count = 0
  const pressOf = (t: Ticket): Press | undefined => (t.done ? marks.get(t.id)?.press : undefined)
  const latest = (all: ReadonlyArray<Press | undefined>): Press | undefined => all.reduce((max, p) => (p && (!max || p.n > max.n) ? p : max), undefined)

  return {
    begin(parts, its) {
      const goesOn = parts.map(pressOf).filter((p) => p !== undefined && !p.isOver)
      const press: Press = { n: ++count, saw: new Set(parts.map((t) => t.id)), isOver: false }
      for (const t of parts) {
        const known = marks.get(t.id)
        if (its.includes(t)) marks.set(t.id, { press, before: t })
        else if (known && goesOn.includes(pressOf(t))) known.press = press
      }
      return { its: parts.filter((t) => marks.get(t.id)?.press === press).map((t) => t.id), over: () => void (press.isOver = true) }
    },
    toOpen(parts, named) {
      const done = parts.filter((t) => t.done)
      const its = done.find((t) => t.id === named)
      const own = its && pressOf(its)
      const press = own ?? latest(done.map(pressOf))
      if (!press) return done.length === parts.length ? done : []
      return done.filter((t) => pressOf(t) === press || (named === undefined && !press.saw.has(t.id)))
    },
    sameAs(id) {
      const press = marks.get(id)?.press
      return press ? [...marks].flatMap(([its, m]) => (m.press === press ? [its] : [])) : [id]
    },
    before: (id) => marks.get(id)?.before,
    opened: (id) => void marks.delete(id),
    notOpened(id) {
      const its = marks.get(id)
      if (its) its.press.isOver = false
    }
  }
}
