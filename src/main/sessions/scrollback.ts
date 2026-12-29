// The end of a session's output, for a terminal that opens or reloads. What Claude Code switched on when it started is
// long cut off by then, so the text begins with it again: without bracketed paste a pasted block is sent line by line.
import { holdBackPartial } from './pasteGate'

export interface Scrollback {
  /** Every chunk of terminal output, in order. */
  add(chunk: string): void
  text(): string
  /** Its session has ended, and these lines stood on its second screen: that is left then, and they come after all the rest. */
  leave(lines: readonly string[]): void
}

const SCROLLBACK_BYTES = 200 * 1024

/** The modes that are followed: cursor keys, the cursor, mouse and focus reports, the alternate screen and bracketed paste. */
const FOLLOWED = new Set(['1', '25', '1000', '1001', '1002', '1003', '1004', '1005', '1006', '1049', '2004'])
/** One setting in the terminal: the last one on is in use, and any of them off means none. */
const MOUSE = new Set(['1000', '1002', '1003'])
/** What a soft reset puts back, in xterm. */
const SOFT_RESET = ['1', '25', '1004', '2004']
/** Back to the first screen, and what an ended session left switched on is off: the wheel scrolls, and the cursor shows. */
const LEAVE = '\x1b[?1049l\x1b[!p\x1b[?1003l\r\n'

/** The DEC private modes that are not as a new terminal has them. */
function createModes() {
  const changed = new Map<string, string>()
  return {
    follow(output: string): void {
      for (const m of output.matchAll(/\x1bc|\x1b\[!p|\x1b\[\?([0-9;]*)([hl])/g)) {
        if (m[0] === '\x1bc') changed.clear()
        else if (m[0] === '\x1b[!p') for (const mode of SOFT_RESET) changed.delete(mode)
        else {
          // Also one of several modes (`ESC[?1004;2004h`).
          for (const mode of (m[1] ?? '').split(';')) {
            if (!FOLLOWED.has(mode)) continue
            const setting = MOUSE.has(mode) ? 'mouse' : mode
            // Everything is off in a new terminal but the cursor, which shows.
            if (m[2] === (mode === '25' ? 'l' : 'h')) changed.set(setting, `\x1b[?${mode}${m[2]}`)
            else changed.delete(setting)
          }
        }
      }
    },
    has: (mode: string): boolean => changed.has(mode),
    restore: (): string => [...changed.values()].join('')
  }
}

export function createScrollback(limit = SCROLLBACK_BYTES): Scrollback {
  const modes = createModes()
  let kept = ''
  let left: readonly string[] | undefined
  function cut(): void {
    if (kept.length <= limit) return
    // An escape sequence that the cut would fall into stays whole.
    const { complete } = holdBackPartial(kept.slice(0, -limit))
    modes.follow(complete)
    kept = kept.slice(complete.length)
  }
  return {
    add(chunk) {
      kept += chunk
      // A cut copies all that is kept, so not for each of the many small pieces.
      if (kept.length > limit * 1.25) cut()
    },
    text() {
      cut()
      return modes.restore() + kept + (left ? LEAVE + left.join('\r\n') : '')
    },
    leave(lines) {
      const now = createModes()
      now.follow(modes.restore() + kept)
      // In the first screen all that there was is in what is kept.
      if (now.has('1049')) left = lines
    }
  }
}
