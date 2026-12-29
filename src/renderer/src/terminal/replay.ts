/**
 * Joins a scrollback snapshot with live output without duplicating or losing anything.
 * Every chunk has a seq; the snapshot says which seq it already contains.
 */
export interface Replay {
  /** Live output. Held back until the snapshot arrives; chunks the snapshot contains are dropped. */
  push(data: string, seq: number): void
  snapshot(text: string, seq: number): void
  /** The snapshot could not be fetched: show whatever arrived. */
  fail(): void
}

/** `fill`: takes the snapshot, where that is not to be drawn as what comes live. */
export function createReplay(write: (data: string) => void, fill = write): Replay {
  let ready = false
  let last = -1
  let pending: Array<{ data: string; seq: number }> = []

  function open(floor: number): void {
    ready = true
    last = floor
    const held = pending
    pending = []
    for (const c of held) if (c.seq > last) write(c.data)
  }

  return {
    push(data, seq) {
      if (!ready) pending.push({ data, seq })
      else if (seq > last) write(data)
    },
    snapshot(text, seq) {
      if (ready) return
      if (text) fill(text)
      open(seq)
    },
    fail() {
      if (!ready) open(-1)
    }
  }
}
