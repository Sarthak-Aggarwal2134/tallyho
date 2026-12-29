// Texts of a made-up repo in, the index out, read with the real grammars.
import { join } from 'node:path'
import { type CodeIndex, definitionOf, type Users, usersOf } from '@shared/codeIndex'
import type { FileFacts } from '../../../src/main/codeIndex/facts'
import { kindOf } from '../../../src/main/codeIndex/languages'
import { createIndex } from '../../../src/main/codeIndex/link/linker'
import { createReader, type Reader } from '../../../src/main/codeIndex/read/reader'
import { searchFor } from '../../../src/main/codeIndex/search'

const ROOT = join(import.meta.dirname, '../../..')
export const GRAMMARS = [join(ROOT, 'node_modules/@vscode/tree-sitter-wasm/wasm'), join(ROOT, 'resources/grammars')]

let reader: Promise<Reader> | undefined
export const theReader = (): Promise<Reader> => (reader ??= createReader(GRAMMARS))

/** What each file says. Two of one kind with the same content share it, as in the app (`Indexer`). */
export async function factsOf(files: Record<string, string>): Promise<Map<string, FileFacts>> {
  const own = await theReader()
  const known = new Map<string, FileFacts>()
  const facts = new Map<string, FileFacts>()
  for (const [path, text] of Object.entries(files)) {
    const key = `${kindOf(path)}\0${text}`
    if (!known.has(key)) known.set(key, await own.read(path, text))
    facts.set(path, known.get(key)!)
  }
  return facts
}
export const indexOf = async (files: Record<string, string>): Promise<CodeIndex> => createIndex(await factsOf(files))

/** `a.ts#go calls b.ts#send`, with `?` for an unsure one and all of its candidates. Imports and what only reads a name are left out unless asked for. */
export const linksIn = (index: CodeIndex, ...kinds: string[]): string[] =>
  index.links
    .filter((l) => (kinds.length > 0 ? kinds.includes(l.kind) : l.kind === 'calls' || l.kind === 'extends' || l.kind === 'refers'))
    .map((l) => `${l.from} ${l.kind}${l.isSure ? '' : '?'} ${l.to.join(' | ') || `${l.total} of them`}`)

export const definitionsIn = (index: CodeIndex, file: string): string[] => index.definitions.filter((d) => d.file === file).map((d) => `${d.kind} ${d.id.slice(file.length + 1)}:${d.line}-${d.end}`)

/** The question as it is asked in the app: what no link leads to is looked for in all files (`Indexer`). */
export async function usersIn(files: Record<string, string>, id: string, others: Record<string, Uint8Array> = {}): Promise<Users> {
  const index = await indexOf(files)
  const own = definitionOf(index, id)
  if (!own) throw new Error(`There is no ${id} among ${index.definitions.map((d) => d.id).join(' ')}`)
  const users = usersOf(index, id)
  const all: Record<string, Uint8Array> = { ...Object.fromEntries(Object.entries(files).map(([path, text]) => [path, Buffer.from(text)])), ...others }
  return { ...users, search: searchFor(index, own, users, { files: Object.keys(all), read: (path) => all[path]! }) }
}
