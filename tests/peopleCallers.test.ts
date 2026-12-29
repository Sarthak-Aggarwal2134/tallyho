// "What people get" uses the user's Claude limit: only a press of theirs begins a run, and one place in main starts it.
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = resolve(import.meta.dirname, '../src')
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))
const linesWith = (words: RegExp): string[] =>
  files.flatMap((f) =>
    readFileSync(join(SRC, f), 'utf8')
      .split('\n')
      .filter((l) => words.test(l) && !/^\s*(?:\/\/|\*|\/\*)/.test(l))
      .map((l) => `${f}: ${l.trim()}`)
  )

describe('a run of "What people get"', () => {
  it('is started by the window\'s two calls alone', () => {
    expect(linesWith(/\b(?:desk|people)\.(?:follow|lookAgain)\(/).filter((l) => /^main\/(?:people\/|index)/.test(l))).toEqual([
      'main/people/peopleIpc.ts: handle(IPC.peopleFollow, z.tuple([ticketId]), NOT_NOW, ([id]) => desk.follow(id))',
      'main/people/peopleIpc.ts: handle(IPC.peopleAgain, z.tuple([ticketId, z.number(), z.boolean()]), NOT_NOW, ([id, list, isAll]) => desk.lookAgain(id, list, isAll))'
    ])
    expect(linesWith(/kind: 'people'/)).toEqual(["main/people/peopleDesk.ts: kind: 'people',"])
  })
  it('and its draft goes into the terminal by one call, without Enter', () => {
    expect(linesWith(/\bdesk\.toClaude\(id, at\)/)).toHaveLength(1)
    expect(linesWith(/draftFor\(/).filter((l) => l.startsWith('main/people/'))).toHaveLength(1)
  })
})
