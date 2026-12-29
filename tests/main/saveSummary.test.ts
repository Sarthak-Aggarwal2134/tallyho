// What Claude sends with update_summary and what of it is saved: with the real store, in a folder of its own.
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MAX_AFFECTED, summaryAndNotesInputSchema } from '@shared/summary'
import { ticketDir } from '../../src/main/paths'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { saveSummary } from '../../src/main/testing/notes'

const five = { why: { short: 'a' }, what: { short: 'b' }, sideEffects: { short: 'c' }, architecture: { short: 'd' }, impact: { short: 'e' } }
const place = { place: 'Nightly export', effect: 'changes', what: 'It tries again', evidence: 'Read export.ts:42' }
const story = { headline: 'One failed upload loses nothing', scenes: [{ when: 'Storage fails once', steps: [{ side: 'after', kind: 'again', text: 'It tries again' }] }] }

let root: string
let store: TicketStore
let clock: number
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-save-'))
  store = createTicketStore(root)
  clock = 100
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

const path = (): string => join(ticketDir(root, 'T'), 'summary.json')
const onDisk = async (): Promise<Record<string, unknown>> => JSON.parse(await readFile(path(), 'utf8')) as Record<string, unknown>
const put = async (text: string): Promise<void> => {
  await mkdir(dirname(path()), { recursive: true })
  await writeFile(path(), text)
}
/** As the tool does it: the call goes through its schema first. */
const send = async (call: object): Promise<string> => saveSummary(store, 'T', summaryAndNotesInputSchema.parse(call), ++clock, true)

describe('two calls at once', () => {
  it('are taken in turn, and neither loses what the other has sent', async () => {
    for (let i = 0; i < 20; i++) {
      await rm(ticketDir(root, 'T'), { recursive: true, force: true, maxRetries: 5 })
      await send(five)
      await Promise.all([send({ affected: [place] }), send({ story })])
      expect(await store.readSummary('T')).toMatchObject({ affected: [place], story })
    }
  })
})

describe('a summary.json that cannot be read', () => {
  it.each(['{ "why": ', '{"why": 1}', '[]', ''])('is copied before it is replaced, and Claude and the user are told: %j', async (damaged) => {
    await put(damaged)
    const said = await send(five)
    const [copy, ...more] = (await readdir(ticketDir(root, 'T'))).filter((f) => f.startsWith('summary.json.bak-'))
    expect(more).toEqual([])
    expect(await readFile(join(ticketDir(root, 'T'), copy!), 'utf8')).toBe(damaged)
    expect((await stat(join(ticketDir(root, 'T'), copy!))).mode & 0o077).toBe(0)
    expect(await store.readSummary('T')).toMatchObject(five)
    expect(said).toContain(`could not be read, so it is kept as ${copy}`)
    expect(store.settingsNotices().join()).toContain(copy)
    // What is there now can be read, so the next call makes no copy.
    expect(await send({ what: { short: 'new' } })).toBe('Summary updated.')
    expect((await readdir(ticketDir(root, 'T'))).filter((f) => f.includes('.bak-'))).toEqual([copy])
  })

  it('stays as it is after a call with only some of the fields', async () => {
    await put('{ "why": ')
    await expect(send({ what: { short: 'new' } })).rejects.toThrow(/cannot be read.*send all five fields\. Missing: why, sideEffects, architecture, impact/)
    expect(await readFile(path(), 'utf8')).toBe('{ "why": ')
    expect(await readdir(ticketDir(root, 'T'))).toEqual(['summary.json'])
  })

  it('is not replaced when nothing can be read at its place', async () => {
    await mkdir(path(), { recursive: true })
    await expect(send(five)).rejects.toThrow('tickets/T/summary.json could not be read')
    expect(await readdir(ticketDir(root, 'T'))).toEqual(['summary.json'])
  })
})

describe('a summary.json of a newer version', () => {
  const newer = {
    ...five,
    why: { short: 'a', mood: 'glad' },
    affected: [place, { ...place, place: 'Invoice', effect: 'faster', by: 3 }, { place: 'Nothing else' }],
    story: { ...story, tempo: 'slow', scenes: [{ ...story.scenes[0], steps: [...story.scenes[0]!.steps, { side: 'after', kind: 'rocket', text: 'It flies', glow: true }, { side: 'later', kind: 'done', text: 'x' }] }] },
    weather: { is: 'fine' },
    updatedAt: 1
  }

  it('is read entry by entry: an unknown effect is unclear, an unknown kind is other, and what cannot be read is left out alone', async () => {
    await put(JSON.stringify(newer))
    const read = await store.readSummary('T')
    expect(read?.affected).toEqual([place, { ...place, place: 'Invoice', effect: 'unclear' }])
    expect(read?.story?.scenes[0]?.steps).toEqual([...story.scenes[0]!.steps, { side: 'after', kind: 'other', text: 'It flies' }])
  })

  it('keeps all that it had after a call about something else', async () => {
    await put(JSON.stringify(newer))
    expect(await send({ what: { short: 'new' } })).toBe('Summary updated.')
    expect(await onDisk()).toEqual({ ...newer, what: { short: 'new' }, affectedAt: 1, storyAt: 1, updatedAt: clock })
    // A list that is sent takes the place of the one before, and of nothing else.
    await send({ affected: [place] })
    expect(await onDisk()).toEqual({ ...newer, what: { short: 'new' }, affected: [place], affectedAt: clock, storyAt: 1, updatedAt: clock })
  })

  it('a list or a story of which nothing can be read counts as not there: an empty one would say that nothing is affected', async () => {
    await put(JSON.stringify({ ...newer, affected: [{ area: 'x' }], story: { headline: 'h', scenes: [{ when: 'w', steps: [{ side: 'later' }] }] } }))
    const read = await store.readSummary('T')
    expect(read).toMatchObject({ why: { short: 'a' } })
    expect([read?.affected, read?.story]).toEqual([undefined, undefined])
  })
})

describe('the times of what the change affects and of its story', () => {
  const times = async (): Promise<unknown[]> => {
    const s = await store.readSummary('T')
    return [s?.affectedAt, s?.storyAt, s?.updatedAt]
  }

  it('are set when that field was sent, also an empty one, and stay as they are after any other call', async () => {
    await send(five)
    expect(await times()).toEqual([undefined, undefined, 101])
    await send({ affected: [place] })
    expect(await times()).toEqual([102, undefined, 102])
    await send({ what: { short: 'new' }, story })
    expect(await times()).toEqual([102, 103, 103])
    await send({ what: { short: 'newer' } })
    expect(await times()).toEqual([102, 103, 104])
    await send({ affected: [] })
    expect(await times()).toEqual([105, 103, 105])
  })

  it('what stays from an older file is as old as that file, and a time that is no number counts as not there', async () => {
    await put(JSON.stringify({ ...five, affected: [place], updatedAt: 1 }))
    expect(await times()).toEqual([undefined, undefined, 1])
    await send({ what: { short: 'new' } })
    expect(await times()).toEqual([1, undefined, 101])
    await send({ what: { short: 'newer' } })
    expect(await times()).toEqual([1, undefined, 102])
    await put(JSON.stringify({ ...five, affected: [place], affectedAt: 'today', updatedAt: 1 }))
    expect(await store.readSummary('T')).toEqual({ ...five, affected: [place], updatedAt: 1 })
  })
})

describe('the times of the ways and of the ideas', () => {
  const ways = [{ name: 'Try again', gist: 'Up to three tries', isTaken: true, weighed: 'working' }]
  const ideas = [{ name: 'Safe to do twice', kind: 'twice', what: 'Twice is as good as once.' }]
  const times = async (): Promise<unknown[]> => {
    const s = await store.readSummary('T')
    return [s?.waysAt, s?.ideasAt, s?.affectedAt, s?.updatedAt]
  }

  it('are set when that list was sent, also an empty one, and stay as they are after any other call', async () => {
    await send(five)
    expect(await times()).toEqual([undefined, undefined, undefined, 101])
    await send({ ways })
    expect(await times()).toEqual([102, undefined, undefined, 102])
    await send({ ideas, affected: [place] })
    expect(await times()).toEqual([102, 103, 103, 103])
    await send({ what: { short: 'new' } })
    expect(await times()).toEqual([102, 103, 103, 104])
    await send({ ways: [], ideas: [] })
    expect(await times()).toEqual([105, 105, 103, 105])
  })

  it('what stays from a file without them is as old as that file, and nothing of a newer version is lost', async () => {
    const newer = { ...five, ways: [{ ...ways[0], score: 3 }, { title: 'x' }], ideas: [{ ...ideas[0], kind: 'rocket' }], updatedAt: 1 }
    await put(JSON.stringify(newer))
    await send({ what: { short: 'new' } })
    expect(await onDisk()).toEqual({ ...newer, what: { short: 'new' }, waysAt: 1, ideasAt: 1, updatedAt: 101 })
    await send({ ways })
    expect(await onDisk()).toEqual({ ...newer, what: { short: 'new' }, ways, waysAt: 102, ideasAt: 1, updatedAt: 102 })
  })

  it('a damaged summary that was replaced has lost them too, and Claude is told to send them again', async () => {
    await put('{ "why": ')
    expect(await send(five)).toContain('nothing of it is in the new one: send changes, affected, story, ways and ideas again if they were not in this call.')
  })
})

describe('what Claude says of its tests, commits and pushes', () => {
  const code = { tree: 't1', head: 'h1', unpushed: 2 }
  let looks: number
  const say = async (call: object, on: typeof code | null = code, hasNotes = true): Promise<string> =>
    saveSummary(store, 'T', summaryAndNotesInputSchema.parse(call), ++clock, hasNotes, async () => (looks++, on ?? undefined))
  beforeEach(() => (looks = 0))

  it('is kept with its time and with the code that was there, and leaves the time of the summary as it is', async () => {
    await say(five)
    expect(looks).toBe(0)
    expect(await say({ claims: { tests: 'passed', committed: 'yes', pushed: 'no' } })).toBe('Claims saved.')
    expect(await store.readSummary('T')).toMatchObject({ ...five, claims: { tests: 'passed', committed: 'yes', pushed: 'no' }, claimsAt: 102, claimsOn: code, updatedAt: 101 })
    // With another field the summary is as new as that.
    expect(await say({ claims: { tests: 'failed' }, what: { short: 'x' } })).toBe('Summary updated. Claims saved.')
    expect(await store.readSummary('T')).toMatchObject({ claims: { tests: 'failed' }, claimsAt: 103, updatedAt: 103 })
    expect((await onDisk())['claims']).toEqual({ tests: 'failed' })
    expect(looks).toBe(2)
  })

  it('stays as it is after a call without it, and never belongs to the code of an earlier one', async () => {
    await say({ ...five, claims: { tests: 'passed' } })
    await say({ what: { short: 'x' } })
    expect(await store.readSummary('T')).toMatchObject({ claims: { tests: 'passed' }, claimsAt: 101, claimsOn: code, updatedAt: 102 })
    await say({ claims: { tests: 'failed' } }, null)
    expect(await onDisk()).not.toHaveProperty('claimsOn')
    expect(await onDisk()).toMatchObject({ claims: { tests: 'failed' }, claimsAt: 103 })
  })

  it.each<[string, unknown, object | undefined, string]>([
    ['a word that nobody knows', { tests: 'Passed', committed: 'yes' }, { committed: 'yes' }, 'Summary updated. Claims saved. tests could not be read: tests is passed, failed or not run, the others are yes or no.'],
    ['another kind of thing', { tests: 'passed', pushed: 1, committed: null }, { tests: 'passed' }, 'Summary updated. Claims saved. committed and pushed could not be read: tests is passed, failed or not run, the others are yes or no.'],
    ['no such list at all', 'passed', undefined, 'Summary updated. tests, committed and pushed could not be read: tests is passed, failed or not run, the others are yes or no.'],
    ['nothing that can be read', { tests: 1 }, undefined, 'Summary updated. tests could not be read: tests is passed, failed or not run, the others are yes or no.']
  ])('one that is wrong costs neither the others nor the summary, and Claude is told which: %s', async (_name, claims, kept, told) => {
    const said = await say({ ...five, claims })
    expect(said).toBe(told)
    expect((await onDisk())['claims']).toEqual(kept)
    expect(await store.readSummary('T')).toMatchObject(five)
  })

  it('alone and unreadable it saves nothing, and Claude is told', async () => {
    await say(five)
    await expect(say({ claims: { tests: 1 } })).rejects.toThrow('Nothing was saved. tests could not be read')
    expect((await store.readSummary('T'))?.updatedAt).toBe(101)
  })

  it('without a summary to keep it with it is no error, git is not asked for it, and Claude is told', async () => {
    expect(await say({ claims: { tests: 'passed' } })).toBe('Claims not kept, as this ticket has no summary yet.')
    expect(await say({ claims: { tests: 'passed' }, testPlan: [{ name: 'Unit', command: 'npx vitest run' }] })).toContain('Test plan saved: 1 step. Claims not kept')
    // With some of the five it is the summary that is missing something.
    await expect(say({ claims: { tests: 'passed' }, what: { short: 'x' } })).rejects.toThrow('Missing: why')
    expect(looks).toBe(0)
    await expect(readFile(path(), 'utf8')).rejects.toThrow('ENOENT')
    // Along with all five there is one.
    expect(await say({ ...five, claims: { tests: 'passed' } })).toBe('Summary updated. Claims saved.')
    expect(looks).toBe(1)
  })

  it('of two calls at once the one that was sent last stays, whichever look is over first', async () => {
    await say(five)
    const slow = saveSummary(store, 'T', summaryAndNotesInputSchema.parse({ claims: { tests: 'failed' } }), 110, true, () => new Promise((r) => setTimeout(() => r(code), 60)))
    const quick = saveSummary(store, 'T', summaryAndNotesInputSchema.parse({ claims: { tests: 'passed' } }), 111, true, async () => code)
    expect(await quick).toBe('Claims saved.')
    expect(await slow).toBe('Claims not kept, as a later call has said it anew.')
    expect(await store.readSummary('T')).toMatchObject({ claims: { tests: 'passed' }, claimsAt: 111, updatedAt: 101 })
  })

  it('a look that fails costs nothing but the code', async () => {
    const said = await saveSummary(store, 'T', summaryAndNotesInputSchema.parse({ ...five, claims: { tests: 'passed' } }), ++clock, true, async () => Promise.reject(new Error('no git')))
    expect(said).toBe('Summary updated. Claims saved.')
    expect(await onDisk()).not.toHaveProperty('claimsOn')
  })

  it('is not taken while the user lets Claude write no notes', async () => {
    await say({ ...five, claims: { tests: 'passed' } }, code, false)
    expect(await onDisk()).not.toHaveProperty('claims')
    expect(looks).toBe(0)
  })
})

describe('a change that was undone', () => {
  it('leaves nothing of its places and its story once both are sent empty', async () => {
    await send({ ...five, affected: [place], story })
    await send({ affected: [], story: { headline: 'Nothing is different, the change was undone', scenes: [] } })
    const saved = await store.readSummary('T')
    expect([saved?.affected, saved?.story?.scenes]).toEqual([[], []])
  })
})

describe('"safe" without evidence', () => {
  it('is saved as unclear, and Claude is told which places, so that it can send how it knows', async () => {
    const safe = { place: 'Invoice', effect: 'safe', what: 'It has its own retry' }
    const said = await send({ ...five, affected: [place, safe, { ...safe, place: 'Search', evidence: ' \u200b' }, { ...safe, place: 'Login', evidence: 'Read login.ts:9' }, { ...safe, place: 'Report', evidence: null }] })
    expect((await store.readSummary('T'))?.affected?.map((p) => [p.place, p.effect])).toEqual([
      ['Nightly export', 'changes'],
      ['Invoice', 'unclear'],
      ['Search', 'unclear'],
      ['Login', 'safe'],
      ['Report', 'unclear']
    ])
    expect(said).toMatch(/^Summary updated\. .*"safe" needs evidence.*as unclear: "Invoice", "Search", "Report"\. Say how you know.*send the whole list again/)
    expect(said).not.toMatch(/Login|Nightly/)
    expect(await send({ affected: [{ ...safe, evidence: 'Read invoice.ts:3' }] })).toBe('Summary updated.')
  })
})

describe('what is more than the dashboard shows', () => {
  const called = (effect: string, from: number, to: number) => Array.from({ length: to - from }, (_, i) => ({ place: `${effect} ${from + i}`, effect, what: 'x', evidence: 'Read a.ts:1' }))
  const step = (side: string, n: number) => ({ side, kind: 'other', text: `${side} ${n}`, say: 'x' })
  const steps = (side: string, n: number) => Array.from({ length: n }, (_, i) => step(side, i + 1))
  const scene = (when: string, ...of: object[][]) => ({ when, steps: of.flat() })

  it('of too many places the safe ones go first, the others stay in the order of Claude, and it is told which went', async () => {
    // A "safe" without evidence is an unclear one, so it stays.
    const all = [...called('safe', 0, 40), { place: 'Search', effect: 'safe', what: 'x' }, ...called('unclear', 0, 3), ...called('changes', 0, 2)]
    const said = await send({ ...five, affected: all })
    const saved = (await store.readSummary('T'))?.affected?.map((p) => p.place)
    expect(saved).toEqual([...called('safe', 0, 34), { place: 'Search' }, ...called('unclear', 0, 3), ...called('changes', 0, 2)].map((p) => p.place))
    expect(saved).toHaveLength(MAX_AFFECTED)
    expect(said).toContain('Left out, as affected takes at most 40 places: "safe 34", "safe 35", "safe 36", "safe 37", "safe 38", "safe 39". Make one place of those that are one thing to the reader, and send the whole list again.')
  })

  it('when there are too many without the safe ones, the unclear ones stay before those that are only different', async () => {
    const said = await send({ ...five, affected: [...called('safe', 0, 1), ...called('changes', 0, 30), ...called('unclear', 0, 30)] })
    expect((await store.readSummary('T'))?.affected?.map((p) => p.place)).toEqual([...called('changes', 0, 10), ...called('unclear', 0, 30)].map((p) => p.place))
    expect(said).toMatch(/"safe 0", "changes 10", .*"changes 18" and 11 more\./)
  })

  it('a situation is cut for each side, from the middle: how it ended stays', async () => {
    const said = await send({ ...five, story: { headline: 'h', scenes: [scene('Storage fails once', steps('both', 8), steps('before', 5), steps('after', 7)), scene('Storage is fine', steps('both', 4), steps('before', 4), steps('after', 6))] } })
    const [first, second] = (await store.readSummary('T'))!.story!.scenes
    expect(first?.steps.map((s) => s.text)).toEqual(['both 1', 'both 2', 'both 3', 'both 8', 'before 1', 'before 2', 'before 3', 'before 5', 'after 1', 'after 2', 'after 3', 'after 4', 'after 5', 'after 7'])
    expect(second?.steps).toHaveLength(14)
    expect(said).toContain('Left out of "Storage fails once": "both 4", "both 5", "both 6", "both 7", "before 4", "after 6". A situation takes at most 4 steps of both, 4 of before and 6 of after, and the last of each stays. Tell it in fewer steps, and send the whole story again.')
    expect(said).not.toContain('Storage is fine')
  })

  it('of too many situations and files the first stay, and Claude is told', async () => {
    const changes = Array.from({ length: 52 }, (_, i) => ({ file: `f${i}.ts`, what: 'x' }))
    const said = await send({ ...five, changes, story: { headline: 'h', scenes: ['One', 'Two', 'Three', 'Four'].map((when) => scene(when, steps('after', 1))) } })
    const saved = await store.readSummary('T')
    expect(saved?.story?.scenes.map((s) => s.when)).toEqual(['One', 'Two', 'Three'])
    expect(saved?.changes).toHaveLength(50)
    expect(said).toContain('Left out, as a story takes at most 3 situations: "Four". Keep those that say most, and send the whole story again.')
    expect(said).toContain('Left out, as changes takes at most 50 files: "f50.ts", "f51.ts". Put the files that matter most first, and send the whole list again.')
  })

  it('a text that is too long is cut and named, and a path never is', async () => {
    const long = (n: number) => 'x'.repeat(n)
    const said = await send({
      ...five,
      changes: [{ file: long(400), what: long(301), why: long(300) }],
      affected: [{ ...place, what: long(400) }],
      story: { headline: long(121), scenes: [{ when: long(61), steps: [{ ...step('after', 1), say: long(161) }, { ...step('after', 2), text: long(61) }] }] }
    })
    const saved = (await store.readSummary('T'))!
    const [s1, s2] = saved.story!.scenes[0]!.steps
    expect([saved.changes?.[0]?.file, saved.changes?.[0]?.what, saved.changes?.[0]?.why, saved.affected?.[0]?.what, saved.story?.headline, saved.story?.scenes[0]?.when, s1?.say, s2?.text].map((t) => t?.length)).toEqual([400, 300, 300, 300, 120, 60, 160, 60])
    expect(saved.affected?.[0]?.what.endsWith('…')).toBe(true)
    expect(said).toMatch(/Cut short: .*what of "Nightly export" \(300 characters at most\), headline \(120.*, when of "x+…" \(60.*, say of "after 1" \(160.*, text of "x+…" \(60.*Send them again, shorter\./)
  })

  it('what is within the limits is saved as it came, and nothing is said', async () => {
    const call = { ...five, changes: [{ file: 'a.ts', what: 'x' }], affected: called('safe', 0, 40), story: { headline: 'h', scenes: [scene('w', steps('both', 4), steps('before', 4), steps('after', 6))] } }
    expect(await send(call)).toBe('Summary updated.')
    expect(await store.readSummary('T')).toMatchObject(call)
  })
})

describe('the ways and the ideas that are more than the dashboard shows', () => {
  const way = (name: string, over: object = {}) => ({ name, gist: 'x', isTaken: false, weighed: 'afterwards', con: 'x', ...over })
  const taken = { isTaken: true, weighed: 'working' }
  const idea = (name: string, over: object = {}) => ({ name, kind: 'other', what: 'x', ...over })
  const names = async (): Promise<unknown[]> => {
    const s = await store.readSummary('T')
    return [s?.ways?.map((w) => w.name), s?.ideas?.map((i) => i.name)]
  }

  it('of too many ways the taken one stays, wherever it stands, then those that were weighed while working, and Claude is told which went', async () => {
    const said = await send({ ...five, ways: [...['a', 'b', 'c', 'd', 'e', 'f'].map((n) => way(n)), way('g', { weighed: 'working' }), way('h', taken)] })
    expect((await names())[0]).toEqual(['a', 'b', 'c', 'd', 'g', 'h'])
    expect((await store.readSummary('T'))?.ways?.at(-1)).toEqual(way('h', taken))
    expect(said).toBe('Summary updated. Left out, as ways takes at most 6: "e", "f". Keep the real choices, and send the whole list again.')
  })

  it('of several ways that say they were taken none is guessed: the list stays, none of it counts as taken, and Claude is told', async () => {
    const list = [way('Queue', taken), way('Retry', { ...taken, con: 'Slower' }), way('Nothing')]
    const said = await send({ ...five, ways: list })
    expect((await store.readSummary('T'))?.ways).toEqual(list.map((w) => ({ ...w, isTaken: false })))
    expect(said).toBe('Summary updated. More than one way has isTaken, so none is saved as taken: "Queue", "Retry". Give it only to the way that the code now goes, and send the whole list again.')
    // They are still the last to be left out: one of them is the taken one.
    await send({ ways: [...['a', 'b', 'c', 'd', 'e'].map((n) => way(n, { weighed: 'working' })), way('Queue', taken), way('Retry', taken)] })
    expect((await names())[0]).toEqual(['a', 'b', 'c', 'd', 'Queue', 'Retry'])
  })

  it('a list in which no way was taken is saved, and Claude is told; an empty one is an answer', async () => {
    expect(await send({ ...five, ways: [way('Queue')] })).toBe('Summary updated. No way has isTaken. Give it to the way that the code now goes, and send the whole list again.')
    expect((await names())[0]).toEqual(['Queue'])
    expect(await send({ ways: [], ideas: [] })).toBe('Summary updated.')
    expect(await names()).toEqual([[], []])
  })

  it('one that cannot be read is left out alone: all else of the call is saved, and Claude is told', async () => {
    const said = await send({ ...five, ways: [way('Retry', taken), { ...way('Queue'), gist: undefined }, null], ideas: [idea('Order'), { name: 'Twice' }], findings: { list: [{ state: 'likely', text: 'It is slow' }] } })
    expect(await names()).toEqual([['Retry'], ['Order']])
    expect(said).toBe(
      'Summary updated. 2 of 3 ways could not be read: each needs a name and a gist. The others are saved. Correct it, and send the whole list again. 1 of 2 ideas could not be read: each needs a name and what. The others are saved. Correct it, and send the whole list again. Findings saved: 1.'
    )
  })

  it('a list of which nothing can be read does not become an empty one: what was there stays', async () => {
    await send({ ...five, ways: [way('Retry', taken)], ideas: [idea('Order')] })
    expect(await send({ why: { short: 'New' }, ways: [{ name: 'Queue' }], ideas: null })).toBe('Summary updated. 1 of 1 ways could not be read: each needs a name and a gist. So ways stays as it was. Send the whole list again.')
    expect(await names()).toEqual([['Retry'], ['Order']])
    const before = (await store.readSummary('T'))?.updatedAt
    await expect(send({ ways: [{ name: 'Queue' }] })).rejects.toThrow('Nothing was saved. 1 of 1 ways could not be read')
    expect((await store.readSummary('T'))?.updatedAt).toBe(before)
  })

  it('a way that was not taken and does not say why is saved, and Claude is asked for it', async () => {
    expect(await send({ ...five, ways: [way('Retry', { ...taken, con: undefined }), way('Queue', { con: ' ' }), way('Nothing')] })).toBe(
      'Summary updated. These ways do not say in con why not, which is what the user wants to know: "Queue". Add it, and send the whole list again.'
    )
  })

  it('of too many ideas the first stay, and Claude is told', async () => {
    const said = await send({ ...five, ideas: ['a', 'b', 'c', 'd', 'e'].map((n) => idea(n)) })
    expect((await names())[1]).toEqual(['a', 'b', 'c', 'd'])
    expect(said).toBe('Summary updated. Left out, as ideas takes at most 4: "e". Keep those that help the user most, and send the whole list again.')
  })

  it('a text that is too long is cut and named, and a path never is', async () => {
    const long = (n: number) => 'x'.repeat(n)
    const said = await send({
      ...five,
      ways: [way(long(61), taken), way('Queue', { gist: long(121), pro: long(401), con: long(402), rightWhen: long(403) })],
      ideas: [idea(long(62)), idea('Order', { what: long(401), deeper: long(402), file: long(500), line: 3 })]
    })
    const saved = (await store.readSummary('T'))!
    const [first, queue] = saved.ways!
    const [other, order] = saved.ideas!
    expect([first?.name, queue?.gist, queue?.pro, queue?.con, queue?.rightWhen, other?.name, order?.what, order?.deeper, order?.file].map((t) => t?.length)).toEqual([60, 120, 400, 400, 400, 60, 400, 400, 500])
    expect(queue?.con?.endsWith('…')).toBe(true)
    expect(said).toMatch(/Cut short: name of "x+…" \(60 characters at most\), gist of "Queue" \(120 .*, pro of "Queue" \(400 .*, con of "Queue" \(400 .*, rightWhen of "Queue" \(400 .*, name of "x+…" \(60 .*, what of "Order" \(400 .*, deeper of "Order" \(400 .*Send them again, shorter\./)
  })

  it('what is within the limits is saved as it came, and nothing is said', async () => {
    const x = (n: number) => 'x'.repeat(n)
    const more = { gist: x(120), pro: x(400), con: x(400), rightWhen: x(400) }
    const call = { ...five, ways: [way(x(60), { ...more, ...taken }), ...['b', 'c', 'd', 'e', 'f'].map((n) => way(n))], ideas: [idea(x(60), { what: x(400), deeper: x(400), file: 'a.ts', line: 1 }), idea('b'), idea('c'), idea('d')] }
    expect(await send(call)).toBe('Summary updated.')
    expect(await store.readSummary('T')).toMatchObject(call)
  })
})
