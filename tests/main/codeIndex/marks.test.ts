import { describe, expect, it } from 'vitest'
import { marksIn, marksOf, mayHave } from '../../../src/main/codeIndex/marks'
import { seeded } from '../../shared/random'

const has = (text: string, word: string): boolean => mayHave(word)(marksOf(text))

describe('the words of a text as numbers', () => {
  it('has each word, whatever stands around it, and with other capitals', () => {
    const text = 'const größe = “send”(a.run_all)\nLONELY$x 名前()\n<my-button>'
    for (const word of ['const', 'größe', 'GRÖSSE'.replace('SS', 'ß'), 'send', 'run_all', 'lonely', 'x', '名前', 'my-button', 'button']) expect(has(text, word), word).toBe(true)
    for (const word of ['run', 'all', 'sen', 'ends', 'my_button', 'my-buttons', '前']) expect(has(text, word), word).toBe(false)
  })

  it('a word after a \\ is known with its first letter and without it', () => {
    expect([has('"a\\nlonely()"', 'lonely'), has('"a\\nlonely()"', 'nlonely'), has('C:\\temp\\run', 'temp'), has('C:\\temp\\run', 'run'), has('"\\u00e9tat"', 'tat')]).toEqual([true, true, true, true, false])
  })

  it('never says no to a word that a search would find', () => {
    const random = seeded(3)
    const signs = 'abAB_1 .-"\\ntß…名\n(){'
    for (let round = 0; round < 300; round++) {
      const text = Array.from({ length: 60 }, () => signs[Math.floor(random() * signs.length)]).join('')
      const marks = marksOf(text)
      for (const [word] of text.matchAll(/[\p{L}\p{N}_]+/gu)) {
        expect(mayHave(word)(marks), JSON.stringify([text, word])).toBe(true)
        expect(mayHave(word.toUpperCase().replaceAll('SS', 'ß'))(marks)).toBe(true)
      }
      for (const [, word] of text.matchAll(/\\[a-z]([\p{L}\p{N}_]+)/gu)) expect(mayHave(word!)(marks), JSON.stringify([text, word])).toBe(true)
    }
  })
})

describe('a file that is not read for the index', () => {
  it('has marks all the same, so that it is not opened for each question', () => {
    const wasm = marksIn(Buffer.concat([Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]), Buffer.from('send'), Buffer.from([0, 0xff]), Buffer.from('close')]))
    expect(['send', 'close', 'open'].map((word) => mayHave(word)(wasm))).toEqual([true, true, false])
  })
  it.each([
    ['a PNG', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
    ['a JPEG', [0xff, 0xd8, 0xff, 0xe0]],
    ['a gzip', [0x1f, 0x8b, 8, 0]]
  ])('%s holds no word', (_, start) => expect(marksIn(Buffer.concat([Buffer.from(start), Buffer.from(' send ')]))).toHaveLength(0))
})
