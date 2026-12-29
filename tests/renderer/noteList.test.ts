// Which notes wait at the window's corner. How they are shown is in notes.test.tsx.
import { describe, expect, it } from 'vitest'
import { MAX_NOTES, noteOf, withNote, type Note } from '../../src/renderer/src/shell/noteList'

const news = (text: string): Note => noteOf(text)
const error = (text: string): Note => noteOf(text, { isError: true })
const add = (notes: Note[], start: Note[] = []): Note[] => notes.reduce(withNote, start)
const texts = (list: Note[]): string[] => list.map((n) => n.text)
const numbered = (n: number, make: (text: string) => Note, from = 1): Note[] => Array.from({ length: n }, (_, i) => make(String(from + i)))

describe('the list of notes', () => {
  it('has each of its own, also with the same words, so that each is announced', () => {
    const list = add([news('a'), news('b'), news('a')])
    expect(new Set(list.map((n) => n.id)).size).toBe(3)
  })

  it('stays the same list when the last one says the same already', () => {
    const list = add([news('a'), news('b')])
    expect(withNote(list, news('b'))).toBe(list)
  })

  it('lets the oldest go that is no error, but not the first, which may be on the screen', () => {
    const list = add([news('first'), error('e1'), error('e2'), ...numbered(MAX_NOTES - 3, news)])
    expect(texts(list)).toHaveLength(MAX_NOTES)
    expect(texts(withNote(list, news('new')))).toEqual(['first', 'e1', 'e2', ...texts(numbered(MAX_NOTES - 4, news, 2)), 'new'])
  })

  it('keeps every error, even beyond that number; one that is none finds no room then', () => {
    const full = add(numbered(MAX_NOTES, error))
    expect(withNote(full, news('new'))).toEqual(full)
    expect(texts(withNote(full, error('new')))).toEqual([...texts(full), 'new'])
  })
})
