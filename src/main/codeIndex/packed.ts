// Facts as bytes. They are needed when something is linked, and take ten times the room of the links that come out of them: so they are packed
// as soon as a file is read, and opened for as long as links are made.
import { deserialize, serialize } from 'node:v8'
import { constants, zstdCompressSync, zstdDecompressSync } from 'node:zlib'
import type { FileFacts } from './facts'
import { marksOf } from './marks'

export interface Packed {
  language: string
  /** What others can ask of the file: definitions, imports, exports, and what the names in it hold. */
  outer: Uint8Array
  /** What only its own links are made of, by far the most. */
  references: Uint8Array
  words?: Uint8Array
  /** Which words the text has (`marks.ts`). */
  marks: Uint32Array
  size: number
}

const QUICK = { params: { [constants.ZSTD_c_compressionLevel]: 1, [constants.ZSTD_c_windowLog]: 16 } }
/** A copy, as what zlib gives back lies in a block of 16 KB, however small it is. */
const press = (x: unknown): Uint8Array => new Uint8Array(zstdCompressSync(serialize(x), QUICK))
const open = (bytes: Uint8Array): unknown => deserialize(zstdDecompressSync(bytes))

export function pack({ references, words, ...rest }: FileFacts, source: string): Packed {
  const marks = marksOf(source)
  const [outer, own, text] = [press(rest), press(references), words === undefined ? undefined : press(words)]
  return { language: rest.language, outer, references: own, ...(text && { words: text }), marks, size: outer.length + own.length + (text?.length ?? 0) + marks.byteLength }
}

/** References and words are opened when they are asked for, and not kept: only one file at a time needs them. */
export function unpack(p: Packed): FileFacts {
  return Object.defineProperties(open(p.outer) as FileFacts, {
    references: { get: () => open(p.references) },
    words: { get: () => p.words && open(p.words) }
  })
}
