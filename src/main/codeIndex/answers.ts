// What the process is asked, and what it says. One place for both sides, so that a test can ask without a process.
import { realpathSync } from 'node:fs'
import { type CodeIndex, type Definition, definitionOf, findDefinitions, outlineOf, pathBetween, type Step, type Unread, type Users, type Uses, usersOf, usesOf } from '@shared/codeIndex'
import type { CodeGraph } from '@shared/codeGraph'
import type { CodeAsk, Told } from '@shared/codeTool'
import { graphOf } from './graph'
import type { Indexer } from './indexer'
import { tell } from './tell'

/** How much of a folder the index knows. */
export interface Coverage {
  files: number
  definitions: number
  /** How many files were not looked at, or not whole, by the reason. */
  unread: Partial<Record<Unread['why'], number>>
}

export interface Questions {
  coverage: { ask: { dir: string }; answer: Coverage }
  outline: { ask: { dir: string; file: string }; answer: ReturnType<typeof outlineOf> }
  find: { ask: { dir: string; name: string; limit?: number }; answer: ReturnType<typeof findDefinitions> }
  users: { ask: { dir: string; id: string }; answer: Users }
  uses: { ask: { dir: string; id: string }; answer: Uses }
  path: { ask: { dir: string; from: string; to: string }; answer: { steps: Step[]; ends: Definition[] } | undefined }
  /** `commit`: as the repo was there, with what the files that differ now use. Without one, as the folder is. */
  graph: { ask: { dir: string; commit?: string }; answer: CodeGraph }
  /** For the tool `code`: in words, for Claude. */
  tell: { ask: { dir: string } & CodeAsk; answer: Told }
  forget: { ask: { dir: string }; answer: undefined }
}
export type Question = keyof Questions

export async function answer<Q extends Question>(indexer: Indexer, question: Q, ask: Questions[Q]['ask']): Promise<Questions[Q]['answer']> {
  const say = async (): Promise<unknown> => {
    switch (question) {
      case 'graph': {
        const { dir, commit } = ask as Questions['graph']['ask']
        const now = await indexer.now(dir)
        return commit === undefined ? graphOf(now, { dir }) : graphOf(await indexer.at(dir, commit), { dir, commit, now })
      }
      case 'forget':
        indexer.forget(ask.dir)
        return undefined
      case 'users': {
        const { dir, id } = ask as Questions['users']['ask']
        const index = await indexer.now(dir)
        const own = definitionOf(index, id)
        const users = usersOf(index, id)
        return own ? { ...users, search: await indexer.search(dir, index, own, users) } : users
      }
      case 'tell': {
        const { dir, ...asked } = ask as Questions['tell']['ask']
        const index = await indexer.now(dir)
        const roots = [...new Set([dir, realpathSync(dir)])]
        return tell({ index, roots, search: (own, users, within) => indexer.search(dir, index, own, users, { within }), lines: (file, from, to) => indexer.lines(dir, file, from, to), asRead: (file) => indexer.asRead(dir, file) }, asked)
      }
      default:
        return about(await indexer.now(ask.dir), question, ask)
    }
  }
  return (await say()) as Questions[Q]['answer']
}

function about(index: CodeIndex, question: Question, ask: Questions[Question]['ask']): unknown {
  switch (question) {
    case 'coverage': {
      const unread: Coverage['unread'] = {}
      for (const { why } of index.unread) unread[why] = (unread[why] ?? 0) + 1
      return { files: index.files.length, definitions: index.definitions.length, unread } satisfies Coverage
    }
    case 'outline':
      return outlineOf(index, (ask as Questions['outline']['ask']).file)
    case 'find': {
      const { name, limit } = ask as Questions['find']['ask']
      return findDefinitions(index, name, limit)
    }
    case 'uses':
      return usesOf(index, (ask as Questions['uses']['ask']).id)
    case 'path': {
      const { from, to } = ask as Questions['path']['ask']
      const steps = pathBetween(index, from, to)
      const ids = new Set(steps?.flatMap((s) => [s.from, s.to]))
      return steps && { steps, ends: index.definitions.filter((d) => ids.has(d.id)) }
    }
    default:
      throw new Error(`Nobody can answer "${question}".`)
  }
}
