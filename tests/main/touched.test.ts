// What git says of one function: changed lines in it, or none, or that nobody can tell.
import { describe, expect, it } from 'vitest'
import { parsePatch, type DiffHunk, type PatchFile } from '@shared/diff'
import { endOf } from '../../src/main/board/ends'
import { isTouched, wasThere } from '../../src/main/board/touched'

/** A part of a change, and the file as it is behind it: "-" went, "+" came. `from`: the line that it begins at. */
const part = (text: string, from = 1, head = ''): { lines: string[]; hunk: DiffHunk } => {
  const rows = text.split('\n')
  const now = rows.filter((r) => r[0] !== '-').map((r) => r.slice(1))
  return { lines: now, hunk: { oldStart: from, oldLines: rows.filter((r) => r[0] !== '+').length, newStart: from, newLines: now.length, head, lines: rows } }
}
const touched = (file: string, text: string, at = 1): boolean | undefined => {
  const { lines, hunk } = part(text)
  return isTouched(lines, at, endOf(lines, at, file), [hunk])
}

describe('a function has changed', () => {
  it('when a line of it came or went, also its last one', () => {
    expect(touched('a.py', ' def a():\n-    b()\n+    c()\n \n def d():\n     pass')).toBe(true)
    expect(touched('a.py', ' def a():\n     b()\n-    c()\n \n def d():\n     pass')).toBe(true)
    expect(touched('a.py', ' def a():\n     b()\n \n-    c()\n \n def d():\n     pass')).toBe(true)
    expect(touched('a.ts', ' function a() {\n   b()\n-  c()\n }')).toBe(true)
    expect(touched('a.ts', ' const a = () =>\n   b\n-    .c()\n const d = 1')).toBe(true)
  })

  it('when a mark above it came or went', () => {
    expect(touched('a.py', '+@cached\n def a():\n     b()', 2)).toBe(true)
    expect(touched('a.py', '-@cached\n def a():\n     b()')).toBe(true)
    expect(touched('a.rs', ' #[inline]\n+#[cold]\n fn a() {\n }', 3)).toBe(true)
  })

  it('and not when only its neighbours did', () => {
    expect(touched('a.ts', ' function a() {\n   b()\n }\n-function c() {\n-  d()\n-}')).toBe(false)
    expect(touched('a.py', ' def a():\n     b()\n-def c():\n-    d()')).toBe(false)
    expect(touched('a.py', ' def a():\n     b()\n+def c():\n+    d()')).toBe(false)
    expect(touched('a.py', '-import x\n+import y\n def a():\n     b()', 2)).toBe(false)
    // Before it, the end does not matter.
    expect(touched('a.rb', '-require "x"\n def a\n   b\n end')).toBe(false)
  })

  it('and nobody can tell behind an end that is not sure, but where all stands further in up to there', () => {
    expect(touched('a.rb', ' def a\n-  b\n+  c\n end\n def d\n end')).toBe(true)
    expect(touched('a.rb', ' def a\n   b\n-  c\n end\n def d\n end')).toBe(true)
    expect(touched('a.rb', ' def a\n   b\n end\n def d\n+  e\n end')).toBeUndefined()
    expect(touched('a.rb', ' def a\n   b\n end\n-def d\n-end')).toBeUndefined()
  })

  it('by the heading that git gives the part, where the end is not sure', () => {
    const lines = ['def a', '  b', '<<~X', '* one', 'X', '  c', '  d', 'end', 'def e', '  f', 'end']
    const by = (head: string, row: string[], from: number): boolean | undefined => isTouched(lines, 1, endOf(lines, 1, 'a.rb'), [{ oldStart: from, oldLines: 1, newStart: from, newLines: 2, head, lines: row }])
    expect(by('def a', ['   c', '+  d'], 6)).toBe(true)
    expect(by('X', ['   c', '+  d'], 6)).toBeUndefined()
    expect(by('', ['   c', '+  d'], 6)).toBeUndefined()
    // Another one begins between.
    expect(by('def a', [' end', ' def e', '+  f'], 8)).toBeUndefined()
  })

  it('knows the parts of a real patch, also one that only takes away', () => {
    const [{ hunks }] = parsePatch('diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -2 +1,0 @@ function a() {\n-  b()\n') as [PatchFile]
    expect(isTouched(['function a() {', '}'], 1, { to: 2, isSure: true }, hunks)).toBe(true)
  })
})

describe('a function was there before', () => {
  const was = (text: string, at: number): boolean | undefined => wasThere(at, [part(text).hunk], (l) => /\ba\b/.test(l))
  it('by its first line, also when that is another one now', () => {
    expect(was(' function a() {\n+  b()\n }', 1)).toBe(true)
    expect(was('-function a() {\n+function a(b) {\n }', 1)).toBe(true)
    expect(was('-// one\n-function a() {\n+// two\n+function a(b) {\n }', 2)).toBe(true)
    expect(was('+function a() {\n+}\n function c() {', 1)).toBe(false)
  })
  it('and nobody can tell when a line with its name went elsewhere', () => {
    expect(was('-  a()\n c()\n+function a() {\n+}', 2)).toBeUndefined()
  })
})
