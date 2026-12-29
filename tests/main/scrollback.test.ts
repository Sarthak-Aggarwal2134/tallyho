import { Terminal } from '@xterm/xterm'
import { describe, expect, it, vi } from 'vitest'
import { holdBackPartial } from '../../src/main/sessions/pasteGate'
import { createScrollback } from '../../src/main/sessions/scrollback'
import { seeded } from '../shared/random'

// Called once for each cut, so the cuts can be counted.
vi.mock('../../src/main/sessions/pasteGate', async (real) => {
  const gate = await real<typeof import('../../src/main/sessions/pasteGate')>()
  return { ...gate, holdBackPartial: vi.fn(gate.holdBackPartial) }
})

const LIMIT = 1000
/** Enough output to push everything before it out of the buffer. */
const FILL = 'work '.repeat(LIMIT / 5)

function after(...chunks: string[]): string {
  const s = createScrollback(LIMIT)
  for (const c of chunks) s.add(c)
  return s.text()
}

/** The state a new terminal is in once it has read `text`. */
async function shownBy(text: string): Promise<{ paste: boolean; mouse: string; arrows: boolean; focus: boolean; screen: string }> {
  const term = new Terminal({ cols: 80, rows: 24 })
  await new Promise<void>((done) => term.write(text, done))
  const { bracketedPasteMode, mouseTrackingMode, applicationCursorKeysMode, sendFocusMode } = term.modes
  return { paste: bracketedPasteMode, mouse: mouseTrackingMode, arrows: applicationCursorKeysMode, focus: sendFocusMode, screen: term.buffer.active.type }
}

describe('scrollback', () => {
  it('is the output as it came while it fits', () => {
    expect(after('\x1b[?2004h> ', 'hi\r\n')).toBe('\x1b[?2004h> hi\r\n')
  })

  it('keeps the end of a longer output, and nothing in front of it when no mode was on', () => {
    expect(after('start', FILL)).toBe(FILL)
    expect(after('\x1b[?2004h\x1b[?25l\x1b[31m', '\x1b[?2004l\x1b[?25h', FILL)).toBe(FILL)
  })

  it('starts with the modes that were on in the part that was cut off', async () => {
    const text = after('\x1b[?1049h\x1b[?1h\x1b[?25l', '\x1b[?1000h\x1b[?1002h\x1b[?1006;1004;2004h', FILL)
    expect(text.endsWith(FILL)).toBe(true)
    expect(text.slice(0, -FILL.length).match(/\d+[hl]/g)?.sort()).toEqual(['1002h', '1004h', '1006h', '1049h', '1h', '2004h', '25l'])
    expect(await shownBy(text)).toEqual({ paste: true, mouse: 'drag', arrows: true, focus: true, screen: 'alternate' })
  })

  it.each([
    ['the last mouse mode is the one in use', '\x1b[?1003h\x1b[?1000h', 'vt200'],
    ['turning any of them off turns mouse reports off', '\x1b[?1000h\x1b[?1003h\x1b[?1000l', 'none']
  ])('%s, as in the terminal itself', async (_n, sent, mouse) => {
    expect((await shownBy(sent)).mouse).toBe(mouse)
    expect((await shownBy(after(sent, FILL))).mouse).toBe(mouse)
  })

  it.each([
    ['a full reset', '\x1bc', { paste: false, mouse: 'none', arrows: false, focus: false, screen: 'normal' }],
    ['a soft reset', '\x1b[!p', { paste: false, mouse: 'any', arrows: false, focus: false, screen: 'alternate' }]
  ])('%s turns off what it turns off in the terminal', async (_n, reset, state) => {
    const sent = `\x1b[?1049h\x1b[?1h\x1b[?25l\x1b[?1003h\x1b[?1004h\x1b[?2004h${reset}`
    expect(await shownBy(sent)).toEqual(state)
    const text = after(sent, FILL)
    expect(await shownBy(text)).toEqual(state)
    expect(text).not.toContain('?25l')
  })

  it('a mode that is still in the kept part follows it: the cut-off state comes first', async () => {
    expect((await shownBy(after('\x1b[?2004h', FILL.slice(0, 900), `\x1b[?2004l${'x'.repeat(200)}`))).paste).toBe(false)
  })

  it('never cuts a mode change in two', async () => {
    const change = '\x1b[?2004h'
    for (let kept = 1; kept < change.length; kept++) {
      const text = after(change + 'x'.repeat(LIMIT - kept))
      expect(await shownBy(text)).toMatchObject({ paste: true })
      expect(text.replace(change, '')).toBe('x'.repeat(LIMIT - kept))
    }
  })

  it('is not cut for each piece of output, only when a quarter too much has come', () => {
    const s = createScrollback(LIMIT)
    vi.mocked(holdBackPartial).mockClear()
    for (let i = 0; i < 1000; i++) s.add('0123456789')
    // 10,000 characters: the first cut after 1,250 and then one for every 250.
    expect(vi.mocked(holdBackPartial).mock.calls.length).toBeLessThanOrEqual(10_000 / (LIMIT / 4))
    expect(s.text()).toHaveLength(LIMIT)
  })

  it('is the same however the output comes in pieces, and however often it is read meanwhile', () => {
    const random = seeded(7)
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
    const parts = ['word ', '\x1b[?2004h', '\x1b[?2004l', '\x1b[?1049h', '\x1b[?25l', '\x1b[?25h', '\x1b[?1000;1006h', '\x1b[?1000l', '\x1b[38;5;174m', '\x1b]0;a title\x07', '\x1b[!p', '\x1bc', '\r\n']
    for (let run = 0; run < 300; run++) {
      const output = Array.from({ length: 50 + Math.floor(random() * 500) }, () => pick(parts)).join('')
      const [whole, inPieces, isRead, eachCut] = [createScrollback(LIMIT), createScrollback(LIMIT), createScrollback(LIMIT), createScrollback(LIMIT)]
      whole.add(output)
      for (let at = 0; at < output.length; ) {
        const chunk = output.slice(at, (at += 1 + Math.floor(random() * 40)))
        for (const s of [inPieces, isRead, eachCut]) s.add(chunk)
        if (random() < 0.1) isRead.text()
        // As it was before: cut to the limit with each piece.
        eachCut.text()
      }
      const text = eachCut.text()
      expect([whole.text(), inPieces.text(), isRead.text()], `run ${run}`).toEqual([text, text, text])
      expect(inPieces.text(), 'read twice').toBe(text)
    }
  })
})
