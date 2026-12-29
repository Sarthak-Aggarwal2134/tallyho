// Which words a text has, each as a number: some two kilobytes a file. With them a word is looked for in a few files, and not in all.
import { utf8Of } from './decode'

/** Letters and digits beyond ASCII, as they come. */
const others = new Map<number, boolean>()
const isOther = (code: number): boolean => {
  let known = others.get(code)
  // Half of a sign that takes two: rare, and taken for a letter.
  if (known === undefined) others.set(code, (known = (code >= 0xd800 && code < 0xe000) || /[\p{L}\p{N}]/u.test(String.fromCharCode(code))))
  return known
}
/** By its code: the small letter of an ASCII letter, a digit or `_`, or 0. */
const PLAIN = Uint8Array.from({ length: 128 }, (_, code) => (/[\w]/.test(String.fromCharCode(code)) ? String.fromCharCode(code).toLowerCase().charCodeAt(0) : 0))
const START = 0x811c9dc5
const add = (hash: number, code: number): number => Math.imul(hash ^ code, 0x01000193)

let found = new Uint32Array(1 << 14)

/** Capitals do not count. After a `\` a word is known with the next letter and without it: `"\nsend()"`. */
export function marksOf(text: string): Uint32Array {
  let count = 0
  const put = (hash: number): void => {
    if (count === found.length) {
      const more = new Uint32Array(found.length * 2)
      more.set(found)
      found = more
    }
    found[count++] = hash >>> 0
  }
  let [hash, length, late, lateLength] = [START, 0, START, -1]
  for (let i = 0; i <= text.length; i++) {
    const c = i < text.length ? text.charCodeAt(i) : 0
    const letter = c < 128 ? PLAIN[c]! : isOther(c) ? String.fromCharCode(c).toLowerCase().charCodeAt(0) : 0
    if (letter !== 0) {
      hash = add(hash, letter)
      // The first letter after a `\` is left out of the second one.
      if (lateLength >= 0 && lateLength++ > 0) late = add(late, letter)
      length++
      continue
    }
    if (length > 0) put(hash)
    if (lateLength > 1) put(late)
    hash = late = START
    length = 0
    lateLength = c === 92 ? 0 : -1
  }
  const sorted = found.slice(0, count).sort()
  let last = 0
  for (let i = 0; i < sorted.length; i++) if (i === 0 || sorted[i] !== sorted[i - 1]) sorted[last++] = sorted[i]!
  return sorted.slice(0, last)
}

/** How pictures, sounds, fonts and archives begin: what they hold is packed, and no word can be found in it. */
const PACKED = /^(?:\x89PNG|\xff\xd8\xff|GIF8|RIFF|wOF[F2]|PK\x03\x04|\x1f\x8b|%PDF|\0\0\x01\0|.{4}ftyp|\0\x01\0\0)/s

/** The same of a file as it lies there. */
export const marksIn = (bytes: Uint8Array): Uint32Array => {
  const own = utf8Of(bytes)
  const all = Buffer.from(own.buffer, own.byteOffset, own.byteLength)
  return PACKED.test(all.toString('latin1', 0, 12)) ? new Uint32Array() : marksOf(all.toString('utf8'))
}

/** Of a word: false only for marks that it is certainly not among. Of `my-button` each part is asked for. */
export function mayHave(word: string): (marks: Uint32Array) => boolean {
  const own = marksOf(word)
  return (marks) =>
    own.every((mark) => {
      let [low, high] = [0, marks.length - 1]
      while (low <= high) {
        const middle = (low + high) >> 1
        if (marks[middle] === mark) return true
        if (marks[middle]! < mark) low = middle + 1
        else high = middle - 1
      }
      return false
    })
}
