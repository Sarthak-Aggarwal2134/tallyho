import { describe, expect, it } from 'vitest'
import { structureKey } from '@shared/diagram/structureKey'
import type { DiagramEdge, DiagramGraph, DiagramNode, Tone } from '@shared/diagram/types'
import { capNodes, foldBusy, foldGroups, ungroup } from '@shared/diagram/visible'
import { impactRanks } from '@shared/impactGraph'

const group = (id: string, parentId?: string): DiagramNode => ({ id, parentId, kind: 'group', label: id, tone: 'neutral' })
const item = (id: string, parentId?: string, tone: Tone = 'neutral'): DiagramNode => ({ id, parentId, kind: 'item', label: id, tone })
const edge = (source: string, target: string, over: Partial<DiagramEdge> = {}): DiagramEdge => ({
  id: `${source}->${target}`,
  source,
  target,
  ...over
})
const ids = (g: DiagramGraph): string[] => g.nodes.map((n) => n.id)
const byId = (g: DiagramGraph, id: string): DiagramNode | undefined => g.nodes.find((n) => n.id === id)

/** Every node's parent exists and comes earlier in the array. */
function expectParentsFirst(g: DiagramGraph): void {
  const seen = new Set<string>()
  for (const n of g.nodes) {
    if (n.parentId !== undefined) expect(seen.has(n.parentId), `${n.id} before its parent ${n.parentId}`).toBe(true)
    seen.add(n.id)
  }
}

/** Every edge endpoint exists. */
function expectEdgesResolve(g: DiagramGraph): void {
  const present = new Set(ids(g))
  for (const e of g.edges) expect(present.has(e.source) && present.has(e.target), e.id).toBe(true)
}

describe('foldGroups', () => {
  it('turns a collapsed group into one item and merges three edges into one with count 3', () => {
    const g: DiagramGraph = {
      nodes: [group('G'), item('a', 'G'), item('b', 'G'), item('c', 'G'), item('x')],
      edges: [edge('a', 'x'), edge('b', 'x'), edge('c', 'x')]
    }
    const out = foldGroups(g, new Set(['G']))
    expect(ids(out)).toEqual(['G', 'x'])
    expect(byId(out, 'G')).toMatchObject({ kind: 'item', label: 'G', sublabel: '3 items' })
    expect(out.edges).toHaveLength(1)
    expect(out.edges[0]).toMatchObject({ source: 'G', target: 'x', count: 3 })
  })

  it('drops edges that end up inside the folded box and lets the outermost collapsed group win', () => {
    const g: DiagramGraph = {
      nodes: [group('G'), group('H', 'G'), item('h1', 'H'), item('g1', 'G'), item('x')],
      edges: [edge('h1', 'g1'), edge('x', 'h1')]
    }
    const out = foldGroups(g, new Set(['G', 'H']))
    expect(ids(out)).toEqual(['G', 'x'])
    expect(byId(out, 'G')?.sublabel).toBe('2 items')
    expect(out.edges).toEqual([expect.objectContaining({ source: 'x', target: 'G' })])
    expect(out.edges[0]?.count ?? 1).toBe(1)
  })

  it('sums existing counts and keeps the relation only when all merged edges share it', () => {
    const g: DiagramGraph = {
      nodes: [group('G'), item('a', 'G'), item('b', 'G'), item('x'), item('y')],
      edges: [
        edge('a', 'x', { relation: 'calls', count: 2 }),
        edge('b', 'x', { relation: 'calls' }),
        edge('a', 'y', { relation: 'imports' }),
        edge('b', 'y', { relation: 'calls' })
      ]
    }
    const out = foldGroups(g, new Set(['G']))
    const toX = out.edges.find((e) => e.target === 'x')
    const toY = out.edges.find((e) => e.target === 'y')
    expect(toX).toMatchObject({ source: 'G', count: 3, relation: 'calls' })
    expect(toY).toMatchObject({ source: 'G', count: 2 })
    expect(toY?.relation).toBeUndefined()
    // Order of first appearance is kept, so the layout's model order is stable.
    expect(out.edges.map((e) => e.target)).toEqual(['x', 'y'])
  })

  it('counts what a +N bubble and a card of folded nodes stand for in the folded box', () => {
    const more: DiagramNode = { id: 'm', parentId: 'G', kind: 'more', label: '+7', tone: 'neutral', hidden: 7 }
    const g: DiagramGraph = { nodes: [group('G'), item('a', 'G'), item('b', 'G'), more], edges: [edge('m', 'a')] }
    expect(byId(foldGroups(g, new Set(['G'])), 'G')?.sublabel).toBe('9 items')
    const card: DiagramGraph = { nodes: [group('G'), { ...item('c', 'G', 'changed'), hidden: 50 }, item('a', 'G')], edges: [] }
    const box = byId(foldGroups(card, new Set(['G'])), 'G')
    expect(box).toMatchObject({ sublabel: '51 items', tone: 'changed' })
    expect(box?.hidden).toBeUndefined()
  })

  it('a folded folder counts what its +N bubble stands for', () => {
    const g = foldGroups(
      { nodes: [group('dir:src'), { id: 'm', parentId: 'dir:src', kind: 'more', label: '+40', tone: 'neutral', hidden: 40 }], edges: [] },
      new Set(['dir:src'])
    )
    expect(g.nodes[0]?.sublabel).toBe('40 items')
  })

  it('gives the folded box the strongest tone found inside it', () => {
    const g: DiagramGraph = { nodes: [group('G'), item('a', 'G', 'impacted'), item('b', 'G', 'changed'), item('c', 'G')], edges: [] }
    expect(byId(foldGroups(g, new Set(['G'])), 'G')?.tone).toBe('changed')
  })

  it('ignores ids that are not groups and leaves an uncollapsed graph as it was', () => {
    const g: DiagramGraph = { nodes: [group('G'), item('a', 'G'), item('x')], edges: [edge('a', 'x')] }
    expect(foldGroups(g, new Set(['a', 'nope']))).toEqual(g)
  })
})

describe('foldBusy', () => {
  const star = (n: number): DiagramGraph => {
    const nodes: DiagramNode[] = [group('lib'), item('hub', 'lib')]
    const edges: DiagramEdge[] = []
    for (let i = 0; i < n; i++) {
      nodes.push(item(`n${i}`))
      edges.push(edge(`n${i}`, 'hub'))
    }
    return { nodes, edges }
  }

  it('folds the neighbours beyond maxDegree into one +N bubble', () => {
    const out = foldBusy(star(212), { maxDegree: 5, keep: new Set() })
    const more = out.nodes.filter((n) => n.kind === 'more')
    expect(more).toHaveLength(1)
    expect(more[0]).toMatchObject({ hidden: 207, label: '+207', parentId: 'lib' })
    // The first five neighbours in input order stay, the rest are gone.
    expect(ids(out).filter((id) => id.startsWith('n'))).toEqual(['n0', 'n1', 'n2', 'n3', 'n4'])
    // The bubble sits right after its hub and points the same way the folded edges did.
    expect(ids(out).slice(0, 3)).toEqual(['lib', 'hub', more[0]?.id])
    expect(out.edges).toHaveLength(6)
    expect(out.edges).toContainEqual(expect.objectContaining({ source: more[0]?.id, target: 'hub' }))
    expectEdgesResolve(out)
    expectParentsFirst(out)
  })

  it('describes each bubble by the leaves it hides, when asked', () => {
    const out = foldBusy(star(20), { maxDegree: 5, keep: new Set(), describe: (hidden) => ({ first: hidden[0]?.id ?? '', count: String(hidden.length) }) })
    expect(out.nodes.find((n) => n.kind === 'more')?.meta).toEqual({ hub: 'hub', first: 'n5', count: '15' })
  })

  it('never folds a kept node, and kept neighbours use up the visible slots first', () => {
    const out = foldBusy(star(212), { maxDegree: 5, keep: new Set(['n150', 'n211']) })
    expect(ids(out).filter((id) => id.startsWith('n'))).toEqual(['n0', 'n1', 'n2', 'n150', 'n211'])
    expect(out.nodes.find((n) => n.kind === 'more')?.hidden).toBe(207)
  })

  it('only folds neighbours whose sole connection is the hub, so a fold never strands other nodes', () => {
    // hub has 8 neighbours; n5..n7 also connect elsewhere (n5 is itself a hub for x0..x3).
    const g = star(8)
    for (let i = 0; i < 4; i++) {
      g.nodes.push(item(`x${i}`))
      g.edges.push(edge(`x${i}`, 'n5'))
    }
    g.edges.push(edge('n6', 'n7'))
    const out = foldBusy(g, { maxDegree: 4, keep: new Set() })
    // n5, n6 and n7 stay (they use 3 of the 4 slots), n0 takes the last slot, n1..n4 fold.
    expect(ids(out).filter((id) => /^n\d$/.test(id))).toEqual(['n0', 'n5', 'n6', 'n7'])
    expect(out.nodes.find((n) => n.kind === 'more')?.hidden).toBe(4)
    for (let i = 0; i < 4; i++) expect(byId(out, `x${i}`)).toBeDefined()
    expectEdgesResolve(out)
  })

  it('leaves nodes at or under maxDegree alone', () => {
    const g = star(5)
    expect(foldBusy(g, { maxDegree: 5, keep: new Set() })).toEqual(g)
  })

  it('removes groups that the fold left empty', () => {
    const g = star(8)
    g.nodes.push(group('far'), item('f1', 'far'))
    g.edges.push(edge('f1', 'hub'))
    const out = foldBusy(g, { maxDegree: 3, keep: new Set() })
    expect(byId(out, 'far')).toBeUndefined()
    expect(byId(out, 'f1')).toBeUndefined()
    expect(out.nodes.find((n) => n.kind === 'more')?.hidden).toBe(6)
  })

  it('is deterministic', () => {
    const a = foldBusy(star(40), { maxDegree: 4, keep: new Set(['n7']) })
    const b = foldBusy(star(40), { maxDegree: 4, keep: new Set(['n7']) })
    expect(a).toEqual(b)
  })
})

describe('capNodes', () => {
  const items = (g: DiagramGraph): DiagramNode[] => g.nodes.filter((n) => n.kind === 'item')
  const bubbles = (g: DiagramGraph): DiagramNode[] => g.nodes.filter((n) => n.kind === 'more')
  const hiddenTotal = (g: DiagramGraph): number => bubbles(g).reduce((sum, n) => sum + (n.hidden ?? 0), 0)

  /** Every kept item that is not a seed has an edge to another kept item. */
  function expectNoOrphans(g: DiagramGraph, seeds: ReadonlySet<string>): void {
    const kept = new Set(items(g).map((n) => n.id))
    for (const id of kept) {
      if (seeds.has(id)) continue
      const linked = g.edges.some((e) => (e.source === id && kept.has(e.target)) || (e.target === id && kept.has(e.source)))
      expect(linked, `${id} is cut off from the kept graph`).toBe(true)
    }
  }

  // Two changed functions in core/; the hub has 212 callers over four folders, and every caller has
  // one or two callers of its own. Depth-style priority: changed = Infinity, depth 1 = 9, depth 2 = 8,
  // except the depth-2 callers of c150..c211, which outrank every depth-1 caller (9.5): taking them
  // by rank alone would strand them without their callers.
  function impact(): { g: DiagramGraph; priority: (n: DiagramNode) => number; seeds: Set<string> } {
    const folders = ['api', 'client', 'workers', 'jobs']
    const nodes: DiagramNode[] = [group('core'), item('core.hub', 'core', 'changed'), item('core.other', 'core', 'changed')]
    for (const f of folders) nodes.push(group(f))
    const edges: DiagramEdge[] = [edge('core.hub', 'core.other')]
    const rank = new Map<string, number>()
    for (let i = 0; i < 212; i++) {
      const f = folders[i % folders.length] ?? 'api'
      const caller = `${f}.c${i}`
      nodes.push(item(caller, f, 'impacted'))
      rank.set(caller, 9)
      edges.push(edge(caller, 'core.hub'))
      for (let j = 0; j < 1 + (i % 2); j++) {
        const second = `${caller}.d${j}`
        nodes.push(item(second, f, 'impacted'))
        rank.set(second, i >= 150 ? 9.5 : 8)
        edges.push(edge(second, caller))
      }
    }
    const seeds = new Set(['core.hub', 'core.other'])
    return { g: { nodes, edges }, seeds, priority: (n) => (seeds.has(n.id) ? Infinity : (rank.get(n.id) ?? 0)) }
  }

  it('grows from the seeds without orphans and shows what it dropped as +N bubbles in their folders', () => {
    const { g, priority, seeds } = impact()
    // foldBusy cannot help here (no caller is a leaf), so the cap does the work.
    const folded = foldBusy(g, { maxDegree: 12, keep: seeds })
    expect(folded).toEqual(g)
    const out = capNodes(folded, 60, priority)

    expect(items(out)).toHaveLength(60)
    for (const id of seeds) expect(byId(out, id), id).toBeDefined()
    expectNoOrphans(out, seeds)
    // Nothing is lost silently: the bubbles stand for every dropped item.
    expect(hiddenTotal(out)).toBe(items(g).length - items(out).length)
    for (const b of bubbles(out)) {
      expect(b.parentId, b.id).toBeDefined()
      expect(b.label).toBe(`+${b.hidden}`)
    }
    expect(bubbles(out).map((b) => b.parentId).sort()).toEqual(['api', 'client', 'jobs', 'workers'])
    // Dropped callers' edges to the hub merge into one edge per folder bubble, counts summed.
    const intoHub = out.edges.filter((e) => e.target === 'core.hub' && bubbles(out).some((b) => b.id === e.source))
    expect(intoHub).toHaveLength(4)
    expect(intoHub.reduce((sum, e) => sum + (e.count ?? 1), 0)).toBe(212 - 58)
    expectParentsFirst(out)
    expectEdgesResolve(out)
  })

  it('always keeps the seeds (priority Infinity), even past the cap', () => {
    const nodes: DiagramNode[] = [group('G')]
    const edges: DiagramEdge[] = []
    for (let i = 0; i < 100; i++) {
      nodes.push(item(`n${i}`, 'G'))
      if (i > 0) edges.push(edge(`n${i - 1}`, `n${i}`))
    }
    const out = capNodes({ nodes, edges }, 60, (n) => (Number(n.id.slice(1)) < 70 ? Infinity : 1))
    expect(items(out).map((n) => n.id)).toEqual(nodes.slice(1, 71).map((n) => n.id))
    expect(bubbles(out)).toEqual([expect.objectContaining({ parentId: 'G', hidden: 30, label: '+30' })])
  })

  it('is deterministic', () => {
    const { g, priority } = impact()
    expect(capNodes(g, 60, priority)).toEqual(capNodes(g, 60, priority))
  })

  it('without any seed, grows from the highest-priority item, ties broken by input order', () => {
    const nodes = [item('a'), item('b'), item('c'), item('d'), item('e')]
    const edges = [edge('a', 'b'), edge('b', 'c'), edge('c', 'd'), edge('d', 'e')]
    const out = capNodes({ nodes, edges }, 3, (n) => (n.id === 'c' ? 1 : 0))
    // c seeds; b and d tie, b is earlier; then a and d tie, a is earlier.
    expect(items(out).map((n) => n.id)).toEqual(['a', 'b', 'c'])
    expect(hiddenTotal(out)).toBe(2)
  })

  it('keeps a +N bubble next to its kept hub, and counts the ones it drops into its folder bubble', () => {
    const g: DiagramGraph = {
      nodes: [item('a'), { id: 'a::more', kind: 'more', label: '+9', tone: 'neutral', hidden: 9 }, item('b'), { id: 'b::more', kind: 'more', label: '+4', tone: 'neutral', hidden: 4 }],
      edges: [edge('a::more', 'a'), edge('b::more', 'b')]
    }
    const out = capNodes(g, 1, (n) => (n.id === 'a' ? Infinity : 0))
    expect(ids(out).slice(0, 2)).toEqual(['a', 'a::more'])
    // b and the 4 behind its bubble are dropped: one top-level "+5", not connected to anything kept.
    expect(bubbles(out).filter((b) => b.id !== 'a::more')).toEqual([expect.objectContaining({ hidden: 5, label: '+5' })])
    expect(out.edges).toEqual([edge('a::more', 'a')])
  })

  it('describes each folder bubble by what it stands for, dropped bubbles included, when asked', () => {
    const g: DiagramGraph = {
      nodes: [item('a'), { id: 'a::more', kind: 'more', label: '+9', tone: 'neutral', hidden: 9 }, item('b'), { id: 'b::more', kind: 'more', label: '+4', tone: 'neutral', hidden: 4 }],
      edges: [edge('a::more', 'a'), edge('b::more', 'b')]
    }
    const out = capNodes(g, 1, (n) => (n.id === 'a' ? Infinity : 0), (members) => ({ members: members.map((m) => m.id).join(',') }))
    expect(bubbles(out).find((b) => b.id !== 'a::more')?.meta).toEqual({ members: 'b,b::more' })
    // The kept hub's own bubble is left as it was.
    expect(byId(out, 'a::more')?.meta).toBeUndefined()
  })

  it('leaves a graph within the cap untouched', () => {
    const { g, priority } = impact()
    expect(capNodes(g, 10_000, priority)).toBe(g)
  })
})

describe('structureKey', () => {
  const base = (): DiagramGraph => ({
    nodes: [group('G'), item('a', 'G', 'changed'), item('b', 'G'), item('c')],
    edges: [edge('a', 'b'), edge('b', 'c')]
  })

  it('ignores tones, labels, sublabels, meta, counts and relations', () => {
    const g = base()
    const restyled: DiagramGraph = {
      nodes: g.nodes.map((n) => ({ ...n, tone: 'running', label: `${n.label}!`, sublabel: 'now', meta: { k: 'v' } })),
      edges: g.edges.map((e) => ({ ...e, relation: 'calls', count: 4 }))
    }
    expect(structureKey(restyled)).toBe(structureKey(g))
  })

  it('changes when an edge is added, a parent changes or a node changes kind', () => {
    const k = structureKey(base())
    const withEdge = base()
    withEdge.edges.push(edge('a', 'c'))
    expect(structureKey(withEdge)).not.toBe(k)
    const moved = base()
    moved.nodes[3] = item('c', 'G')
    expect(structureKey(moved)).not.toBe(k)
    const morphed = base()
    morphed.nodes[3] = { ...item('c'), kind: 'more' }
    expect(structureKey(morphed)).not.toBe(k)
  })

  it('cannot be fooled by ids that contain separators', () => {
    const one: DiagramGraph = { nodes: [item('a,b')], edges: [] }
    const two: DiagramGraph = { nodes: [item('a'), item('b')], edges: [] }
    expect(structureKey(one)).not.toBe(structureKey(two))
  })

  it('with ranks (Left to right, Rings), changes when a node changes rank and only then', () => {
    const ranks = new Map([['a', 0], ['b', -1], ['c', 1]])
    const k = structureKey(base(), ranks)
    expect(k).not.toBe(structureKey(base()))
    expect(structureKey(base(), new Map(ranks))).toBe(k)
    expect(structureKey(base(), new Map([...ranks, ['b', 0]]))).not.toBe(k)
  })
})

describe('ungroup', () => {
  it('drops every folder and parent link, keeping order, edges and +N bubbles', () => {
    const g: DiagramGraph = {
      nodes: [group('G'), group('H', 'G'), item('a', 'G', 'changed'), item('b', 'H'), { id: 'm', parentId: 'H', kind: 'more', label: '+3', tone: 'neutral', hidden: 3 }, item('c')],
      edges: [edge('a', 'b'), edge('m', 'b'), edge('G', 'c')]
    }
    const flat = ungroup(g)
    expect(ids(flat)).toEqual(['a', 'b', 'm', 'c'])
    expect(flat.nodes.every((n) => n.parentId === undefined)).toBe(true)
    expect(flat.edges.map((e) => e.id)).toEqual(['a->b', 'm->b'])
    expect(byId(flat, 'm')).toMatchObject({ kind: 'more', hidden: 3 })
  })

  it('returns a graph without folders as it is', () => {
    const g: DiagramGraph = { nodes: [item('a'), item('b')], edges: [edge('a', 'b')] }
    expect(ungroup(g)).toBe(g)
  })
})

describe('impactRanks', () => {
  const at = (id: string, tone: Tone, depth?: number): DiagramNode => ({ ...item(id, undefined, tone), ...(depth !== undefined ? { meta: { depth: String(depth) } } : {}) })
  const bubble = (id: string, meta?: Record<string, string>): DiagramNode => ({ id, kind: 'more', label: '+4', tone: 'neutral', hidden: 4, ...(meta ? { meta } : {}) })

  it('ranks the change 0, what depends on it at depth d as -d, and what it uses as +1', () => {
    const g: DiagramGraph = {
      nodes: [group('G'), at('c', 'changed', 0), at('a', 'impacted', 1), at('b', 'impacted', 2), at('u', 'neutral', 1), at('x', 'impacted')],
      edges: []
    }
    expect([...impactRanks(g)]).toEqual([['c', 0], ['a', -1], ['b', -2], ['u', 1], ['x', -1]])
  })

  it('ranks a +N bubble by the nodes it stands for, never with the change, whatever its edges', () => {
    const nodes = [
      at('c', 'changed', 0),
      at('a', 'impacted', 1),
      bubble('callers', { hub: 'a', side: 'dependents', depth: '2' }),
      bubble('uses', { hub: 'c', side: 'uses', depth: '1' }),
      bubble('capped', { side: 'dependents', depth: '1' })
    ]
    // A caller points into the capped bubble: a rank taken from that edge (-1 + 1) would put it with the change.
    const edges = [edge('a', 'c'), edge('a', 'capped'), edge('callers', 'a'), edge('c', 'uses')]
    const ranks = impactRanks({ nodes, edges })
    expect([ranks.get('callers'), ranks.get('uses'), ranks.get('capped')]).toEqual([-2, 1, -1])
    expect(impactRanks({ nodes, edges: [...edges].reverse() })).toEqual(ranks)
    expect(impactRanks({ nodes, edges: [] })).toEqual(ranks)
  })

  it('a bubble that does not say what it stands for joins the deepest callers shown, and is never ranked 0', () => {
    const plain = bubble('plain')
    expect(impactRanks({ nodes: [at('c', 'changed', 0), at('a', 'impacted', 2), plain], edges: [edge('a', 'plain')] }).get('plain')).toBe(-2)
    // No callers shown at all: still a ring out, never with the change.
    expect(impactRanks({ nodes: [at('c', 'changed', 0), at('u', 'neutral', 1), plain], edges: [edge('c', 'plain')] }).get('plain')).toBe(-1)
  })
})
