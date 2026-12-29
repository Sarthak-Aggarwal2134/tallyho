// What the story of a board shows beside Claude's words: the changed lines with the words that belong to them, what goes in and out, and what the app
// itself knows of tests and of the pull request. Nothing here may say more than is certain.
import { describe, expect, it } from 'vitest'
import { commentReader } from '../../src/renderer/src/dashboard/board/story/comments'
import type { BoardNeighbour, BoardService, BoardStory, StoryBox } from '@shared/board'
import type { DiffHunk } from '@shared/diff'
import { linePrint } from '@shared/linePrint'
import type { OwnPull } from '@shared/saw'
import { chipsIn, codeOf, filesOf, isOnlyComments, partsOf, placedIn, realOf, stateOf, valuesOf, type CodePart, type Known } from '../../src/renderer/src/dashboard/board/story/storyParts'

const hunk = (oldStart: number, newStart: number, lines: string[]): DiffHunk => ({ oldStart, newStart, oldLines: lines.filter((l) => l[0] !== '+').length, newLines: lines.filter((l) => l[0] !== '-').length, head: '', lines })
const told = (parts: CodePart[]): string[] => parts.flatMap((p) => ('hidden' in p ? [`... ${p.hidden}`] : p.rows.map((r) => `${r.at ?? ''}${r.sign}${r.text}${r.says ? ` <${r.says}>` : ''}`)))

describe('a signature over several lines', () => {
  const body = ['+  # Sends it.', '+', '+  parts = split(night)', '+  if not parts:', '+    return', '+  for part in parts:', '+    upload(part)']
  const more = Array.from({ length: 14 }, (_, i) => `+  log(${i})`)
  const signature = (args: number): string[] => ['+def send(', ...Array.from({ length: args }, (_, i) => `+  arg_${i}: int,`), '+) -> None:']
  const near = (args: number, line: number): string[] => told(codeOf([hunk(1, 1, [...signature(args), ...body, ...more])], [{ line, text: 'Here' }], { file: 'jobs/send.py' }))

  it('stands there whole when it is short, and never by its end alone', () => {
    // The line right before the explained one, but for the words on the function, is the end of the signature.
    expect(near(1, 6)).toEqual(['1+def send(', '2+  arg_0: int,', '3+) -> None:', '... 2', '6+parts = split(night) <Here>', '7+if not parts:', '8+  return', '... 16'])
  })

  it('folds whole when it is long, and is whole when one of its own lines is explained', () => {
    expect(near(6, 11).slice(0, 2)).toEqual(['... 10', '11+parts = split(night) <Here>'])
    expect(near(6, 4).slice(0, 9)).toEqual(['1+def send(', '2+  arg_0: int,', '3+  arg_1: int,', '4+  arg_2: int, <Here>', '5+  arg_3: int,', '6+  arg_4: int,', '7+  arg_5: int,', '8+) -> None:', '... 21'])
  })

  it('is known in other languages too, and a call over several lines is none', () => {
    const ts = ['+export async function send(', '+  night: Night,', '+): Promise<void> {', '+  // Once.', '+  const parts = split(night)', '+  upload(', '+    parts,', '+    night', '+  )', ...more]
    expect(told(codeOf([hunk(1, 1, ts)], [{ line: 5, text: 'Here' }], { file: 'a.ts' })).slice(0, 7)).toEqual(['1+export async function send(', '2+  night: Night,', '3+): Promise<void> {', '... 1', '5+const parts = split(night) <Here>', '6+upload(', '7+  parts,'])
  })
})

describe('the changed lines', () => {
  const two = [hunk(1, 1, [' a', '+import x', ' b']), hunk(35, 36, [' for', '-  old()', '+  retry(old)', '+  log()', ' }', '-  return', '+  throw'])]

  it('are only those that came or went, with their number of now, and a gap where others stand between them', () => {
    expect(told(codeOf(two, []))).toEqual(['2+import x', '... 0', '-old()', '37+retry(old)', '38+log()', '... 0', '-return', '40+throw'])
  })

  it('begin with the one that somebody should read first, and have the words beside the line that they explain', () => {
    const says = [{ line: 37, text: 'Goes through the helper' }, { line: 40, text: 'Says that it stopped' }, { line: 2, text: 'The helper' }]
    expect(told(codeOf(two, says))).toEqual(['-old()', '37+retry(old) <Goes through the helper>', '38+log()', '... 0', '-return', '40+throw <Says that it stopped>', '... 0', '2+import x <The helper>'])
  })

  it('lose what all lines of a part stand in, and nothing more', () => {
    expect(told(codeOf([hunk(1, 1, ['+    if (a) {', '+      b()', '+', '+    }'])], []))).toEqual(['1+if (a) {', '2+  b()', '3+', '4+}'])
  })

  const long = hunk(0, 1, Array.from({ length: 40 }, (_, i) => `+line ${i + 1}`))
  it('that are many are those around the words, and the others are counted', () => {
    const parts = codeOf([long], [{ line: 10, text: 'This' }, { line: 30, text: 'That' }])
    expect(told(parts)).toEqual(['... 8', '9+line 9', '10+line 10 <This>', '11+line 11', '12+line 12', '... 16', '29+line 29', '30+line 30 <That>', '31+line 31', '32+line 32', '... 8'])
    expect(told(codeOf([long], [{ line: 10, text: 'This' }], { isAll: true }))).toHaveLength(40)
  })

  it('without words begin at the place that was named', () => {
    const shown = told(codeOf([long], [], { at: 20 }))
    expect([shown[0], shown[1], shown.at(-1)]).toEqual(['... 18', '19+line 19', '... 6'])
  })

  it('show what nobody would see as a sign, and words at a line that did not change go to the next one that did, never elsewhere', () => {
    expect(told(codeOf([hunk(1, 1, ['+a\u202Eb'])], []))[0]).toMatch(/^1\+a.*202E.*b$/)
    expect(told(codeOf([hunk(1, 1, [' a', '+b', ' c'])], [{ line: 1, text: 'near' }, { line: 90, text: 'nowhere' }]))).toEqual(['2+b <near>'])
  })
})

describe('lines that are only a comment', () => {
  const PY = hunk(1, 1, [' def drop(reply):', '+    """Drops what nobody can call.', '+', '+    The text stays.', '+    """', '+    # the marks', '+', '+    calls = []', '+    return calls  # none', ' '])
  const inPy = (h: DiffHunk, says: Array<{ line: number; text: string }> = [], isAll = false): string[] => told(codeOf([h], says, { file: 'app/a.py', isAll }))

  it('fold into the gaps, with the marks of a docstring and what stands in it, and can be opened', () => {
    expect(inPy(PY)).toEqual(['... 6', '8+calls = []', '9+return calls  # none'])
    expect(inPy(PY, [], true)).toHaveLength(8)
  })

  it('stay where words of Claude belong to them', () => {
    expect(inPy(PY, [{ line: 6, text: 'why' }])).toEqual(['... 4', '6+# the marks <why>', '... 1', '8+calls = []', '9+return calls  # none'])
  })

  it('stay when there is nothing else, as then they are the change', () => {
    expect(inPy(hunk(1, 1, [' a = 1', '-# old', '+# new', ' b = 2']))).toEqual(['-# old', '2+# new'])
  })

  it('are none that only looks like one: a text that is handed on, a string over several lines, a setting, a heading', () => {
    expect(inPy(hunk(1, 1, [' run(', '+    """', '+    # select', '+    select 1', '+    """', '+)']))).toHaveLength(5)
    expect(inPy(hunk(1, 1, ['+sql = """', '+# in the text', '+"""', '+go(sql)']))).toHaveLength(4)
    const as = (file: string, ...lines: string[]): string[] => told(codeOf([hunk(1, 1, lines.map((l) => `+${l}`))], [], { file }))
    expect(as('a.md', '# Title', 'text')).toHaveLength(2)
    expect(as('a.c', '#include <a.h>', 'int a;')).toHaveLength(2)
    expect(as('a.css', '#main {', '--gap: 1px;', '}')).toHaveLength(3)
    expect(as('a.sh', '#!/bin/sh', 'ls')).toHaveLength(2)
    expect(as('a.ts', 'const b = a', '* 2', '/* c */ go()')).toHaveLength(3)
    // The marks can stand in a text, and then nothing behind them is a comment.
    expect(as('b.ts', "const all = glob('src/**/*.ts')", 'go(all)', 'end()')).toHaveLength(3)
    expect(as('unknown.xyz', '# a', '// b', 'c')).toHaveLength(3)
  })

  it('are known in other languages too, over several lines and from their middle on', () => {
    const as = (file: string, ...lines: string[]): string[] => told(codeOf([hunk(1, 1, lines)], [], { file }))
    expect(as('a.ts', '+/** What it does.', '+ * More. */', '+// why', '+go()')).toEqual(['... 3', '4+go()'])
    expect(as('a.go', ' /*', '+ from the middle', '+*/', '+go()')).toEqual(['... 2', '4+go()'])
    expect(as('a.tsx', '+{/* what */}', '+<A />')).toEqual(['... 1', '2+<A />'])
    expect(as('a.sql', '+-- why', '+select 1')).toEqual(['... 1', '2+select 1'])
    expect(as('Dockerfile', '+# why', '+RUN ls')).toEqual(['... 1', '2+RUN ls'])
  })

  it('do not count among the lines that are too many, and none of them stands around an explained one', () => {
    const many = hunk(0, 1, Array.from({ length: 30 }, (_, i) => (i % 2 === 0 ? `+# ${i + 1}` : `+line ${i + 1}`)))
    expect(told(codeOf([many], [{ line: 10, text: 'This' }], { file: 'a.py' })).filter((l) => !l.startsWith('...'))).toHaveLength(15)
    const more = hunk(0, 1, Array.from({ length: 60 }, (_, i) => (i % 2 === 0 ? `+# ${i + 1}` : `+line ${i + 1}`)))
    expect(told(codeOf([more], [{ line: 20, text: 'This' }], { file: 'a.py' }))).toEqual(['... 17', '18+line 18', '... 1', '20+line 20 <This>', '... 1', '22+line 22', '... 1', '24+line 24', '... 36'])
  })
})

describe('the parts of the start in a box', () => {
  const chips = [{ text: 'a' }, { text: 'b' }, { text: 'c' }]
  const story = (now: object, ends: object[]): BoardStory => ({ start: { text: 's', chips }, now: { text: 'n', ...now }, columns: ends.map((e) => ({ who: 'w', now: { text: 'e', ...e } })), explains: [], tests: [] })
  const shown = (s: BoardStory): string[] => chipsIn(s, 'now').map((c) => `${c.isGone ? '-' : ''}${c.chip.text}`)

  it('are what is dropped, and what is kept only when no end has it', () => {
    expect(shown(story({ keeps: [0], drops: [1] }, [{ keeps: [0] }]))).toEqual(['-b'])
    expect(shown(story({ keeps: [0, 2], drops: [1] }, [{ keeps: [0] }, {}]))).toEqual(['c', '-b'])
    expect(shown(story({ keeps: [0] }, [{}]))).toEqual(['a'])
    // Before only keeps what stands in the start right beside it.
    const before = { ...story({}, []), before: { text: 'b', keeps: [0], drops: [1] } }
    expect(chipsIn(before, 'before').map((c) => [c.chip.text, c.isGone])).toEqual([['b', true]])
    expect(chipsIn(story({}, [{ keeps: [0] }]), 'now-0').map((c) => c.chip.text)).toEqual(['a'])
    expect(chipsIn(story({ keeps: [7] }, []), 'now')).toEqual([])
  })
})

describe('the real thing in a box', () => {
  const story = (now: Partial<StoryBox>, ends: Array<Partial<StoryBox>>): BoardStory => ({ start: { text: 's', chips: [{ text: 'Table for 4', real: 'booking' }] }, now: { text: 'n', ...now }, columns: ends.map((e) => ({ who: 'w', now: { text: 'e', ...e } })), explains: [], tests: [] })
  const real = (s: BoardStory): Array<string | undefined> => (['now', 'now-0', 'now-1'] as const).map((id) => realOf(s, id))

  it('is left out where a part of the start in the same box says the same', () => {
    expect(real(story({ real: 'x' }, [{ real: '"Table for 4"', keeps: [0] }, { real: 'booking', keeps: [0] }]))).toEqual(['x', undefined, undefined])
    expect(real(story({}, [{ real: 'Table for 4' }]))[1]).toBe('Table for 4')
  })

  it('is left out where the box beside it says the same, and the end keeps it', () => {
    expect(real(story({ real: 'mail_kept=True' }, [{ real: 'a title' }, { real: 'count=2, mail_kept=True' }]))).toEqual([undefined, 'a title', 'count=2, mail_kept=True'])
    expect(real(story({}, [{ real: 'mail waits' }, { real: 'Mail waits' }]))).toEqual([undefined, 'mail waits', undefined])
    // Only whole words are the same.
    expect(real(story({ real: 'mail' }, [{ real: 'mailbox' }]))[0]).toBe('mail')
  })
})

describe('what goes in and out', () => {
  const n = (over: Partial<BoardNeighbour>): BoardNeighbour => ({ name: 'Storage', kind: 'outside', in: [], out: [], wrong: [], ...over })
  const service = (calledBy: BoardNeighbour[], calls: BoardNeighbour[]): BoardService => ({ name: 'Export', kind: 'service', before: [], now: [], facts: [], calledBy, calls })

  it('is what changed, by the way that it goes and by whom, and never more than there is room for', () => {
    const s = service([n({ name: 'Night job', in: [{ name: 'night', before: 'x', now: 'x' }], out: [{ name: 'result', before: 'failed', now: 'done', fails: true }] })], [n({ in: [{ name: 'tries', now: '5' }], out: [{ name: 'status', before: '503', now: '503, then 200' }] })])
    expect(valuesOf(s)).toEqual([
      { who: 'To Night job', name: 'result', before: 'failed', now: 'done', fails: true },
      { who: 'To Storage', name: 'tries', now: '5' },
      { who: 'From Storage', name: 'status', before: '503', now: '503, then 200' },
      // Where there is room, what stayed the same: somebody could ask for it.
      { who: 'From Night job', name: 'night', before: 'x', now: 'x', isSame: true }
    ])
    // Not more than two of them, and what is set comes before what is passed.
    const calm = { ...service([], [n({ in: [{ name: 'a', now: '1' }, ...['b', 'c'].map((name) => ({ name, before: '1', now: '1' }))] })]), facts: [{ name: 'Servers', before: '4', now: '4' }] }
    expect(valuesOf(calm).map((r) => r.name)).toEqual(['a', 'Servers', 'b'])
    const many = service([], [n({ in: Array.from({ length: 4 }, (_, i) => ({ name: `a${i}`, now: '1' })), out: [{ name: 'z', before: 'no', now: 'yes', fails: true }] })])
    expect(valuesOf(many).map((r) => r.name)).toEqual(['a0', 'a1', 'a2', 'z'])
  })

  it('has the settings of the part itself too, as these can be all that changed, and is nothing when nothing did', () => {
    const facts = [{ name: 'Servers', before: '4', now: '4' }, { name: 'Time to finish', before: '0 s', now: '60 s', fails: true as const }, { name: 'Region' }]
    expect(valuesOf({ ...service([], []), facts })).toEqual([{ name: 'Time to finish', before: '0 s', now: '60 s', fails: true }, { name: 'Servers', before: '4', now: '4', isSame: true }])
    expect(valuesOf({ ...service([n({ in: [{ name: 'night', before: 'x', now: 'x' }] })], []), facts: [facts[0]!] })).toEqual([])
  })
})

describe('the files of the change', () => {
  const f = (path: string, added: number, removed = 0): { path: string; state: 'changed'; added: number; removed: number } => ({ path, state: 'changed', added, removed })
  const all = [f('src/a.ts', 5), f('src/large.ts', 90, 9), f('src/here.ts', 2), f('tests/a.test.ts', 41), f('src/note.ts', 1, 1)]
  const names = (files: Parameters<typeof filesOf>[0], o: Parameters<typeof filesOf>[1] = {}): [string[], number, number] => {
    const { shown, comments, more } = filesOf(files, o)
    return [shown.map((x) => x.path), comments, more]
  }

  it('are two by their name: the one where it changed, then the tests or the largest, and the others are counted', () => {
    expect(names(all, { place: 'src/here.ts' })).toEqual([['src/here.ts', 'tests/a.test.ts'], 0, 3])
    expect(names(all)).toEqual([['src/large.ts', 'tests/a.test.ts'], 0, 3])
    expect(names(all.slice(0, 3), { place: 'src/here.ts' })).toEqual([['src/here.ts', 'src/large.ts'], 0, 1])
    expect(names([f('tests/a.test.ts', 1)], { place: 'gone.ts' })).toEqual([['tests/a.test.ts'], 0, 0])
    expect(names([])).toEqual([[], 0, 0])
  })

  it('in which only comments differ are counted by themselves', () => {
    expect(names(all, { place: 'src/here.ts', onlyComments: new Set(['src/note.ts', 'src/a.ts']) })).toEqual([['src/here.ts', 'tests/a.test.ts'], 2, 1])
  })
})

describe('the state line', () => {
  const pull = (over: Partial<OwnPull> = {}): OwnPull => ({ name: 'acme/shop #12', state: 'open', head: 'b', readAt: 5, ...over })
  const known = (over: Partial<Known> = {}): Known => ({ pull: pull(), isPullOfNow: true, newTests: 0, tests: 'none', ...over })
  const chip = (k: Known): string | undefined => stateOf(k).chip
  const items = (k: Known): string[] => stateOf(k).items.map((i) => `${i.sign === 'good' ? '✓ ' : i.sign === 'bad' ? '✕ ' : ''}${i.text}`)

  it('says how the pull request stood, and never that it is shipped', () => {
    expect(chip(known())).toBe('Not merged yet · PR #12 is open')
    expect(chip(known({ pull: pull({ decision: 'waits' }) }))).toBe('Not merged yet · PR #12 needs a review')
    expect(chip(known({ pull: pull({ decision: 'approved' }) }))).toBe('Not merged yet · PR #12 is approved')
    expect(chip(known({ pull: pull({ decision: 'changes' }) }))).toBe('Not merged yet · PR #12 has changes to make')
    expect(chip(known({ pull: pull({ state: 'draft', decision: 'waits' }) }))).toBe('Not merged yet · PR #12 is a draft')
    expect(chip(known({ pull: pull({ state: 'merged' }) }))).toBe('Merged · PR #12')
    expect(chip(known({ pull: pull({ state: 'closed' }) }))).toBe('PR #12 was closed without a merge')
  })

  it('without a look at the pull request says nothing of it, and says so when there is none', () => {
    expect(chip(known({ pull: undefined }))).toBeUndefined()
    expect(chip(known({ pull: 'none' }))).toBe('No pull request yet')
  })

  it('says that the checks passed only when there are some and all of them did, and of which commit when it is another one', () => {
    const checks = (passed: number, failed = 0, running = 0): string[] => items(known({ pull: pull({ checks: { passed, failed, running } }) }))
    expect(checks(3)).toEqual(['✓ checks passed'])
    expect(checks(3, 1)).toEqual(['✕ 1 of 4 checks failed'])
    expect(checks(3, 0, 2)).toEqual(['2 of 5 checks still run'])
    expect(checks(0)).toEqual([])
    expect(items(known())).toEqual([])
    // It is green only for the code that lies here. Where nobody can tell, it says of what they passed.
    const passed = pull({ checks: { passed: 3, failed: 0, running: 0 } })
    expect(items(known({ isPullOfNow: false, pull: passed }))).toEqual(['checks passed, but this folder has other code'])
    expect(items(known({ isPullOfNow: undefined, pull: passed }))).toEqual(['checks passed on what was pushed'])
    expect(items(known({ pull: undefined }))).toEqual([])
  })

  it('counts the new tests, and says how they went only when the app saw it on this very code', () => {
    expect(items(known({ newTests: 3 }))).toEqual(['3 new tests'])
    expect(items(known({ newTests: 1, tests: 'passed' }))).toEqual(['1 new test', '✓ tests passed on this code'])
    expect(items(known({ tests: 'failed' }))).toEqual(['✕ tests failed on this code'])
    for (const tests of ['part', 'old', 'unsure', 'running', 'looking', 'failed-before', 'failed-last'] as const) expect(items(known({ tests })).join()).not.toMatch(/✓/)
  })
})

it('the key words of a sentence stand in it once, and one that is not there marks nothing', () => {
  expect(partsOf('Takes it for the end and gives up', 'gives up')).toEqual(['Takes it for the end and ', 'gives up', ''])
  expect(partsOf('Gives up', 'lost')).toEqual(['Gives up', '', ''])
  expect(partsOf('Gives up', undefined)).toEqual(['Gives up', '', ''])
})

describe('the lines of one step', () => {
  const rows = (from: number, n: number): DiffHunk => ({ oldStart: from, oldLines: 0, newStart: from, newLines: n, head: '', lines: Array.from({ length: n }, (_, i) => `+line ${from + i}`) })
  const shown = (look: object, explains: Array<{ line: number; text: string }> = []): Array<number | string | undefined> => codeOf([rows(5, 40), rows(110, 3), rows(130, 2)], explains, { file: 'a.ts', ...look }).flatMap((p): Array<number | string | undefined> => ('rows' in p ? p.rows.map((r) => r.at) : [`${p.hidden} more`]))

  it('are its own, and of the rest of the file stands only how many there are', () => {
    expect(shown({ at: 100, to: 120 })).toEqual(['40 more', 110, 111, 112, '2 more'])
    expect(shown({ at: 100, to: 120, isAll: true })).toHaveLength(47)
    expect(shown({ at: 50, to: 60 })).toEqual(['45 more'])
    const went = codeOf([{ ...rows(20, 0), lines: [' }', '-  gone()', ' }'] }, rows(40, 2)], [], { file: 'a.ts', at: 18, to: 21 })
    expect(went).toEqual([{ rows: [expect.objectContaining({ sign: '-' })] }, { hidden: 2 }])
  })

  it('have beside them only a line of the rest that has words', () => {
    expect(shown({ at: 100, to: 120 }, [{ line: 7, text: 'Here' }])).toEqual(expect.arrayContaining([7, 110]))
    expect(shown({ at: 100, to: 120 }, [{ line: 7, text: 'Here' }])).not.toContain(8)
  })
})

describe('the words of a line, once the code is another one', () => {
  const hunk: DiffHunk = { oldStart: 1, oldLines: 1, newStart: 1, newLines: 5, head: '', lines: ['+new', '+newer', ' one', '+two()', '+three()'] }
  it.each([
    ['a.py', '#   late:    the parcel came after its day'],
    ['a.py', '# or none at all. Weighed, not opened: the limit is on parcels,'],
    ['a.ts', '// note: the first one wins'],
    ['a.go', '// http://example.com/why says more'],
    ['a.yaml', '# default: two of them']
  ])('%s: a word with a colon is only words: %s', (file, line) => {
    expect(commentReader(file)(line)).toBe(true)
  })

  it.each([
    ['a.py', '# type: ignore'],
    ['a.py', '# pylint: disable=broad-except'],
    ['a.py', '# fmt: off'],
    ['a.go', '//go:embed page.html'],
    ['Dockerfile', '# escape=`'],
    ['a.rb', '# frozen_string_literal: true'],
    ['a.yaml', '# yaml-language-server: $schema=https://example.com/s.json'],
    ['a.tf', '#tfsec:ignore:aws-s3-enable-versioning'],
    ['a.swift', '// swiftlint:disable force_cast'],
    ['a.js', '/* global shop */']
  ])('%s: what a tool reads is code: %s', (file, line) => {
    expect(commentReader(file)(line)).toBe(false)
  })

  it('go along with it, and stand at no line when it is gone', () => {
    const say = (line: number, text?: string): { file: string; line: number; text: string; print?: string } => ({ file: 'a.ts', line, text: 'x', ...(text !== undefined && { print: linePrint(text) }) })
    expect(placedIn([hunk], [say(2, 'two()'), say(4, '  two()'), say(3, 'four()'), say(1, 'one'), say(5)]).map((e) => [e.line, e.isLost ?? false])).toEqual([[4, false], [4, false], [3, true], [3, false], [5, false]])
  })
})

it('checks that were all skipped have not passed', () => {
  const pull: OwnPull = { name: 'acme/shop #12', state: 'open', head: 'b', readAt: 1, checks: { passed: 0, failed: 0, running: 0, skipped: 2 } }
  const items = (checks: OwnPull['checks']): unknown => stateOf({ pull: { ...pull, checks: checks! }, isPullOfNow: true, newTests: undefined, tests: 'none' as Known['tests'] }).items
  expect(items(pull.checks)).toEqual([{ text: 'checks skipped' }])
  expect(items({ passed: 1, failed: 0, running: 0, skipped: 2 })).toEqual([{ text: 'checks passed', sign: 'good' }])
  expect(items({ passed: 1, failed: 1, running: 0, skipped: 2 })).toEqual([{ text: '1 of 4 checks failed', sign: 'bad' }])
})

it('a comment that steers a tool is not "only a comment"', () => {
  const is = (file: string, line: string): boolean => isOnlyComments([hunk(1, 1, [`-${line} a`, `+${line} b`])], file)
  for (const [file, line] of [['a.go', '//go:build'], ['a.go', '// +build'], ['Dockerfile', '# syntax=docker'], ['a.py', '# type: ignore'], ['a.py', '# noqa'], ['a.ts', '// @ts-expect-error'], ['a.ts', '/* eslint-disable */'], ['a.ts', '// prettier-ignore'], ['a.rb', '# frozen_string_literal: true']]) expect(is(file!, line!), line).toBe(false)
  for (const [file, line] of [['a.go', '// It waits'], ['a.py', '# Why: it waits']]) expect(is(file!, line!), line).toBe(true)
})
