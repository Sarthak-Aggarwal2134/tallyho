import { describe, expect, it } from 'vitest'
import { inPieces } from '../../src/renderer/src/terminal/inPieces'

describe('inPieces', () => {
  it('is the text itself while it fits, up to the last character', () => {
    expect(inPieces('', 4)).toEqual([''])
    expect(inPieces('abcd', 4)).toEqual(['abcd'])
  })

  it('cuts a longer text, in order', () => {
    expect(inPieces('abcdefghi', 4)).toEqual(['abcd', 'efgh', 'i'])
    expect(inPieces('abcdefgh', 4)).toEqual(['abcd', 'efgh'])
  })

  it('never cuts a surrogate pair in two', () => {
    expect(inPieces('abc😀de', 4)).toEqual(['abc', '😀de'])
    expect(inPieces('ab😀cde', 4)).toEqual(['ab😀', 'cde'])
    expect(inPieces('😀'.repeat(5), 3)).toEqual(['😀', '😀', '😀', '😀', '😀'])
    // Half a pair on its own is passed on where it is.
    expect(inPieces('abc\ud83dxyz', 4)).toEqual(['abc\ud83d', 'xyz'])
  })
})
