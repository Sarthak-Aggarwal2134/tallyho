// Text in, facts out. Grammars are WebAssembly files, loaded when the first file of their language comes.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Language, Parser } from 'web-tree-sitter'
import { emptyFacts, type FileFacts } from '../facts'
import { type Grammar, isConfig, languageOf, readConfig } from '../languages'
import { flatten, isTooDeep } from './flatTree'

export interface Reader {
  read(path: string, text: string): Promise<FileFacts>
}

/**
 * A grammar broke on a text. All of them share one WebAssembly memory, and nothing that is read after it can be trusted: only a new process helps.
 * `blob` is the name of the content, so that the next one leaves it alone.
 */
export class ReaderCrash extends Error {
  blob: string | undefined
}

const WORD = /[\p{L}_$][\p{L}\p{N}_$]*/gu

export function wordsIn(text: string): string {
  const words = new Set<string>()
  for (const [word] of text.matchAll(WORD)) words.add(word)
  return Buffer.from([...words].join('\n'), 'utf8').toString('utf8')
}

/** The lines of a text from one number to another, both 1-based and with them. */
const linesOf = (text: string, [from, to]: [number, number]): string => text.split('\n').slice(from - 1, to).join('\n')

/** `folders`: where the grammars are. The first that has one is taken. */
export async function createReader(folders: readonly string[]): Promise<Reader> {
  await Parser.init()
  const loaded = new Map<Grammar, Promise<{ parser: Parser; language: Language }>>()
  const load = async (grammar: Grammar): Promise<{ parser: Parser; language: Language }> => {
    let bytes: Uint8Array | undefined
    for (const folder of folders) bytes ??= await readFile(join(folder, `tree-sitter-${grammar}.wasm`)).catch(() => undefined)
    if (!bytes) throw new Error(`The grammar for ${grammar} is not there.`)
    const language = await Language.load(bytes)
    const parser = new Parser()
    parser.setLanguage(language)
    return { parser, language }
  }
  return {
    async read(path, text) {
      if (isConfig(path)) return readConfig(path, text)
      const entry = languageOf(path)
      if (entry?.readText) return { ...entry.readText(text), words: wordsIn(text) }
      if (!entry?.grammar || !entry.read) return { ...emptyFacts(''), words: wordsIn(text) }
      let own = loaded.get(entry.grammar)
      if (!own) loaded.set(entry.grammar, (own = load(entry.grammar)))
      const { parser, language } = await own
      let facts: FileFacts | undefined
      try {
        const tree = isTooDeep(text) ? undefined : flatten(parser, language, text, entry.repair)
        facts = tree && entry.read(tree, entry.name)
      } catch (e) {
        if (e instanceof Error && e.name === 'RuntimeError') throw new ReaderCrash(`The grammar for ${entry.name} broke: ${e.message}`)
        // Too deep for this process. The other files are read all the same.
        if (!(e instanceof RangeError)) throw e
      }
      if (!facts) return { ...emptyFacts(entry.name), words: wordsIn(text), errors: [[1, text.split('\n').length]] }
      if (entry.hasWords) facts.words = wordsIn(text)
      else if (facts.errors.length > 0) facts.words = wordsIn(facts.errors.map((lines) => linesOf(text, lines)).join('\n'))
      return facts
    }
  }
}
