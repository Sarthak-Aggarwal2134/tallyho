import { describe, expect, it } from 'vitest'
import { allNew, boundedBody, isOf, LARGE, MOST, parsePatch, pictureKind } from '@shared/diff'
import { showUnseen } from '@shared/sanitize'

const patch = (...rows: string[]): string => `${rows.join('\n')}\n`

describe('parsePatch', () => {
  it('reads the parts of each file, with their lines and signs, and counts them', () => {
    const [a, b] = parsePatch(
      patch('diff --git a/src/a.ts b/src/a.ts', 'index 1..2 100644', '--- a/src/a.ts', '+++ b/src/a.ts', '@@ -1,2 +1,3 @@ function run() {', ' one', '-two', '+2', '+3', 'diff --git a/b.txt b/b.txt', 'new file mode 100644', '--- /dev/null', '+++ b/b.txt', '@@ -0,0 +1 @@', '+x')
    )
    expect(a).toEqual({ path: 'src/a.ts', state: 'changed', added: 2, removed: 1, hunks: [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 3, head: 'function run() {', lines: [' one', '-two', '+2', '+3'] }] })
    expect(b).toMatchObject({ path: 'b.txt', state: 'new', added: 1, removed: 0 })
  })

  it('a line that looks like the head of a file or a part stays a line', () => {
    const [a, ...more] = parsePatch(patch('diff --git a/a b/a', '--- a/a', '+++ b/a', '@@ -1,3 +1,3 @@', '--- a/etc/passwd', '+++ b/other', ' @@ -1 +1 @@', '-x', '+diff --git a/x b/x'))
    expect(more).toEqual([])
    expect(a?.path).toBe('a')
    expect(a?.hunks).toHaveLength(1)
    expect(a?.hunks[0]?.lines).toEqual(['--- a/etc/passwd', '+++ b/other', ' @@ -1 +1 @@', '-x', '+diff --git a/x b/x'])
  })

  it('knows which side has no line break at its end', () => {
    const none = '\\ No newline at end of file'
    const of = (...lines: string[]): string | undefined => parsePatch(patch('diff --git a/a b/a', '--- a/a', '+++ b/a', '@@ -1 +1 @@', ...lines))[0]?.noEnd
    expect(of('-a', none, '+b')).toBe('old')
    expect(of('-a', '+b', none)).toBe('new')
    expect(of('-a', none, '+b', none)).toBe('both')
    expect(of('-a', '+b')).toBeUndefined()
  })

  it('an empty row is a line that stayed, as one setting of git writes it', () => {
    expect(parsePatch(patch('diff --git a/a b/a', '--- a/a', '+++ b/a', '@@ -1,3 +1,3 @@', '-a', '+b', '', ' c'))[0]?.hunks[0]?.lines).toEqual(['-a', '+b', ' ', ' c'])
  })

  it('reads a file with another name, a deleted, a binary one, other rights, and names in quotes', () => {
    expect(parsePatch(patch('diff --git a/old name.ts b/new.ts', 'similarity index 100%', 'rename from old name.ts', 'rename to new.ts'))[0]).toMatchObject({ path: 'new.ts', was: 'old name.ts', hunks: [] })
    expect(parsePatch(patch('diff --git a/a b/a', 'deleted file mode 100644', '--- a/a', '+++ /dev/null', '@@ -1 +0,0 @@', '-x'))[0]).toMatchObject({ path: 'a', state: 'deleted', removed: 1 })
    expect(parsePatch(patch('diff --git a/my logo.png b/my logo.png', 'index 1..2', 'Binary files a/my logo.png and b/my logo.png differ'))[0]).toMatchObject({ path: 'my logo.png', isBinary: true })
    expect(parsePatch(patch('diff --git a/run.sh b/run.sh', 'old mode 100644', 'new mode 100755'))[0]).toMatchObject({ path: 'run.sh', hasOtherMode: true })
    expect(parsePatch(patch('diff --git "a/\\303\\251 \\"x\\".ts" "b/\\303\\251 \\"x\\".ts"', '--- "a/\\303\\251 \\"x\\".ts"', '+++ "b/\\303\\251 \\"x\\".ts"', '@@ -1 +1 @@', '-a', '+b'))[0]?.path).toBe('é "x".ts')
  })
})

describe('the bounds', () => {
  it('a file of many lines or with one long line is held until it is asked for, and none is shown past the most', () => {
    const lines = (n: number, length = 1): string[] => Array.from({ length: n }, () => 'x'.repeat(length))
    expect(boundedBody(allNew(lines(LARGE.lines)), false).is).toBe('lines')
    expect(boundedBody(allNew(lines(LARGE.lines + 1)), false)).toEqual({ is: 'held', why: 'lines', count: LARGE.lines + 1 })
    expect(boundedBody(allNew(lines(LARGE.lines + 1)), true).is).toBe('lines')
    expect(boundedBody(allNew(lines(1, LARGE.line + 1)), false)).toEqual({ is: 'held', why: 'line', count: LARGE.line + 1 })
    expect(boundedBody(allNew(lines(MOST.lines + 1)), true).is).toBe('too-large')
    expect(boundedBody(allNew(lines(1, MOST.line + 1)), true).is).toBe('too-large')
  })

  it('the whole file goes along only when it is the one that the parts are of', () => {
    const hunks = parsePatch(patch('diff --git a/a b/a', '--- a/a', '+++ b/a', '@@ -2,2 +2,2 @@', ' b', '-c', '+C'))[0]!.hunks
    expect(isOf(['a', 'b', 'C', 'd'], hunks)).toBe(true)
    expect(boundedBody(hunks, false, { after: ['a', 'b', 'C'] })).toMatchObject({ after: ['a', 'b', 'C'] })
    expect(boundedBody(hunks, false, { after: ['new', 'a', 'b', 'C'] })).not.toHaveProperty('after')
  })
})

it('a character that nobody sees has a sign in its place, and the rest stays as it is', () => {
  expect(showUnseen('if (admin\u202E) \u2066// ok\u2069')).toBe('if (admin⟨U+202E⟩) ⟨U+2066⟩// ok⟨U+2069⟩')
  expect(showUnseen('a\u200Bb\u2028c')).toBe('a⟨U+200B⟩b⟨U+2028⟩c')
  expect(showUnseen('\tconst é = "👩‍💻"')).toBe('\tconst é = "👩‍💻"')
})

it('says what kind of picture a file is', () => {
  expect(['a/logo.PNG', 'x.jpeg', 'x.zip', 'png'].map(pictureKind)).toEqual(['PNG', 'JPEG', undefined, undefined])
})
