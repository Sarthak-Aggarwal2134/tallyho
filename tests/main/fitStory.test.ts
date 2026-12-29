// From what Claude answered to the story of a board: only what holds together, with places that are there, and no number without where it stands.
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { STORY_CHARS, STORY_LIMITS, type Board, type BoardStory } from '@shared/board'
import { openBoardFile } from '../../src/main/board/boardFile'
import { BOARD_PROMPT } from '../../src/main/board/boardPrompt'
import { fitBoard } from '../../src/main/board/fitBoard'
import { fitStory } from '../../src/main/board/fitStory'
import { createPlaceLook } from '../../src/main/board/places'

type Raw = Record<string, unknown>
let folder: string
beforeAll(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), 'td-story-')))
  await mkdir(join(folder, 'src'))
  await mkdir(join(folder, 'tests'))
  await writeFile(join(folder, 'src/mail.ts'), 'x\n'.repeat(30))
  await writeFile(join(folder, 'tests/mail.test.ts'), 'x\n'.repeat(30))
})
afterAll(() => rm(folder, { recursive: true, force: true, maxRetries: 5 }))

const GOOD: Raw = {
  start: { text: 'A guest books a table. The mail service answers:', key: 'books a table', chips: [{ text: 'Table for 4', real: 'booking' }, { text: 'Too many mails', real: '429' }], note: 'On busy evenings.' },
  before: { who: 'Booking desk', text: 'Drops the mail and goes on', key: 'Drops the mail', how: 'It takes the refusal for the last word.', real: 'mail not sent', drops: ['Table for 4'] },
  now: { who: 'Booking desk', text: 'Keeps the mail and sends it later', key: 'Keeps the mail', file: 'src/mail.ts', line: 12, keeps: ['Table for 4'] },
  ends: [{ who: 'The guest', verb: 'gets', before: { text: 'No mail', is: 'bad', means: 'Some booked twice.' }, now: { text: 'The mail, a minute later', is: 'good', keeps: ['Table for 4'] } }, { who: 'The team', now: { text: 'One line in the log', real: 'mail waits' } }],
  size: { text: '31 guests got no mail in May.', key: '31 guests', from: 'the log of May' },
  risk: { text: 'Mails that wait are lost when the program restarts.', example: 'a restart at noon', file: 'src/mail.ts', line: 20, test: { none: true } },
  other: { when: 'If the address is wrong', text: 'It is dropped as before.' },
  stays: 'The words of the mail.',
  whyHere: 'Every mail goes through this function',
  explains: [{ file: 'src/mail.ts', line: 12, text: 'puts the mail back' }, { file: 'src/mail.ts', line: 14, text: 'waits a minute' }],
  know: { text: 'The mail service counts per minute, not per hour.', by: 'author' },
  tests: [{ says: 'A mail that was refused is sent later', file: 'tests/mail.test.ts', line: 3 }]
}
const boardOf = async (story: unknown, more: Raw = {}): Promise<Board> => {
  const drawn = await fitBoard({ headline: 'x', services: [{ name: 'Booking desk', story }], ...more }, createPlaceLook(folder))
  if (drawn?.kind !== 'board') throw new Error('no board')
  return drawn.board
}
const storyOf = async (over: Raw = {}): Promise<BoardStory | undefined> => (await boardOf({ ...GOOD, ...over })).services[0]!.story

describe('a good story', () => {
  it('stays as it is, with its chips by their number', async () => {
    expect(await storyOf()).toEqual({
      start: GOOD['start'],
      before: { who: 'Booking desk', text: 'Drops the mail and goes on', key: 'Drops the mail', note: 'It takes the refusal for the last word.', real: 'mail not sent', drops: [0] },
      now: { who: 'Booking desk', text: 'Keeps the mail and sends it later', key: 'Keeps the mail', file: 'src/mail.ts', line: 12, keeps: [0] },
      columns: [{ who: 'The guest', verb: 'gets', before: { text: 'No mail', note: 'Some booked twice.', is: 'bad' }, now: { text: 'The mail, a minute later', is: 'good', keeps: [0] } }, { who: 'The team', now: { text: 'One line in the log', real: 'mail waits' } }],
      size: { text: '31 guests got no mail in May.', key: '31 guests', from: 'the log of May' },
      risk: { text: 'Mails that wait are lost when the program restarts.', example: 'a restart at noon', file: 'src/mail.ts', line: 20, test: 'none' },
      other: { when: 'the address is wrong', text: 'It is dropped as before.' },
      stays: 'The words of the mail.',
      whyHere: 'Every mail goes through this function',
      explains: (GOOD['explains'] as object[]).map((e) => ({ ...e, print: expect.any(String) })),
      know: GOOD['know'],
      tests: GOOD['tests']
    })
  })

  it('is on the disk as it was, also for the next start of the app', async () => {
    const board = await boardOf(GOOD, { casesOf: 'the mail service', oftenIn: 'in May', cases: [{ when: 'is busy', before: 'no mail', now: 'a mail', was: 'bad', is: 'good', often: '31', test: { file: 'tests/mail.test.ts', line: 3 } }, { when: 'restarts', before: 'no mail', now: 'no mail, and nobody knows', isRisk: true, test: { none: true } }] })
    const file = await openBoardFile(folder, 'T1')
    await file.save({ drawnAt: 1, drawn: { kind: 'board', board } })
    expect((await openBoardFile(folder, 'T1')).kept!.drawn).toEqual({ kind: 'board', board })
    expect(board.cases).toEqual([{ when: 'is busy', before: 'no mail', now: 'a mail', was: 'bad', is: 'good', often: '31', test: { file: 'tests/mail.test.ts', line: 3 } }, { when: 'restarts', before: 'no mail', now: 'no mail, and nobody knows', isRisk: true, test: 'none' }])
    expect([board.casesOf, board.oftenIn]).toEqual(['the mail service', 'in May'])
  })
})

describe('what does not hold together', () => {
  it.each([[undefined], [null], ['x'], [{}], [{ ...GOOD, start: undefined }], [{ ...GOOD, now: { who: 'x' } }], [{ ...GOOD, start: { chips: [{ text: 'x' }] } }]])('is no story, and the board stays: %j', async (story) => {
    const board = await boardOf(story)
    expect(board.services[0]).not.toHaveProperty('story')
  })

  it('an end without its lane goes, and a column without an end', async () => {
    const s = (await storyOf({ before: undefined, ends: [...(GOOD['ends'] as Raw[]), { who: 'Nobody' }] }))!
    expect(s.before).toBeUndefined()
    expect(s.columns).toEqual([{ who: 'The guest', verb: 'gets', now: expect.anything() }, { who: 'The team', now: expect.anything() }])
  })

  it('words that only say the sentence again go, and so does a word on the end that nobody knows', async () => {
    const s = (await storyOf({ now: { text: 'Keeps the mail', how: 'Keeps the mail' }, ends: [{ who: 'The disk', verb: 'has', now: { text: 'Room', is: 'great', means: 'Room' } }] }))!
    expect([s.now, s.columns]).toEqual([{ text: 'Keeps the mail' }, [{ who: 'The disk', verb: 'has', now: { text: 'Room' } }]])
  })

  it('something new has no ends before', async () => {
    const s = (await storyOf({ kind: 'new' }))!
    expect([s.kind, s.before?.text, s.columns.map((c) => c.before)]).toEqual(['new', 'Drops the mail and goes on', [undefined, undefined]])
  })

  it('key words that do not stand in the sentence go, and a chip that is not in the start', async () => {
    const s = (await storyOf({ now: { text: 'Keeps it', key: 'drops', keeps: ['Table for 4', 'Table for 5', 7], drops: ['table for 4', 'Too many mails'] } }))!
    expect(s.now).toEqual({ text: 'Keeps it', keeps: [0], drops: [1] })
  })

  it('a place that is not there goes, and with it the words that explain it, or the test that is said to stand there', async () => {
    const s = (await storyOf({ now: { text: 'Keeps it', file: 'src/mail.ts', line: 999 }, explains: [{ file: 'src/mail.ts', line: 999, text: 'x' }, { file: 'src/gone.ts', line: 1, text: 'x' }, { file: 'src/mail.ts', text: 'no line' }, { file: 'src/mail.ts', line: 2, text: 'there' }], tests: [{ says: 'x', file: 'tests/gone.test.ts', line: 1 }, { says: 'y', file: 'tests/mail.test.ts', line: 4 }], risk: { text: 'It can', test: { file: 'tests/gone.test.ts', line: 1 } } }))!
    expect(s.now).toEqual({ text: 'Keeps it' })
    expect(s.explains).toEqual([{ file: 'src/mail.ts', line: 2, text: 'there', print: expect.stringMatching(/^[0-9a-f]{12}$/) }])
    expect(s.tests).toEqual([{ says: 'y', file: 'tests/mail.test.ts', line: 4 }])
    expect(s.risk).toEqual({ text: 'It can' })
  })
})

describe('numbers', () => {
  it('stand there only with where they are from', async () => {
    expect((await storyOf({ size: { text: '31 guests got no mail.' } }))!.size).toBeUndefined()
    expect((await storyOf({ size: { text: 'Many guests got no mail.', from: 'the log' } }))!.size).toBeUndefined()
    expect((await boardOf(GOOD, { cases: [{ when: 'a', now: 'b', often: 'often' }] })).cases[0]).toEqual({ when: 'a', now: 'b' })
  })

  it('has of a case what follows from it, and not when that is what happens once more', async () => {
    const { cases } = await boardOf(GOOD, { cases: [{ when: 'a', before: 'x', now: 'One mail', means: 'Nobody books a second table.' }, { when: 'b', now: 'One mail', means: 'One mail' }, { when: 'c', before: 'No mail', means: 'word '.repeat(60) }] })
    expect(cases.map((c) => c.note)).toEqual(['Nobody books a second table.', undefined, expect.stringMatching(/^word .*…$/)])
    expect(cases[2]!.note!.length).toBeLessThanOrEqual(STORY_CHARS.note)
  })

  const faster = (measure: unknown): Promise<BoardStory | undefined> => storyOf({ kind: 'faster', measure })
  it('of something faster are measured with something and by somebody, or it says that nobody has', async () => {
    const good = { what: 'Time for one mail', unit: 'ms', before: 900, now: 120, how: 'the same 200 mails', by: 'the author' }
    expect((await faster(good))!.measure).toEqual(good)
    for (const bad of [undefined, { none: true }, { ...good, by: undefined }, { ...good, how: '' }, { ...good, now: 'fast' }, { ...good, before: -1 }, { ...good, unit: undefined }]) expect((await faster(bad))!.measure).toBe('none')
    expect((await storyOf({ measure: good }))!.measure).toBeUndefined()
  })

  it('without a measured gain no end of something faster is called good', async () => {
    const how = async (measure: unknown): Promise<unknown[]> => (await faster(measure))!.columns.map((c) => c.now?.is)
    const m = { what: 'Time', unit: 'ms', before: 900, now: 120, how: 'x', by: 'y' }
    expect(await how(m)).toEqual(['good', undefined])
    expect(await how({ none: true })).toEqual([undefined, undefined])
    expect(await how({ ...m, now: 950 })).toEqual([undefined, undefined])
  })
})

it('a risk that was looked for and not found is another thing than one that is not told', async () => {
  expect((await storyOf({ risk: { none: true } }))!.risk).toBe('none')
  expect((await storyOf({ risk: undefined }))!.risk).toBeUndefined()
  expect((await storyOf({ risk: { example: 'x' } }))!.risk).toBeUndefined()
})

it('the example that Claude is shown goes through whole: nothing of it is cut or left out', async () => {
  const shown = JSON.parse(/## An example[^`]*```\n([^`]+)```/.exec(BOARD_PROMPT)![1]!) as Raw
  const story = (await fitStory(shown, async (file, line) => ({ ...(typeof file === 'string' && { file }), ...(typeof line === 'number' && { line }) }), async (s) => ({ name: s.name as string, file: s.file as string, line: s.line as number, to: (s.line as number) + 20, ...(s.library !== undefined ? { library: { name: s.library as string } } : { isChanged: true as const }) })))!
  expect(JSON.stringify(story)).not.toContain('…')
  expect(Object.keys(story).toSorted()).toEqual([...Object.keys(shown).filter((k) => k !== 'ends'), 'columns'].toSorted())
  // Each box says more than its first sentence, and each end is headed by who it is.
  expect([story.start.note, story.before!.note, story.now.note, ...story.columns.flatMap((c) => [c.verb, c.before!.note, c.now!.note])].filter(Boolean)).toHaveLength(9)
  expect([story.before!.key, story.now.key, story.columns[0]!.now!.keeps, story.columns.length, story.explains.length, story.risk]).toEqual(['drops the mail', 'sends it a minute later', [0], 2, 2, expect.objectContaining({ test: 'none' })])
  const { path } = story
  expect(path!.steps.map((s) => [s.name, s.before, s.now, s.key !== undefined])).toEqual([['confirmBooking', 'ran', 'ran', false], ['sendMail', 'ran', 'ran', false], ['post', 'stopped', 'ran', true], ['putBack', 'absent', 'ran', false], ['markSent', 'skipped', 'ran', false]])
  expect([path!.caught, path!.tested]).toEqual([0, { from: 1, to: 4, says: 'The real mail-client runs. Only the mail service is a stand-in.' }])
})

it('says when Claude told a path and none could be made of it, and nothing when there was none', async () => {
  const none = async (): Promise<undefined> => undefined
  const place = async (): Promise<object> => ({})
  const raw = { start: { text: 'A guest books' }, now: { text: 'Keeps it' } }
  const lost = async (path: unknown): Promise<unknown> => (await fitStory({ ...raw, path }, place, none))!.isPathLost
  expect(await lost({ steps: [{ name: 'a', file: 'a.ts', line: 1, before: 'ran', now: 'ran' }] })).toBe(true)
  for (const path of [undefined, {}, { steps: [] }, { steps: 'x' }]) expect(await lost(path)).toBeUndefined()
})

it('keeps to its limits, in plain text', async () => {
  const long = (first: string): string => `${first} ${'word '.repeat(100)}`
  const box = { who: long('w'), text: long('t'), real: long('r'), note: long('n'), how: long('h'), means: long('m') }
  const s = (await storyOf({
    start: { ...box, chips: Array.from({ length: 9 }, (_, i) => ({ text: long(`${i}`), real: long('r') })) },
    before: { ...box, text: '<b>Drops</b>\u202e it\nnow' },
    now: box,
    ends: Array.from({ length: 5 }, () => ({ who: long('w'), verb: long('v'), before: box, now: box })),
    explains: Array.from({ length: 20 }, () => ({ file: 'src/mail.ts', line: 1, text: long('e') })),
    tests: Array.from({ length: 20 }, () => ({ says: long('s'), file: 'tests/mail.test.ts', line: 1 }))
  }))!
  expect([s.start.chips.length, s.columns.length, s.explains.length, s.tests.length]).toEqual([STORY_LIMITS.chips, STORY_LIMITS.columns, STORY_LIMITS.explains, STORY_LIMITS.tests])
  expect(s.before!.text).toBe('<b>Drops</b> it now')
  for (const [text, most] of [[s.start.text, STORY_CHARS.start], [s.start.chips[0]!.text, STORY_CHARS.chip], [s.now.text, STORY_CHARS.does], [s.now.who!, STORY_CHARS.who], [s.now.real!, STORY_CHARS.real], [s.start.note!, STORY_CHARS.note], [s.now.note!, STORY_CHARS.note], [s.columns[0]!.now!.note!, STORY_CHARS.means], [s.columns[0]!.verb!, STORY_CHARS.verb], [s.columns[0]!.now!.text, STORY_CHARS.end], [s.explains[0]!.text, STORY_CHARS.explain], [s.tests[0]!.says, STORY_CHARS.test]] as const) expect(text.length).toBeLessThanOrEqual(most)
  // What follows for somebody has room for a second sentence, and only that.
  expect(s.columns[0]!.now!.note!.length).toBeGreaterThan(STORY_CHARS.note)
})
