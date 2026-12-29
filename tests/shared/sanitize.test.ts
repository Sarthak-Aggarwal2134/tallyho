import { describe, expect, it } from 'vitest'
import { hasUnseen, plainLine, plainParagraphs, plainText, seenName, seenPieces, stripHidden } from '@shared/sanitize'

describe('stripHidden', () => {
  it('drops bidi overrides, isolates and tag characters', () => {
    expect(stripHidden('a\u202Eb\u2066c\u{E0041}d')).toBe('abcd')
  })
})

describe('what leaves nothing on screen', () => {
  it('is said also behind a digit, which Unicode calls an emoji', () => {
    for (const s of ['report1\u200D.txt', 'rm 2\uFE0F', '#\uFE0E', 'a\u200Db', 'x\u2800', '\u202Eabc']) expect(hasUnseen(s), JSON.stringify(s)).toBe(true)
    for (const s of ['1\uFE0F\u20E3', '\u{1F469}\u200D\u{1F4BB}', '\u2764\uFE0F', '\u{1F44B}\u{1F3FD}', 'a 1 # *\n\t']) expect(hasUnseen(s), JSON.stringify(s)).toBe(false)
  })

  it('has a sign in its place, and nothing else is changed', () => {
    expect(seenPieces('ls\u202E \r\n\u200Bend')).toEqual([
      { text: 'ls', isSign: false },
      { text: '\u27E8U+202E\u27E9', isSign: true },
      { text: ' ', isSign: false },
      { text: '\u27E8U+000D\u27E9', isSign: true },
      { text: '\n', isSign: false },
      { text: '\u27E8U+200B\u27E9', isSign: true },
      { text: 'end', isSign: false }
    ])
    // Blanks that look like a plain one, but are none for a shell.
    for (const c of ['\u00A0', '\u2003', '\u202F', '\u3000']) expect(seenPieces(`a${c}b`).map((p) => p.isSign), JSON.stringify(c)).toEqual([false, true, false])
    // In the words of a plan they are typography.
    expect(hasUnseen('10\u00A0%')).toBe(false)
    expect(seenName('a\u00A0b\nc')).toBe('a\u27E8U+00A0\u27E9b\u27E8U+000A\u27E9c')
    expect([seenPieces(''), seenPieces('plain')]).toEqual([[], [{ text: 'plain', isSign: false }]])
  })
})

describe('plainText', () => {
  it('drops the Arabic letter mark, zero-width characters, BOM and the left/right marks', () => {
    expect(plainText('a\u061Cb\u200Bc\u200Cd\u200De\u2060f\uFEFFg\u200Eh\u200Fi')).toBe('abcdefghi')
  })

  it('turns a bare CR, VT, FF, NEL and line or paragraph separators into a space, never joining words', () => {
    expect(plainText('one\rtwo\vthree\ffour\u0085five\u2028six\u2029seven\tend')).toBe('one two three four five six seven end')
  })

  it('drops other control characters, collapses whitespace and trims', () => {
    expect(plainText('  a\u0007b \n\n c\u007F  ')).toBe('ab c')
  })
})

describe('plainLine', () => {
  it('keeps the spaces that hold a line in its place, and nothing that acts on a terminal', () => {
    expect(plainLine('   a  b\t c  ')).toBe('   a  b  c')
    expect(plainLine('a\r\nb\rc\u2028d')).toBe('a b c d')
    expect(plainLine('\x1b[31mred\u009b0m\x07\u202E.')).toBe('[31mred0m.')
  })
})

describe('plainParagraphs', () => {
  it('keeps line breaks (CR, CRLF, VT, FF become one) and drops invisible characters', () => {
    expect(plainParagraphs('a\r\nb\rc\vd\fe\u200Bf\u202Eg\u0007h')).toBe('a\nb\nc\nd\nefgh')
  })
})
