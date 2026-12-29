import type { ChangeData, HunkTokens, TokenNode } from 'react-diff-view'
import { describe, expect, it } from 'vitest'
import { parsePatch, type DiffHunk } from '@shared/diff'
import { endsWithReturn, gapsOf, languageOf, linesBefore, numberOn, paired, plainOf, plainTokens, shownLine as standIns, spotOf, toHunkData, unfolded } from '../../src/renderer/src/dashboard/changes/lines'
import { tokensOf } from '../../src/renderer/src/dashboard/changes/tokens'

const shownLine = (line: string, allReturn: boolean): string => plainOf(standIns(line, allReturn))
const AFTER = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`)
/** Line 11 is new, and between 30 and 31 one is gone. */
const HUNKS: DiffHunk[] = [
  { oldStart: 8, oldLines: 6, newStart: 8, newLines: 7, head: '', lines: [' line 8', ' line 9', ' line 10', '+line 11', ' line 12', ' line 13', ' line 14'] },
  { oldStart: 27, oldLines: 7, newStart: 28, newLines: 6, head: '', lines: [' line 28', ' line 29', ' line 30', '-was here', ' line 31', ' line 32', ' line 33'] }
]

describe('what is hidden between the parts', () => {
  it('is known before each one and behind the last, where nobody knows how much follows without the file', () => {
    expect(gapsOf(HUNKS, AFTER)).toEqual([{ from: 1, to: 7 }, { from: 15, to: 27 }, { from: 34, to: 40 }])
    expect(gapsOf(HUNKS)).toEqual([{ from: 1, to: 7 }, { from: 15, to: 27 }, { from: 34, to: Infinity }])
    // Fewer unchanged lines than git gives: it is the end of the file.
    expect(gapsOf([{ ...HUNKS[1]!, lines: HUNKS[1]!.lines.slice(0, 5), newLines: 4 }]).at(-1)).toBeNull()
  })

  it('unfolds with the right number on both sides, and joins parts that touch', () => {
    const some = unfolded(HUNKS, AFTER, [[15, 16]])
    expect(some).toHaveLength(2)
    expect(some[0]).toMatchObject({ oldStart: 8, oldLines: 8, newStart: 8, newLines: 9 })
    const all = unfolded(HUNKS, AFTER, [[1, 7], [20, 27], [15, 22], [34, 99]])
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({ oldStart: 1, oldLines: 40, newStart: 1, newLines: 40 })
    const last = toHunkData(all[0]!, false).changes.at(-1) as Extract<ChangeData, { type: 'normal' }>
    expect([last.oldLineNumber, last.newLineNumber, last.content]).toEqual([40, 40, 'line 40'])
    expect(gapsOf(all, AFTER)).toEqual([null, null])
    expect(unfolded(HUNKS, undefined, [[1, 7]])).toEqual(HUNKS)
  })

  it('works out the file as it was', () => {
    const before = linesBefore(HUNKS, AFTER)
    expect(before).toEqual([...AFTER.slice(0, 10), ...AFTER.slice(11, 30), 'was here', ...AFTER.slice(30)])
    const [gone] = parsePatch('diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1,2 +0,0 @@\n-x\n-y\n')
    expect(linesBefore(gone!.hunks, [])).toEqual(['x', 'y'])
  })
})

describe('two columns', () => {
  it('have the first of the replaced lines beside the first that replaces it', () => {
    const h = toHunkData({ oldStart: 1, oldLines: 4, newStart: 1, newLines: 3, head: '', lines: [' a', '-b', '-c', '-d', '+B', '+C'] }, false)
    expect(paired(h).changes.map((c) => c.content)).toEqual(['a', 'b', 'B', 'c', 'C', 'd'])
    expect(plainTokens([h]).old.map((l) => l[0]!['value'])).toEqual(['a', 'b', 'c', 'd'])
  })
})

describe('a line', () => {
  it('shows what nobody would see, and an odd end of it, but not one that all lines have', () => {
    expect(shownLine('a\u202Eb', false)).toBe('a⟨U+202E⟩b')
    expect(shownLine('a\r', false)).toBe('a␍')
    expect(shownLine('a\r', true)).toBe('a')
    expect(endsWithReturn([{ ...HUNKS[0]!, lines: ['+a\r', ' b\r'] }])).toBe(true)
    expect(endsWithReturn([{ ...HUNKS[0]!, lines: ['+a\r', '-b'] }])).toBe(false)
  })

  it('that did not change is that of now, on both sides', () => {
    const [normal, , , added] = toHunkData(HUNKS[0]!, false).changes
    const removed = toHunkData(HUNKS[1]!, false).changes[3]!
    expect(numberOn(normal!, 'old')).toBe(8)
    expect(spotOf(toHunkData(HUNKS[1]!, false).changes[0]!)).toEqual({ side: 'new', line: 28 })
    expect(numberOn(added!, 'old')).toBeUndefined()
    expect(spotOf(added!)).toEqual({ side: 'new', line: 11 })
    expect(spotOf(removed)).toEqual({ side: 'old', line: 30 })
  })
})

describe('the colours of a language', () => {
  const classes = (nodes: TokenNode[]): string[] => nodes.flatMap((n) => [...((n.className as string | undefined)?.split(' ') ?? []), ...((n as { properties?: { className?: string[] } }).properties?.className ?? []), ...(n.type === 'edit' ? ['edit'] : []), ...classes((n.children as TokenNode[] | undefined) ?? [])])
  const tokens = (path: string, hunks: DiffHunk[], oldSource?: string): HunkTokens => tokensOf({ hunks: hunks.map((h) => toHunkData(h, false)), language: languageOf(path), oldSource })

  it('come for each line, with the part that differs', () => {
    const t = tokens('a.ts', [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, head: '', lines: ["-const amount = 'x'", "+const amount = 'yy'"] }])
    expect(classes(t.new[0]!)).toEqual(expect.arrayContaining(['keyword', 'string', 'edit']))
    expect(classes(t.old[0]!)).toEqual(expect.arrayContaining(['keyword', 'string', 'edit']))
  })

  it('mark nothing in a line that is another one for the most part', () => {
    const t = tokens('a.ts', [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, head: '', lines: ['-one', '+const all = new Map()', '+return all'] }])
    expect(t.new.flatMap(classes)).not.toContain('edit')
    expect(t.new.flatMap(classes)).toContain('keyword')
  })

  it('leave the sign of a hidden character whole', () => {
    const t = tokens('a.ts', [{ oldStart: 1, oldLines: 0, newStart: 1, newLines: 1, head: '', lines: ['+const a\u200B\u{E0041} = 1'] }])
    const textOf = (nodes: TokenNode[]): string => nodes.map((n) => plainOf(String(n['value'] ?? '')) + textOf((n.children as TokenNode[] | undefined) ?? [])).join('')
    expect(textOf(t.new[0]!)).toBe('const a⟨U+200B⟩⟨U+E0041⟩ = 1')
  })

  it('know a comment that begins above the part, when they have the whole file', () => {
    const after = ['/*', ...Array.from({ length: 8 }, () => ' const no'), '*/', 'const yes = 1']
    const hunk: DiffHunk = { oldStart: 5, oldLines: 1, newStart: 5, newLines: 1, head: '', lines: ['-const old', '+ const no'] }
    expect(classes(tokens('a.ts', [hunk]).new[4]!)).toContain('keyword')
    expect(classes(tokens('a.ts', [hunk], linesBefore([hunk], after).join('\n')).new[4]!)).not.toContain('keyword')
  })

  it('are known for every language that a name can have, and a file without one has its lines all the same', () => {
    const line: DiffHunk = { oldStart: 1, oldLines: 0, newStart: 1, newLines: 1, head: '', lines: ['+x = 1'] }
    for (const path of ['a.tsx', 'a.jsx', 'Dockerfile', 'x/Makefile', 'a.toml', 'a.scala', 'a.tf', 'a.proto', 'a.gql', 'a.gradle', 'a.yml', 'a.vue', 'a.py', 'a.kt']) {
      expect(languageOf(path), path).toBeDefined()
      expect(tokens(path, [line]).new, path).toHaveLength(1)
    }
    expect(languageOf('LICENSE')).toBeUndefined()
    expect(tokens('LICENSE', [line]).new).toHaveLength(1)
  })
})
