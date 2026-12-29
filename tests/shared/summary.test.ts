import { describe, expect, it } from 'vitest'
import { EFFECTS, summaryInputSchema, ticketSummarySchema } from '@shared/summary'

const field = (links?: unknown[]) => ({ short: 's', ...(links && { links }) })
const input = (links: unknown[]) => ({ why: field(links), what: field(), sideEffects: field(), architecture: field(), impact: field() })

describe('summary links (I9): file links only', () => {
  it('update_summary takes file links, with an optional line', () => {
    expect(summaryInputSchema.safeParse(input([{ kind: 'file', path: 'src/a.ts', line: 3 }, { kind: 'file', path: 'README.md' }])).success).toBe(true)
  })

  it('update_summary no longer offers graph-node or session-moment links', () => {
    expect(summaryInputSchema.safeParse(input([{ kind: 'node', id: 'src/a.ts::f' }])).success).toBe(false)
    expect(summaryInputSchema.safeParse(input([{ kind: 'moment', at: 5 }])).success).toBe(false)
  })

  it('a stored summary with old node and moment links still reads back, without them', () => {
    const stored = {
      ...input([{ kind: 'node', id: 'x' }, { kind: 'file', path: 'src/a.ts', line: 2 }, { kind: 'moment', at: 5, label: 'then' }]),
      architecture: field([{ kind: 'node', id: 'y' }]),
      updatedAt: 9
    }
    const r = ticketSummarySchema.parse(stored)
    expect(r.why.links).toEqual([{ kind: 'file', path: 'src/a.ts', line: 2 }])
    expect(r.architecture.links).toEqual([])
    expect(r.updatedAt).toBe(9)
  })

  it('a stored link of no known kind at all is dropped too, and a broken file link is still refused', () => {
    expect(ticketSummarySchema.parse({ ...input([{ kind: 'video', url: 'u' }]), updatedAt: 1 }).why.links).toEqual([])
    expect(ticketSummarySchema.safeParse({ ...input([{ kind: 'file' }]), updatedAt: 1 }).success).toBe(false)
  })
})

describe('summary changes (per-file list)', () => {
  const change = (over: Record<string, unknown> = {}) => ({ file: 'src/a.ts', what: 'Moved to v5', ...over })

  it('summary schema accepts changes, and refuses one without a file', () => {
    const r = summaryInputSchema.parse({ ...input([]), changes: [change({ why: 'w', sideEffects: 'e' })] })
    expect(r.changes).toEqual([{ file: 'src/a.ts', what: 'Moved to v5', why: 'w', sideEffects: 'e' }])
    expect(summaryInputSchema.safeParse({ ...input([]), changes: [{ what: 'no file' }] }).success).toBe(false)
  })

  it('old summary without changes parses', () => {
    const r = ticketSummarySchema.parse({ ...input([]), updatedAt: 1 })
    expect(r.changes).toBeUndefined()
    const withChanges = ticketSummarySchema.parse({ ...input([]), changes: [change()], updatedAt: 1 })
    expect(withChanges.changes).toEqual([change()])
  })
})

describe('what the change affects', () => {
  const place = { place: 'Nightly export', effect: 'changes', what: 'A failure is reported 30 s later', from: 'src/retry.ts', file: 'src/jobs/export.ts', line: 12, evidence: 'export.test.ts' }

  it('keeps an entry as it is', () => {
    expect(summaryInputSchema.parse({ ...input([]), affected: [place] }).affected).toEqual([place])
  })

  it('tells "found nothing" from "nobody looked"', () => {
    expect(ticketSummarySchema.parse({ ...input([]), affected: [], updatedAt: 1 }).affected).toEqual([])
    expect(ticketSummarySchema.parse({ ...input([]), updatedAt: 1 }).affected).toBeUndefined()
  })

  it('takes no effect it does not know from Claude, and tells it the three; a stored one is not clear', () => {
    const odd = { ...input([]), affected: [{ ...place, effect: 'maybe' }] }
    const message = summaryInputSchema.safeParse(odd).error?.message
    for (const effect of EFFECTS) expect(message).toContain(effect)
    expect(ticketSummarySchema.parse({ ...odd, updatedAt: 1 }).affected).toEqual([{ ...place, effect: 'unclear' }])
  })
})

describe('the story of a change', () => {
  const step = { side: 'after', kind: 'again', text: 'It tries again', say: 'Then it tries again, up to 5 times.', file: 'src/retry.ts' }
  const story = { headline: 'One failed upload loses nothing', scenes: [{ when: 'Storage fails once', steps: [{ side: 'both', kind: 'service', text: 'Storage fails', outcome: 'bad' }, step] }] }

  it('keeps a story as it is', () => {
    expect(summaryInputSchema.parse({ ...input([]), story }).story).toEqual(story)
    expect(ticketSummarySchema.parse({ ...input([]), story, updatedAt: 1 }).story).toEqual(story)
  })

  it('takes a kind that it does not know as other, from Claude and from a file', () => {
    const odd = { ...input([]), story: { ...story, scenes: [{ when: 'Storage fails once', steps: [{ ...step, kind: 'rocket' }] }] } }
    for (const read of [summaryInputSchema.parse(odd), ticketSummarySchema.parse({ ...odd, updatedAt: 1 })]) expect(read.story?.scenes[0]?.steps).toEqual([{ ...step, kind: 'other' }])
  })

  it('takes a field that may be left out as left out when it is null or of another kind, and never refuses the call for it', () => {
    const affected = [{ place: 'Nightly export', effect: 'changes', what: 'x', from: null, file: null, line: -1.5, evidence: null }]
    const steps = [{ side: 'after', kind: 'done', text: 'It is saved', say: null, outcome: 'great', file: null }]
    const r = summaryInputSchema.parse({ ...input([]), affected, story: { headline: 'h', scenes: [{ when: 'w', steps }] } })
    expect(r.affected).toEqual([{ place: 'Nightly export', effect: 'changes', what: 'x' }])
    expect(r.story?.scenes[0]?.steps).toEqual([{ side: 'after', kind: 'done', text: 'It is saved' }])
  })

  it.each([
    ['a place without a name', { affected: [{ place: ' ', effect: 'changes', what: 'x' }] }, 'place'],
    ['a place of which nothing is said', { affected: [{ place: 'Nightly export', effect: 'changes', what: '' }] }, 'what'],
    ['a story without a headline', { story: { headline: '\u200b', scenes: [] } }, 'headline'],
    ['a situation without a name', { story: { ...story, scenes: [{ ...story.scenes[0], when: '' }] } }, 'when'],
    ['a situation in which nothing happens', { story: { ...story, scenes: [{ when: 'Storage fails once', steps: [] }] } }, 'steps'],
    ['a step without words', { story: { ...story, scenes: [{ when: 'Storage fails once', steps: [{ ...step, text: ' ' }] }] } }, 'text']
  ])('refuses %s, and names the field', (_name, more, field) => {
    const { error } = summaryInputSchema.safeParse({ ...input([]), ...more })
    expect(error?.issues.map((i) => i.path.at(-1))).toEqual([field])
    expect(error?.issues[0]?.message).toMatch(/empty/)
  })

  it('keeps when the places and the story were last sent, and a time that is none costs only itself', () => {
    expect(ticketSummarySchema.parse({ ...input([]), updatedAt: 9, affectedAt: 3, storyAt: 4 })).toMatchObject({ updatedAt: 9, affectedAt: 3, storyAt: 4 })
    expect(ticketSummarySchema.parse({ ...input([]), updatedAt: 9, storyAt: 'x' }).storyAt).toBeUndefined()
  })

  it('no scenes is an answer, and a stored story that cannot be read costs only itself', () => {
    expect(ticketSummarySchema.parse({ ...input([]), story: { headline: 'Tidied up', scenes: [] }, updatedAt: 1 }).story?.scenes).toEqual([])
    const odd = ticketSummarySchema.parse({ ...input([]), affected: [], story: { headline: 1 }, updatedAt: 1 })
    expect(odd.story).toBeUndefined()
    expect(odd.affected).toEqual([])
  })
})

describe('the other ways and the ideas', () => {
  const way = { name: 'Wait, then try again', gist: 'Up to three tries, with a longer wait each time', isTaken: true, weighed: 'working', pro: 'Most failures are short', con: 'A bad night takes longer', rightWhen: 'The other side comes back by itself' }
  const idea = { name: 'Safe to do twice', kind: 'twice', what: 'A part can arrive twice. Its fixed name makes that harmless.', deeper: 'The usual name is idempotent.', file: 'src/jobs/export.ts', line: 31 }
  const stored = (more: object) => ticketSummarySchema.parse({ ...input([]), updatedAt: 9, ...more })
  const both = (more: object) => [summaryInputSchema.parse({ ...input([]), ...more }), stored(more)]

  it('are kept as they are, from Claude and from a file, with their times', () => {
    for (const read of both({ ways: [way], ideas: [idea] })) expect([read.ways, read.ideas]).toEqual([[way], [idea]])
    expect(stored({ ways: [way], ideas: [idea], waysAt: 3, ideasAt: 4 })).toMatchObject({ updatedAt: 9, waysAt: 3, ideasAt: 4 })
  })

  it('are not there in an older file, which reads as before, and an empty list stays an empty list', () => {
    const older = { ...input([]), affected: [], updatedAt: 9 }
    expect(ticketSummarySchema.parse(older)).toEqual(older)
    for (const read of both({ ways: [], ideas: [] })) expect([read.ways, read.ideas]).toEqual([[], []])
  })

  it('a way counts as weighed while working only when it says so, and as taken only when it says so', () => {
    const bare = { name: way.name, gist: way.gist, pro: way.pro, con: way.con, rightWhen: way.rightWhen }
    const list = [bare, { ...bare, weighed: 'yesterday', isTaken: 'yes' }, { ...bare, weighed: null, isTaken: null }]
    for (const read of both({ ways: list })) expect(read.ways).toEqual(list.map(() => ({ ...bare, isTaken: false, weighed: 'afterwards' })))
  })

  it('an idea of a kind that is not known, or of none, is other', () => {
    const bare = { name: idea.name, what: idea.what }
    for (const read of both({ ideas: [{ ...idea, kind: 'rocket' }, bare] })) expect(read.ideas?.map((i) => i?.kind)).toEqual(['other', 'other'])
  })

  it('a field that may be left out counts as left out when it is null or of another kind', () => {
    const ways = [{ ...way, pro: null, con: 3, rightWhen: null }]
    const ideas = [{ ...idea, deeper: null, file: 1, line: 'x' }]
    for (const read of both({ ways, ideas })) {
      expect(read.ways).toEqual([{ name: way.name, gist: way.gist, isTaken: true, weighed: 'working' }])
      expect(read.ideas).toEqual([{ name: idea.name, kind: 'twice', what: idea.what }])
    }
  })

  it('of a newer version are read entry by entry, and a list of which nothing can be read is not there: an empty one would say that there was no other way', () => {
    const read = stored({ ways: [{ ...way, score: 3 }, { title: 'x' }], ideas: [{ headline: 'x' }, idea] })
    expect([read.ways, read.ideas]).toEqual([[way], [idea]])
    const none = stored({ ways: [{ title: 'x' }], ideas: 'soon', waysAt: 'today', affected: [] })
    expect([none.ways, none.ideas, none.waysAt, none.affected]).toEqual([undefined, undefined, undefined, []])
  })

  it('of Claude costs only itself when it has no name or says nothing, and is seen to be missing: the rest of the call is taken', () => {
    const r = summaryInputSchema.parse({ ...input([]), ways: [way, { ...way, name: ' ' }, { ...way, gist: '\u200b' }, null], ideas: [{ ...idea, name: '' }, { ...idea, what: ' ' }, idea] })
    expect([r.ways?.map((w) => w?.name), r.ideas?.map((i) => i?.name)]).toEqual([[way.name, undefined, undefined, undefined], [undefined, undefined, idea.name]])
    expect(summaryInputSchema.parse({ ...input([]), ways: null, ideas: 'soon' })).toMatchObject({ ways: undefined, ideas: undefined })
  })
})
