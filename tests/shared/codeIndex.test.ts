import { describe, expect, it } from 'vitest'
import { type CodeIndex, type CodeLink, type Definition, findDefinitions, isLinked, isNoUseFound, noUseWords, outlineOf, pathBetween, usersOf, usesOf } from '@shared/codeIndex'

const def = (id: string, line: number, more: Partial<Definition> = {}): Definition => {
  const [file, path] = id.split('#') as [string, string]
  return { id, name: path.split('.').at(-1)!, kind: 'function', file, line, end: line + 2, signature: `function ${path}()`, ...more }
}
const link = (from: string, to: string | string[], line: number, more: Partial<CodeLink> = {}): CodeLink => {
  const all = [to].flat()
  return { from, to: all, kind: 'calls', name: all[0]?.split(/[#.]/).at(-1) ?? 'send', file: from.split('#')[0]!, line, isSure: true, ...more }
}
const index: CodeIndex = {
  files: ['a.ts', 'b.ts', 'c.ts', 'notes.txt'].map((path) => ({ path })),
  definitions: [
    def('a.ts#Sender', 1, { kind: 'interface' }),
    def('a.ts#Sender.send', 2, { kind: 'method', owner: 'a.ts#Sender' }),
    def('b.ts#Mail', 1, { kind: 'class', end: 20 }),
    def('b.ts#Mail.send', 5, { kind: 'method', owner: 'b.ts#Mail' }),
    def('b.ts#Mail.close', 9, { kind: 'method', owner: 'b.ts#Mail' }),
    def('c.ts#start', 3),
    def('c.ts#Start', 9, { kind: 'class' }),
    def('c.ts#lonely', 20)
  ],
  links: [
    link('b.ts#Mail', 'a.ts#Sender', 1, { kind: 'extends' }),
    link('c.ts#start', 'a.ts#Sender.send', 4),
    link('c.ts#start', 'a.ts#Sender.send', 5),
    link('c.ts#start', 'b.ts#Mail', 4),
    link('c.ts', ['b.ts#Mail.send', 'a.ts#Sender.send'], 30, { isSure: false }),
    link('b.ts#Mail.send', 'b.ts#Mail.close', 6),
    link('c.ts#Start', [], 11, { isSure: false, total: 9, name: 'close' }),
    link('c.ts', 'b.ts', 1, { kind: 'imports' })
  ],
  unread: [{ file: 'notes.txt', why: 'language' }],
  words: { lonely: ['notes.txt'] }
}

describe('the questions to the index', () => {
  it('outline: what a file defines, by line, and what is missing in it', () => {
    expect(outlineOf(index, 'b.ts').definitions.map((d) => d.name)).toEqual(['Mail', 'send', 'close'])
    expect(outlineOf(index, 'notes.txt')).toEqual({ isKnown: true, definitions: [], unread: [{ file: 'notes.txt', why: 'language' }] })
    expect(outlineOf(index, 'gone.ts').isKnown).toBe(false)
  })

  it('find: by name, by a name with its class, by id, and by a part of it only when nothing has the name itself', () => {
    expect(findDefinitions(index, 'send').found.map((d) => d.id)).toEqual(['a.ts#Sender.send', 'b.ts#Mail.send'])
    expect(findDefinitions(index, 'Mail.send').found.map((d) => d.id)).toEqual(['b.ts#Mail.send'])
    expect(findDefinitions(index, 'b.ts#Mail').found.map((d) => d.id)).toEqual(['b.ts#Mail'])
    expect(findDefinitions(index, 'start').found.map((d) => d.id)).toEqual(['c.ts#start'])
    expect(findDefinitions(index, 'STAR').found.map((d) => d.id)).toEqual(['c.ts#start', 'c.ts#Start'])
    expect(findDefinitions(index, 'end', 1)).toMatchObject({ total: 3, found: [{ name: 'send' }] })
    expect(findDefinitions(index, 'lonely').words).toEqual(['notes.txt'])
    expect(findDefinitions(index, 'constructor')).toEqual({ found: [], total: 0, words: [] })
  })

  it('users: sure and unsure apart, each line, and those who may come through the interface', () => {
    const users = usersOf(index, 'b.ts#Mail.send')
    expect(users.sure).toEqual([])
    expect(users.unsure.map((u) => [u.file, u.lines])).toEqual([['c.ts', [30]]])
    expect(users.throughBase).toMatchObject([{ base: { id: 'a.ts#Sender.send' }, users: [{ by: { id: 'c.ts#start' }, lines: [4, 5] }] }])
  })

  it('users: that no use was found is said only when somebody looked, and nothing could have been missed', () => {
    const none = { name: 'x', files: 4, places: [], total: 0, open: 0, inFiles: 0, unread: [] }
    const start = usersOf(index, 'c.ts#Start')
    expect([isLinked(start), isNoUseFound(start), noUseWords(start)]).toEqual([false, false, undefined])
    expect(isNoUseFound({ ...start, search: none })).toBe(true)
    expect(isNoUseFound({ ...start, search: { ...none, total: 1 } })).toBe(false)
    expect(isNoUseFound({ ...start, search: none, calledBy: 'library' })).toBe(false)
    // The word stands in a file that nobody could read.
    expect(usersOf(index, 'c.ts#lonely').unchecked).toEqual(['notes.txt'])
    expect(isNoUseFound({ ...usersOf(index, 'c.ts#lonely'), search: none })).toBe(false)
    // One call of that name fits nine definitions.
    expect(usersOf(index, 'b.ts#Mail.close')).toMatchObject({ open: 1, sure: [{ by: { name: 'send' } }] })
  })

  it('uses: with what stands inside of it, and without what it uses of itself', () => {
    expect(usesOf(index, 'c.ts#start').sure.map((u) => [u.to.id, u.lines])).toEqual([['a.ts#Sender.send', [4, 5]], ['b.ts#Mail', [4]]])
    expect(usesOf(index, 'b.ts#Mail').sure.map((u) => u.to.id)).toEqual(['a.ts#Sender'])
    expect(usesOf(index, 'c.ts')).toMatchObject({ imports: ['b.ts'], unsure: [{ name: 'close', total: 9, candidates: [] }, { total: 2 }] })
  })

  it('uses: the lines say in which file they are, as the methods of a type in Go can stand in another one than the type', () => {
    const go: CodeIndex = {
      files: [{ path: 'a.go' }, { path: 'b.go' }], unread: [], words: {},
      definitions: [def('a.go#S', 1, { kind: 'class' }), def('b.go#S.Go', 5, { kind: 'method', owner: 'a.go#S' }), def('b.go#help', 9)],
      links: [link('a.go#S', 'b.go#help', 2, { kind: 'uses' }), link('b.go#S.Go', 'b.go#help', 6)]
    }
    expect(usesOf(go, 'a.go#S').sure.map((u) => [u.to.id, u.file, u.lines])).toEqual([['b.go#help', 'a.go', [2]], ['b.go#help', 'b.go', [6]]])
    expect(usesOf(go, 'a.go').sure.map((u) => [u.to.id, u.file, u.lines])).toEqual([['b.go#help', 'a.go', [2]]])
  })

  it('path: the shortest over sure links, and over unsure ones only without such a way', () => {
    expect(pathBetween(index, 'c.ts#start', 'b.ts#Mail.close')?.map((s) => s.to)).toEqual(['b.ts#Mail', 'b.ts#Mail.close'])
    expect(pathBetween(index, 'c.ts#start', 'c.ts#lonely')).toBeUndefined()
    expect(pathBetween(index, 'b.ts#Mail.close', 'b.ts#Mail.close')).toEqual([])
    expect(pathBetween({ ...index, links: index.links.filter((l) => !l.isSure) }, 'c.ts', 'a.ts#Sender.send')?.map((s) => s.link.isSure)).toEqual([false])
  })
})
