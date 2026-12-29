// The user's word on whose a page is ("Is this the page your users see?"), kept for the repo: people-pages.json in the app's data. It counts for every ticket of
// that repo, and goes into every later run.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import type { Surface } from '@shared/people'
import { createSaver, UnreadableFileError, unlessMissing, writeAtomic } from '../store/files'

const NAME = 'people-pages.json'
const page = z.looseObject({ name: z.string(), files: z.array(z.string()), whose: z.enum(['product', 'tests']), at: z.number() })
const fileSchema = z.looseObject({ repos: z.record(z.string(), z.array(page)) })
export type SaidPage = z.output<typeof page>

export interface PagesFile {
  of(repo: string | undefined): readonly SaidPage[]
  /** Null takes it back. On disk once this resolves. */
  say(repo: string, surface: Pick<Surface, 'name' | 'files'>, whose: SaidPage['whose'] | null, at: number): Promise<void>
}

/** A surface is known by a file of its own, and only one without any by its name: Claude names the same page otherwise each time. */
export const isSaidOf = (s: Pick<Surface, 'name' | 'files'>, p: Pick<SaidPage, 'name' | 'files'>): boolean => (s.files.length === 0 || p.files.length === 0 ? s.files.length === p.files.length && s.name === p.name : s.files.some((f) => p.files.includes(f)))

/** Rejects with an UnreadableFileError when it is there and cannot be used: it is never written over. */
export async function openPagesFile(root: string): Promise<PagesFile> {
  const path = join(root, NAME)
  const raw = await unlessMissing(NAME, () => readFile(path, 'utf8'))
  let book: z.output<typeof fileSchema>
  try {
    book = raw === undefined ? { repos: {} } : fileSchema.parse(JSON.parse(raw))
  } catch {
    throw new UnreadableFileError(`${NAME} is damaged or from a newer version of the app`)
  }
  const save = createSaver(() => writeAtomic(path, book))
  const of = (repo: string | undefined): readonly SaidPage[] => (repo !== undefined && Object.hasOwn(book.repos, repo) ? book.repos[repo]! : [])
  return {
    of,
    say(repo, surface, whose, at) {
      const others = of(repo).filter((p) => !isSaidOf(surface, p))
      book.repos = { ...book.repos, [repo]: whose === null ? others : [...others, { name: surface.name, files: [...surface.files], whose, at }] }
      return save()
    }
  }
}
