// A whole drawing for a terminal that was filled from the output so far. A session that only moves its spinner for some minutes has
// nothing else in what is kept, and draws the rest again only when its size changes.
interface Size {
  cols: number
  rows: number
}

export interface Redraw {
  /** A window has asked for the output so far. */
  replayed(): void
  /** A window has told the size of its terminal. A new terminal does so once it stands on screen. */
  told(size: Size): void
  end(): void
}

/**
 * How long the session has the other size. Set back at once, it never sees one: Claude Code 2.1.358 draws nothing then, and all of it for
 * each of the two sizes from 5 ms on (measured at rest). At work it may look only later.
 */
export const OTHER_SIZE_MS = 100
const TRY_AGAIN_MS = 250

/**
 * Asks for the drawing with a size that is one row off, and back. Not at the replay itself: a folded terminal is filled too, and draws
 * nothing useful before it has its size. That comes when it is shown. When it is another one, the session draws all of it by itself.
 */
export function createRedraw(session: {
  size: Size
  resize(size: Size): void
  /** It may begin now: it can wait, and nothing else does. */
  mayBegin(): boolean
  /** A paste is on its way into the session. */
  isPasting(): boolean
}): Redraw {
  let size = session.size
  let isDue = false
  /** It has the other size at the moment. */
  let isOff = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function wait(ms: number, then: () => void): void {
    timer = setTimeout(() => {
      timer = undefined
      then()
    }, ms)
  }
  function stopWaiting(): void {
    clearTimeout(timer)
    timer = undefined
  }
  function begin(): void {
    if (!session.mayBegin()) return wait(TRY_AGAIN_MS, begin)
    isOff = true
    session.resize({ cols: size.cols, rows: size.rows > 1 ? size.rows - 1 : size.rows + 1 })
    wait(OTHER_SIZE_MS, back)
  }
  function back(): void {
    if (session.isPasting()) return wait(TRY_AGAIN_MS, back)
    isOff = false
    session.resize(size)
  }

  return {
    replayed: () => void (isDue = true),
    told(next) {
      const isNew = next.cols !== size.cols || next.rows !== size.rows
      size = next
      if (isNew) {
        stopWaiting()
        isDue = isOff = false
      }
      // Told again while it has the other size, it would be back too soon.
      if (!isOff) session.resize(size)
      // One that is under way serves this replay too: its last drawing is still to come.
      if (isDue && timer === undefined) begin()
      isDue = false
    },
    end: stopWaiting
  }
}
