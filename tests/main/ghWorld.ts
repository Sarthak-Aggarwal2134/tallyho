// A folder with a stand-in for `gh` in it (fake-gh.mjs). No test ever starts the real one: whoever needs `gh` is handed this.
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createGh, type Gh } from '../../src/main/diff/gh'

export interface Answer {
  /** Its arguments begin with these. */
  args: string[]
  /** And have this one among them. */
  json?: string
  code?: number
  stdout?: string
  stderr?: string
  once?: boolean
  hangs?: boolean
}
export interface Call {
  args: string[]
  input: string
  cwd: string
  prompts?: string
  repo?: string
}
export interface GhWorld {
  dir: string
  gh: Gh
  answer(answers: Answer[]): Promise<void>
  calls(): Promise<Call[]>
  end(): Promise<void>
}

const FAKE = join(import.meta.dirname, '../fake-gh/fake-gh.mjs')

export async function ghWorld(): Promise<GhWorld> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'td-gh-')))
  const file = join(dir, 'gh')
  await writeFile(file, `#!/bin/sh\nexec '${process.execPath}' '${FAKE}' '${dir}' "$@"\n`)
  await chmod(file, 0o755)
  const answer = (answers: Answer[]): Promise<void> => writeFile(join(dir, 'answers.json'), JSON.stringify(answers))
  await answer([])
  return {
    dir,
    gh: createGh(async () => file),
    answer,
    calls: async () => (await readFile(join(dir, 'calls.jsonl'), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((l) => JSON.parse(l) as Call),
    end: () => rm(dir, { recursive: true, force: true, maxRetries: 5 })
  }
}
