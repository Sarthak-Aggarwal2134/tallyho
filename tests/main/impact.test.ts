import { chmod, mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiagramGraph, DiagramNode } from '@shared/diagram/types'
import { describeChanges, parseDiff, resolveChanges as resolveWithLevels, type DescribedChanges, type Known } from '../../src/main/graph/changes'
import type { ChangedRange, CodeGraph } from '@shared/codeGraph'
import { DEFAULT_RELATIONS, impactGraph } from '@shared/impactGraph'
import { changeImpact } from '@shared/changeImpact'
import { createGraphService } from '../../src/main/graph/service'
import { git } from '../../src/main/git/git'
import { graphOf } from '../../src/main/codeIndex/graph'
import { indexOf } from './codeIndex/world'
import { cappedUsesGraph } from '../shared/cappedGraph'
import { cpuMs } from '../shared/cpuTime'
import { smallGraph as loadFixture } from '../shared/smallGraph'

// The real one, with a record of what it was asked.
vi.mock('../../src/main/git/git', async (load) => {
  const real = await load<typeof import('../../src/main/git/git')>()
  return { ...real, git: vi.fn(real.git) }
})

const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com']

/** With the lines alone, for what is not about how far in they stand. */
const linesOnly = (ranges: readonly ChangedRange[]): ChangedRange[] => ranges.map(({ file, start, end }) => ({ file, start, end }))
const resolveChanges = async (...args: Parameters<typeof resolveWithLevels>): ReturnType<typeof resolveWithLevels> => {
  const changes = await resolveWithLevels(...args)
  return { ...changes, ranges: linesOnly(changes.ranges) }
}

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-impact-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

const items = (g: DiagramGraph): DiagramNode[] => g.nodes.filter((n) => n.kind === 'item')
const byLabel = (g: DiagramGraph, label: string): DiagramNode | undefined => g.nodes.find((n) => n.label === label)
const run = (g: CodeGraph, changed: Array<{ file: string; start: number; end: number }>, o: { depth: number; cap: number }): DiagramGraph =>
  impactGraph(g, changed, { ...o, relations: DEFAULT_RELATIONS })
const parentOf = (g: DiagramGraph, n: DiagramNode): DiagramNode | undefined => g.nodes.find((p) => p.id === n.parentId)

describe('impactGraph', () => {
  it('walks indirect_call edges by default', () => {
    expect(DEFAULT_RELATIONS.has('indirect_call')).toBe(true)
    const g: CodeGraph = {
      nodes: [
        { id: 'a', label: 'a', file: 'x.py', line: 1 },
        { id: 'b', label: 'b', file: 'y.py', line: 1 }
      ],
      edges: [{ source: 'b', target: 'a', relation: 'indirect_call' }],
      source: { dir: '', path: '', stamp: '' }
    }
    expect(byLabel(run(g, [{ file: 'x.py', start: 1, end: 1 }], { depth: 1, cap: 60 }), 'b')?.tone).toBe('impacted')
  })

  it('seeds backoff from a change at client/retry.py:10-12', async () => {
    const g = run(await loadFixture(), [{ file: 'client/retry.py', start: 10, end: 12 }], { depth: 1, cap: 60 })
    const changed = items(g).filter((n) => n.tone === 'changed')
    expect(changed.map((n) => n.label)).toEqual(['backoff()'])
  })

  it('seeds the function a line inside its body belongs to, not its neighbours', async () => {
    const g = run(await loadFixture(), [{ file: 'client/retry.py', start: 35, end: 35 }], { depth: 1, cap: 60 })
    expect(items(g).filter((n) => n.tone === 'changed').map((n) => n.label)).toEqual(['with_retry()'])
  })

  it('depth 1 shows the direct callers as impacted inside their folder groups, and what the change uses as neutral', async () => {
    const g = run(await loadFixture(), [{ file: 'client/retry.py', start: 10, end: 12 }], { depth: 1, cap: 60 })
    const request = byLabel(g, '.request()')
    expect(request?.tone).toBe('impacted')
    expect(parentOf(g, request as DiagramNode)).toMatchObject({ id: 'dir:client', kind: 'group', label: 'client/' })
    expect(byLabel(g, 'with_retry()')?.tone).toBe('impacted')
    // Callers of the callers wait for depth 2.
    expect(byLabel(g, 'create_order()')).toBeUndefined()
    expect(byLabel(g, 'RETRY_MAX')?.tone).toBe('neutral')
    expect(parentOf(g, byLabel(g, 'RETRY_MAX') as DiagramNode)?.id).toBe('dir:shared')
  })

  it('walks callers to the chosen depth but what the change uses only one step', async () => {
    const base = await loadFixture()
    const two = run(base, [{ file: 'client/retry.py', start: 10, end: 12 }], { depth: 2, cap: 60 })
    expect(byLabel(two, 'create_order()')?.tone).toBe('impacted')
    expect(byLabel(two, 'sync_all()')?.tone).toBe('impacted')
    expect(byLabel(two, 'nightly()')).toBeUndefined()
    const three = run(base, [{ file: 'client/retry.py', start: 10, end: 12 }], { depth: 3, cap: 60 })
    expect(byLabel(three, 'nightly()')?.tone).toBe('impacted')
    expect(byLabel(three, 'fmt()')).toBeUndefined() // log's callee: two steps of "uses"
  })

  it('draws edges caller to callee with their relation, and ignores structural relations', async () => {
    const g = run(await loadFixture(), [{ file: 'client/retry.py', start: 10, end: 12 }], { depth: 1, cap: 60 })
    const [backoff, request] = [byLabel(g, 'backoff()'), byLabel(g, '.request()')]
    expect(g.edges.find((e) => e.source === request?.id && e.target === backoff?.id)).toMatchObject({ relation: 'calls' })
    expect(g.edges.some((e) => e.relation === 'contains' || e.relation === 'references')).toBe(false)
    expect(byLabel(g, 'retry.py')).toBeUndefined()
  })

  it('nests folder groups at most three levels deep, parents before children', () => {
    const node = (id: string, file: string): CodeGraph['nodes'][number] => ({ id, label: id, file, line: 1 })
    const deep: CodeGraph = {
      nodes: [node('a', 'src/app/core/net/http/client.py'), node('b', 'src/app/core/util.py'), node('c', 'top.py')],
      edges: [{ source: 'b', target: 'a', relation: 'calls' }, { source: 'c', target: 'b', relation: 'calls' }]
    } as CodeGraph
    const g = run(deep, [{ file: 'src/app/core/net/http/client.py', start: 1, end: 1 }], { depth: 3, cap: 60 })
    const groups = g.nodes.filter((n) => n.kind === 'group')
    expect(groups.map((n) => n.id)).toEqual(['dir:src', 'dir:src/app', 'dir:src/app/core'])
    expect(groups.map((n) => n.parentId)).toEqual([undefined, 'dir:src', 'dir:src/app'])
    expect(parentOf(g, byLabel(g, 'a') as DiagramNode)?.id).toBe('dir:src/app/core')
    expect(byLabel(g, 'c')?.parentId).toBeUndefined()
    expect(g.nodes.indexOf(groups[0] as DiagramNode)).toBeLessThan(g.nodes.indexOf(byLabel(g, 'a') as DiagramNode))
  })

  it('folds the leaf callers of a hub into one +N bubble', async () => {
    const g = run(await loadFixture(), [{ file: 'shared/log.py', start: 5, end: 6 }], { depth: 1, cap: 60 })
    const more = g.nodes.filter((n) => n.kind === 'more')
    // 30 handlers + request + backoff call log(); 12 stay visible, the leaf handlers beyond that fold.
    expect(more.length).toBeGreaterThan(0)
    expect(more.some((n) => n.label.startsWith('+'))).toBe(true)
    expect(byLabel(g, 'log()')?.tone).toBe('changed')
    expect(items(g).length).toBeLessThanOrEqual(13)
  })

  it('lets a bigger cap show more of a hub', async () => {
    const base = await loadFixture()
    const small = run(base, [{ file: 'shared/log.py', start: 5, end: 6 }], { depth: 1, cap: 60 })
    const big = run(base, [{ file: 'shared/log.py', start: 5, end: 6 }], { depth: 1, cap: 240 })
    expect(items(big).length).toBeGreaterThan(items(small).length)
    expect(big.nodes.some((n) => n.kind === 'more')).toBe(false)
  })

  it('holds the cap with the change always kept, extra impact becoming +N per folder', async () => {
    const base = await loadFixture()
    // A hub whose callers each have their own callers, so nothing folds and the cap does the work.
    const nodes = [...base.nodes]
    const edges = [...base.edges]
    for (let i = 0; i < 30; i++) {
      nodes.push({ id: `job_${i}`, label: `job_${i}()`, file: 'workers/jobs.py', line: 20 + i * 5 })
      edges.push({ source: `job_${i}`, target: base.nodes.find((n) => n.label === `handler_${i}()`)?.id ?? '', relation: 'calls' })
    }
    const g = run({ ...base, nodes, edges }, [{ file: 'shared/log.py', start: 5, end: 6 }], { depth: 2, cap: 10 })
    expect(items(g).length).toBeLessThanOrEqual(10)
    expect(byLabel(g, 'log()')?.tone).toBe('changed')
    const more = g.nodes.filter((n) => n.kind === 'more')
    expect(more.length).toBeGreaterThan(0)
    expect(more.reduce((s, n) => s + (n.hidden ?? 0), 0)).toBeGreaterThan(30)
    // Every edge lands on something that is drawn.
    const ids = new Set(g.nodes.map((n) => n.id))
    expect(g.edges.every((e) => ids.has(e.source) && ids.has(e.target))).toBe(true)
  })

  it('prefers shallow impact over deep when the cap bites', async () => {
    const g = run(await loadFixture(), [{ file: 'client/retry.py', start: 10, end: 12 }], { depth: 3, cap: 4 })
    const labels = items(g).map((n) => n.label)
    expect(labels).toContain('backoff()')
    expect(labels).not.toContain('nightly()')
  })

  it('describes each +N bubble by what it stands for: their side and nearest depth', async () => {
    // The cap: u() (what s() uses) alone in b/, eleven depth-1 callers in c/.
    const capped = run(cappedUsesGraph('callers-first'), [{ file: 'a/s.py', start: 1, end: 1 }], { depth: 2, cap: 60 })
    const bubble = (folder: string): DiagramNode | undefined => capped.nodes.find((n) => n.kind === 'more' && n.parentId === folder)
    expect(bubble('dir:b')).toMatchObject({ hidden: 1, meta: { side: 'uses', depth: '1' } })
    expect(bubble('dir:c')).toMatchObject({ hidden: 11, meta: { side: 'dependents', depth: '1' } })
    // A busy hub: log()'s leaf callers (depth 1) fold together with fmt(), which it uses; callers win the side.
    const folded = run(await loadFixture(), [{ file: 'shared/log.py', start: 5, end: 6 }], { depth: 1, cap: 60 })
    const hub = folded.nodes.find((n) => n.kind === 'more' && n.meta?.['hub'] === byLabel(folded, 'log()')?.id)
    expect(hub?.meta).toMatchObject({ side: 'dependents', depth: '1' })
  })

  it('returns an empty graph when nothing changed', async () => {
    const g = await loadFixture()
    expect(run(g, [], { depth: 2, cap: 60 })).toEqual({ nodes: [], edges: [] })
    expect(items(run(g, [{ file: 'README.md', start: 1, end: 3 }], { depth: 2, cap: 60 }))).toHaveLength(0)
  })

  it('seeds every node of a file that has no line info', () => {
    const g: CodeGraph = {
      nodes: [
        { id: 'x', label: 'x', file: 'lib/a.go' },
        { id: 'y', label: 'y', file: 'lib/a.go' },
        { id: 'z', label: 'z', file: 'lib/b.go' }
      ],
      edges: [{ source: 'z', target: 'x', relation: 'calls' }],
      source: { dir: '', path: '', stamp: '' }
    }
    const out = run(g, [{ file: 'lib/a.go', start: 100, end: 100 }], { depth: 1, cap: 60 })
    expect(items(out).filter((n) => n.tone === 'changed').map((n) => n.label).sort()).toEqual(['x', 'y'])
    expect(byLabel(out, 'z')?.tone).toBe('impacted')
  })

  it('indexes 40,000 nodes on one line without freezing main', () => {
    const graph: CodeGraph = {
      nodes: Array.from({ length: 40_000 }, (_, i) => ({ id: `n${i}`, label: `f${i}`, file: 'dist/app.min.js', line: 1 })),
      edges: [],
      source: { dir: '/r', path: '/r', stamp: '1' }
    }
    expect(cpuMs(() => run(graph, [{ file: 'src/other.ts', start: 1, end: 1 }], { depth: 2, cap: 60 }))).toBeLessThan(500)
  })

  it('a node covers up to the next node that starts on a later line, also when several share a line', () => {
    const at = (id: string, line: number): CodeGraph['nodes'][number] => ({ id, label: id, file: 'm.py', line })
    const g: CodeGraph = { nodes: [at('a', 1), at('b', 1), at('c', 5), at('d', 9)], edges: [], source: { dir: '', path: '', stamp: '' } }
    const hit = (line: number): string[] => items(run(g, [{ file: 'm.py', start: line, end: line }], { depth: 1, cap: 60 })).map((n) => n.label)
    expect([hit(1), hit(4), hit(5), hit(8), hit(400)]).toEqual([['a', 'b'], ['a', 'b'], ['c'], ['c'], ['d']])
  })
})

describe('impactGraph with a very large change', () => {
  /** One changed function in each of these files, called `f<index>()`. */
  const functionsIn = (files: string[]): CodeGraph['nodes'] => files.map((file, i) => ({ id: `n${i}`, label: `f${i}()`, file, line: (i % 1000) * 10 + 1 }))
  const graphOf = (nodes: CodeGraph['nodes'], edges: CodeGraph['edges'] = []): CodeGraph => ({ nodes, edges, source: { dir: '', path: '', stamp: '' } })
  const wholeFiles = (nodes: CodeGraph['nodes']): Array<{ file: string; start: number; end: number }> =>
    [...new Set(nodes.map((n) => n.file))].map((file) => ({ file, start: 1, end: Number.MAX_SAFE_INTEGER }))
  const calls = (source: string, target: string): CodeGraph['edges'][number] => ({ source, target, relation: 'calls' })
  const changedCards = (g: DiagramGraph): DiagramNode[] => items(g).filter((n) => n.tone === 'changed')

  it('still gives a graph that can be drawn', () => {
    const nodes = functionsIn(Array.from({ length: 2_000 }, (_, i) => `src/p${i % 40}/f${Math.floor(i / 10)}.ts`))
    const g = run(graphOf(nodes), wholeFiles(nodes), { depth: 2, cap: 60 })
    expect(items(g).length).toBeLessThanOrEqual(240)
  })

  it('past 240 changed nodes, they fold into one card per folder that says how many it holds; at 240 they do not', () => {
    const nodes = functionsIn([...Array<string>(150).fill('src/api/a.ts'), ...Array<string>(149).fill('src/db/d.ts'), 'main.ts'])
    const caller = { id: 'run', label: 'run()', file: 'cli/run.ts', line: 1 }
    const g = run(graphOf([...nodes, caller], [calls('run', 'n0'), calls('run', 'n1'), calls('n0', 'n1'), calls('n0', 'n150')]), wholeFiles(nodes), { depth: 2, cap: 60 })
    const cards = changedCards(g)
    expect(cards.map((n) => [n.label, n.sublabel, n.parentId, n.hidden])).toEqual([
      ['api/', '150 changed in src/api/', 'dir:src/api', 150],
      ['db/', '149 changed in src/db/', 'dir:src/db', 149],
      ['./', '1 changed', undefined, 1]
    ])
    // What the change reaches is drawn as before, and its edges lead to the cards.
    const [api, db] = cards
    expect(byLabel(g, 'run()')?.tone).toBe('impacted')
    expect(g.edges.map((e) => [e.source, e.target, e.count ?? 1])).toEqual([['run', api?.id, 2], [api?.id, db?.id, 1]])

    const fewer = nodes.slice(0, 240)
    expect(changedCards(run(graphOf(fewer), wholeFiles(fewer), { depth: 2, cap: 60 })).map((n) => n.label)).toEqual(fewer.map((n) => n.label))
  })

  it('with more than 240 folders, a card stands for a folder further up, and the emptied folders go', () => {
    const nodes = functionsIn(Array.from({ length: 300 }, (_, i) => `app${i % 3}/p${i}/x.ts`))
    const g = run(graphOf(nodes), wholeFiles(nodes), { depth: 2, cap: 60 })
    expect(g.nodes.map((n) => [n.kind, n.label, n.sublabel, n.parentId])).toEqual([
      ['group', 'app0/', undefined, undefined],
      ['group', 'app1/', undefined, undefined],
      ['group', 'app2/', undefined, undefined],
      ['item', 'app0/', '100 changed in app0/', 'dir:app0'],
      ['item', 'app1/', '100 changed in app1/', 'dir:app1'],
      ['item', 'app2/', '100 changed in app2/', 'dir:app2']
    ])
    // Each says for how many folders it stands. One that stands for its own folder alone has nothing to say.
    expect(changedCards(g).map((n) => n.meta)).toEqual([{ folders: '100' }, { folders: '100' }, { folders: '100' }])
    const own = functionsIn(Array.from({ length: 300 }, (_, i) => `src/p${i % 20}/x.ts`))
    expect(changedCards(run(graphOf(own), wholeFiles(own), { depth: 2, cap: 60 })).every((n) => n.meta === undefined)).toBe(true)
    const apart = functionsIn(Array.from({ length: 300 }, (_, i) => `top${i}/x.ts`))
    expect(run(graphOf(apart), wholeFiles(apart), { depth: 2, cap: 60 }).nodes.map((n) => [n.label, n.sublabel])).toEqual([['./', '300 changed']])
  })

  it('never folds a card of changed nodes into the "+N" of a busy neighbour', () => {
    const nodes = functionsIn(Array.from({ length: 300 }, (_, i) => `src/p${i % 20}/x.ts`))
    const helper = { id: 'helper', label: 'helper()', file: 'lib/h.ts', line: 1 }
    const g = run(graphOf([...nodes, helper], nodes.slice(0, 20).map((n) => calls(n.id, 'helper'))), wholeFiles(nodes), { depth: 2, cap: 60 })
    expect(changedCards(g)).toHaveLength(20)
    expect(g.nodes.some((n) => n.kind === 'more')).toBe(false)
  })
})

describe('resolveChanges without a graph commit', () => {
  const changedRanges = async (worktree: string) => (await resolveChanges(worktree)).ranges
  const commit = (cwd: string, msg: string): Promise<string> => git(cwd, [...ID, 'commit', '-q', '-am', msg])

  async function repo(): Promise<string> {
    await git(dir, ['init', '-q', '-b', 'main'])
    await writeFile(join(dir, 'a.py'), ['one', 'two', 'three', 'four', 'five'].join('\n') + '\n')
    await writeFile(join(dir, 'b.py'), 'x\ny\n')
    await git(dir, ['add', '.'])
    await commit(dir, 'init')
    return dir
  }

  it('returns the one edited line', async () => {
    await repo()
    await writeFile(join(dir, 'a.py'), ['one', 'TWO', 'three', 'four', 'five'].join('\n') + '\n')
    expect(await changedRanges(dir)).toEqual([{ file: 'a.py', start: 2, end: 2 }])
  })

  it('never writes the index, so it cannot make a commit in the worktree fail, and leaves out a file that was only touched', async () => {
    await repo()
    const index = join(dir, '.git', 'index')
    await utimes(join(dir, 'b.py'), new Date(2020, 0, 1), new Date(2020, 0, 1))
    const before = await readFile(index)
    expect(await changedRanges(dir)).toEqual([])
    expect((await readFile(index)).equals(before)).toBe(true)
    await writeFile(join(dir, 'a.py'), ['one', 'TWO', 'three', 'four', 'five'].join('\n') + '\n')
    expect(await changedRanges(dir)).toEqual([{ file: 'a.py', start: 2, end: 2 }])
    expect((await readFile(index)).equals(before)).toBe(true)
  })

  it('covers commits on a branch plus uncommitted and untracked changes, in old-side (graph-side) lines', async () => {
    await repo()
    await git(dir, ['checkout', '-q', '-b', 'feat'])
    await writeFile(join(dir, 'a.py'), ['one', 'two', 'three', 'four', 'FIVE', 'six'].join('\n') + '\n')
    await commit(dir, 'edit tail')
    await writeFile(join(dir, 'b.py'), 'x\n') // deletes line 2 (uncommitted)
    await writeFile(join(dir, 'new.py'), 'def f():\n  pass\n') // untracked
    const ranges = await changedRanges(dir)
    expect(ranges).toContainEqual({ file: 'a.py', start: 5, end: 5 })
    expect(ranges).toContainEqual({ file: 'b.py', start: 2, end: 2 })
    expect(ranges.find((r) => r.file === 'new.py')).toMatchObject({ start: 1 })
    expect(ranges.find((r) => r.file === 'new.py')?.end).toBeGreaterThan(1000)
  })

  it('is empty on a clean checkout', async () => {
    await repo()
    expect(await changedRanges(dir)).toEqual([])
  })

  it('treats a deleted file as wholly changed', async () => {
    await repo()
    await rm(join(dir, 'b.py'))
    const ranges = await changedRanges(dir)
    expect(ranges.find((r) => r.file === 'b.py')).toMatchObject({ start: 1 })
  })
})

describe('parseDiff', () => {
  it('reads hunk headers into old-side ranges (a pure insertion anchors to the line before it) and is not fooled by content that looks like headers', () => {
    const diff = [
      'diff --git a/m.py b/m.py',
      'index 1..2 100644',
      '--- a/m.py',
      '+++ b/m.py',
      '@@ -3 +3,2 @@ def f():',
      '--- not a header',
      '+++ not a header either',
      '@@ -10,2 +11,0 @@',
      '-gone',
      '-gone',
      '@@ -20,0 +21,3 @@',
      '+new',
      '+new',
      '+new'
    ].join('\n')
    expect(linesOnly(parseDiff(diff))).toEqual([
      { file: 'm.py', start: 3, end: 3 },
      { file: 'm.py', start: 10, end: 11 },
      { file: 'm.py', start: 20, end: 20 }
    ])
  })
})

describe('how far in a change stands', () => {
  const HEAD = ['class Client {', '  url = 1', '  /**', '   * Sends it.', '   */', '  send() {', '    return go(', '      1', '    )', '  }', '  tries = 3', '}', 'const LIMIT = 5', 'function go() {', '  return 1', '}'].join('\n') + '\n'
  it.each<[string, (lines: string[]) => void, Array<[number, 0 | 1 | undefined, true | undefined]>]>([
    ['a constant between two functions', (l) => (l[12] = 'const LIMIT = 6'), [[13, 0, undefined]]],
    ['a field between two methods', (l) => (l[10] = '  tries = 4'), [[11, 1, undefined]]],
    ['a line of a method', (l) => (l[7] = '      2'), [[8, undefined, undefined]]],
    ['what only closes', (l) => (l[8] = '    );'), [[9, undefined, undefined]]],
    ['a line of a comment', (l) => (l[3] = '   * Sends it at once.'), [[4, undefined, undefined]]],
    ['a comment that begins between two methods', (l) => l.splice(10, 0, '  // It is sent once.', '  /** Tries. */', '  # not here'), [[10, undefined, true]]],
    ['a comment beside a field', (l) => l.splice(10, 0, '  // It is sent once.', '  more = 1'), [[10, 1, true]]],
    ['a new function', (l) => l.push('function more() {', '  return 2', '}'), [[16, 0, true]]]
  ])('says it of %s', async (_, change, expected) => {
    await git(dir, ['init', '-q', '-b', 'main'])
    await writeFile(join(dir, 'c.ts'), HEAD)
    await git(dir, ['add', '.'])
    await git(dir, [...ID, 'commit', '-q', '-m', 'start'])
    const lines = HEAD.trimEnd().split('\n')
    change(lines)
    await writeFile(join(dir, 'c.ts'), lines.join('\n') + '\n')
    expect((await resolveWithLevels(dir)).ranges.map((r) => [r.start, r.level, r.isInsert])).toEqual(expected)
  })
})

describe('what is certain, from the edit to who relies on it', () => {
  /** `first()` and a class with a constructor, `send()` and `close()`, each as this language writes them. */
  const LANGUAGES = {
    python: {
      file: 'client.py',
      text: 'LIMIT = 3\n\n\ndef first(x):\n    y = x\n    return y\n\n\nclass Client:\n    url = "a"\n\n    def __init__(self):\n        self.a = 1\n\n    def send(self):\n        go(self.a)\n        return 2\n\n    def close(self):\n        return 3\n',
    },
    typescript: {
      file: 'client.ts',
      text: "const LIMIT = 3\n\nexport function first(x: number): number {\n  const y = x\n  return y\n}\n\nexport class Client {\n  url = 'a'\n\n  constructor(private a: number) {\n    go(a)\n  }\n\n  send(): number {\n    go(this.a)\n    return 2\n  }\n\n  close(): number {\n    return 3\n  }\n}\n",
    },
    java: {
      file: 'Client.java',
      text: 'package x;\n\npublic class Client {\n    private String url = "a";\n\n    public Client(int a) {\n        go(a);\n    }\n\n    public int send() {\n        go(this.a);\n        return 2;\n    }\n\n    @Deprecated\n    public int close() {\n        return 3;\n    }\n}\n',
    }
  }
  type Language = keyof typeof LANGUAGES
  /** Those who use the first text, each in a file with the name of what it does. `near` hands out a client, so that `go` and `shut` do not name the class. */
  const USERS: Record<Language, Record<string, string>> = {
    python: {
      'importer.py': 'import client\n',
      'near.py': 'from client import Client\ndef near() -> Client: ...\n',
      'first.py': 'from client import first\ndef use():\n    first(1)\n',
      'make.py': 'from client import Client\ndef use():\n    Client()\n',
      'sub.py': 'from client import Client\nclass Sub(Client): pass\n',
      'go.py': 'from near import near\ndef use():\n    near().send()\n',
      'shut.py': 'from near import near\ndef use():\n    near().close()\n'
    },
    typescript: {
      'importer.ts': "import * as client from './client'\n",
      'near.ts': "import type { Client } from './client'\nexport declare function near(): Client\n",
      'first.ts': "import { first } from './client'\nexport const use = () => first(1)\n",
      'make.ts': "import { Client } from './client'\nexport const use = () => new Client(1)\n",
      'sub.ts': "import { Client } from './client'\nexport class Sub extends Client {}\n",
      'go.ts': "import { near } from './near'\nexport const use = () => near().send()\n",
      'shut.ts': "import { near } from './near'\nexport const use = () => near().close()\n"
    },
    java: {
      'near.java': 'package x;\nclass Near { static Client near() { return null; } }\n',
      'make.java': 'package x;\nclass Make { Object use() { return new Client(1); } }\n',
      'sub.java': 'package x;\nclass Sub extends Client {}\n',
      'go.java': 'package x;\nclass Go { void use() { Near.near().send(); } }\n',
      'shut.java': 'package x;\nclass Shut { void use() { Near.near().close(); } }\n'
    }
  }
  const graphFor = async (language: Language): Promise<CodeGraph> => graphOf(await indexOf({ [LANGUAGES[language].file]: LANGUAGES[language].text, ...USERS[language] }), { dir })
  /** Who relies on it for certain, who may, and whether the file has a change that nobody can place. */
  const after = async (language: Language, ...edits: Array<[was: string, is: string]>): Promise<{ sure: string; maybe: string; unsure: boolean }> => {
    const { file, text } = LANGUAGES[language]
    await git(dir, ['init', '-q', '-b', 'main'])
    await writeFile(join(dir, file), text)
    await git(dir, ['add', '.'])
    await git(dir, [...ID, 'commit', '-q', '-m', 'start'])
    let now = text
    for (const [was, is] of edits) {
      expect(now.split(was)).toHaveLength(2)
      now = now.replace(was, () => is)
    }
    await writeFile(join(dir, file), now)
    const r = changeImpact(await graphFor(language), (await resolveWithLevels(dir)).ranges, [file])
    const names = (list: typeof r.direct): string => list.map((d) => d.path.replace(/\.\w+$/, '')).filter((name) => name !== 'near').join(' ')
    return { sure: names(r.direct), maybe: names(r.partly), unsure: r.unsure.length > 0 }
  }
  const ALL = { python: 'go make shut sub', typescript: 'go make shut sub', java: 'go make shut sub' }
  const EACH = Object.keys(LANGUAGES) as Language[]

  const PING = {
    python: '    def ping(self):\n        return 4\n',
    typescript: '  ping(): number {\n    return 4\n  }\n',
    java: '    public int ping() {\n        return 4;\n    }\n'
  }
  const CLOSE = {
    python: '    def close(self):\n        return 3\n',
    typescript: '  close(): number {\n    return 3\n  }\n',
    java: '    @Deprecated\n    public int close() {\n        return 3;\n    }\n'
  }
  const FIELD = { python: '    url = "a"\n', typescript: "  url = 'a'\n", java: '    private String url = "a";\n' }

  describe.each(EACH)('in %s', (language) => {
    const [ping, close, field] = [PING[language], CLOSE[language], FIELD[language]]

    it('a new method makes nobody certain, wherever it stands: who uses the class may be affected', async () => {
      const last = await after(language, [close, `${close}\n${ping}`])
      expect(last).toEqual({ sure: '', maybe: 'make shut sub', unsure: false })
    })
    it('nor does one in the middle', async () => {
      expect(await after(language, [close, `${ping}\n${close}`])).toEqual({ sure: '', maybe: 'go make sub', unsure: false })
    })
    it('nor one that comes first', async () => {
      expect(await after(language, [field, `${ping}\n${field}`])).toEqual({ sure: '', maybe: 'make sub', unsure: false })
    })
    it('nor one with a comment or a note above it', async () => {
      const above = { python: '    # Pings.\n    @staticmethod\n', typescript: '  /**\n   * Pings.\n   */\n  @Once()\n', java: '    /** Pings. */\n    @Override\n' }[language]
      expect(await after(language, [close, `${close}\n${above}${ping}`])).toEqual({ sure: '', maybe: 'make shut sub', unsure: false })
    })
    it('a method that is gone, with the empty line above it or below it, is certain for those who used it, and for nobody else', async () => {
      expect(await after(language, [`\n${close}`, ''])).toEqual({ sure: 'shut', maybe: 'make sub', unsure: false })
    })
    it('and so is one in the middle', async () => {
      const send = LANGUAGES[language].text.split(/(?=^ +(?:def send|send\(|public int send))/m)[1]!.split(/(?<=^\n)/m)[0]!
      expect(await after(language, [send, ''])).toEqual({ sure: 'go', maybe: 'make sub', unsure: false })
    })
    it('a method with another name is gone, and its class is not certain', async () => {
      expect(await after(language, ['close(', 'shut('])).toEqual({ sure: 'shut', maybe: 'make sub', unsure: false })
    })
    it('a changed line of a method followed directly by a new method is certain for its callers alone', async () => {
      const [line, changed] = language === 'java' ? ['return 3;', 'return 5;'] : ['return 3', 'return 5']
      expect(await after(language, [close, `${close.replace(line, changed)}\n${ping}`])).toEqual({ sure: 'shut', maybe: 'make sub', unsure: false })
    })
    it.each<[string, (field: string) => Array<[string, string]>]>([
      ['a changed one', (f) => [[f, f.replace('a', 'b')]]],
      ['one more', (f) => [[f, f + f.replace('url', 'more')]]],
      ['one that is gone', (f) => [[f, '']]],
      ['one below the methods, beside a new method', (f) => [[close, `${close}\n${ping}\n${f.replace('url', 'more')}`]]],
      ['one in the place of a method', (f) => [[close, f.replace('url', 'more')]]]
    ])('a field of its own is certain for all: %s', async (_, edits) => {
      expect(await after(language, ...edits(field))).toMatchObject({ sure: ALL[language], maybe: '', unsure: false })
    })
    it('so is the constructor, changed or new, and the head', async () => {
      const [was, is] = { python: ['self.a = 1', 'self.a = 2'], typescript: ['    go(a)', '    go(a + 1)'], java: ['go(a);', 'go(a + 1);'] }[language] as [string, string]
      expect(await after(language, [was, is])).toMatchObject({ sure: ALL[language], maybe: '' })
      await rm(join(dir, '.git'), { recursive: true })
      const extra = { python: '    def __new__(cls):\n        return 4\n', typescript: '  constructor(b: string) {\n    go(b)\n  }\n', java: '    Client() {\n        go(4);\n    }\n' }[language]
      expect(await after(language, [close, `${extra}\n${close}`])).toMatchObject({ sure: ALL[language], maybe: '' })
      await rm(join(dir, '.git'), { recursive: true })
      const [head, other] = { python: ['class Client:', 'class Client(Base):'], typescript: ['class Client {', 'class Client extends Base {'], java: ['class Client {', 'class Client extends Base {'] }[language] as [string, string]
      expect(await after(language, [head, other])).toMatchObject({ sure: ALL[language], maybe: '' })
    })
    it('what nobody can tell may affect all of them, those who call a method too', async () => {
      const odd = { python: '    register(3)\n', typescript: '  static {\n    go(3)\n  }\n', java: '    static {\n        go(3);\n    }\n' }[language]
      expect(await after(language, [close, `${odd}\n${close}`])).toEqual({ sure: '', maybe: ALL[language], unsure: false })
    })
  })

  describe.each([
    {
      language: 'python',
      file: 'o.py',
      text: 'class Outer:\n    class Inner:\n        def go(self):\n            a = 1\n            return a\n\n    def after(self):\n        return 1\n',
      starts: { Outer: 'class Outer', Inner: 'class Inner', '.go()': 'def go', '.after()': 'def after' },
      last: '            return a\n',
      method: '\n        def more(self):\n            return 2\n',
      line: '            print(a)\n'
    },
    {
      language: 'java',
      file: 'O.java',
      text: 'class Outer {\n    static class Inner {\n        int go() {\n            int a = 1;\n            return a;\n        }\n    }\n\n    int after() {\n        return 1;\n    }\n}\n',
      starts: { Outer: 'class Outer', Inner: 'class Inner', '.go()': 'int go', '.after()': 'int after' },
      last: '            return a;\n        }\n',
      method: '\n        private List<String> more(int b) {\n            return b;\n        }\n',
      line: '            b(a);\n'
    }
  ])('in a class inside a class in $language', ({ file, text, starts, last, method, line }) => {
    const answer = async (was: string, is: string): Promise<[string[], string[], string[]]> => {
      await git(dir, ['init', '-q', '-b', 'main'])
      await writeFile(join(dir, file), text)
      await git(dir, ['add', '.'])
      await git(dir, [...ID, 'commit', '-q', '-m', 'start'])
      await writeFile(join(dir, file), text.replace(was, () => is))
      const own = Object.entries(starts).map(([label, begin]) => ({ id: label, label, file, line: text.split('\n').findIndex((l) => l.includes(begin)) + 1 }))
      const users = Object.keys(starts).map((label) => ({ id: `uses ${label}`, label: 'use()', file: `uses ${label}`, line: 1 }))
      const r = changeImpact(
        {
          nodes: [{ id: file, label: file, file, line: 1 }, ...own, ...users],
          edges: [
            { source: file, target: 'Outer', relation: 'contains' },
            { source: 'Outer', target: 'Inner', relation: 'contains' },
            { source: 'Inner', target: '.go()', relation: 'method' },
            { source: 'Outer', target: '.after()', relation: 'method' },
            ...users.map((n) => ({ source: n.id, target: n.id.slice(5), relation: 'calls' }))
          ],
          source: { dir: '', path: '', stamp: '' }
        },
        (await resolveWithLevels(dir)).ranges,
        [file]
      )
      return [r.direct.map((d) => d.path), r.partly.map((d) => d.path), r.unsure]
    }
    it('a new method makes nobody certain', async () => {
      expect(await answer(last, last + method)).toEqual([[], ['uses .go()', 'uses Inner', 'uses Outer'], []])
    })
    it('a new line of a method does, also beside a new method', async () => {
      const [certain] = await answer(last, line + last)
      expect(certain).toEqual(['uses .go()'])
      await rm(join(dir, '.git'), { recursive: true })
      expect((await answer(last, line + last + method))[0]).toEqual(['uses .go()'])
    })
  })

  it('a function inside of a function that is used there changes it', async () => {
    expect((await after('python', ['        go(self.a)\n', '        def ready():\n            return 1\n\n        go(ready())\n        go(self.a)\n'])).sure).toBe('go')
  })

  describe('with a note above it', () => {
    const { python, java } = LANGUAGES
    const plain = { python: python.text, java: java.text }
    afterEach(() => {
      python.text = plain.python
      java.text = plain.java
    })
    it('the head of a class is the same with an annotation above it', async () => {
      java.text = plain.java.replace('public class', '@Service\npublic class')
      expect(await after('java', ['class Client {', 'class Client extends Base {'])).toEqual({ sure: ALL.java, maybe: '', unsure: false })
    })
    it('a method that is gone says nothing of the one above, also with a decorator of its own', async () => {
      python.text = plain.python.replace('    def close', '    @property\n    def close')
      expect(await after('python', ['\n    @property\n    def close(self):\n        return 3\n', ''])).toEqual({ sure: 'shut', maybe: 'make sub', unsure: false })
    })
  })

  describe.each(['python', 'typescript'] as const)('a function in %s', (language) => {
    const [line, changed] = ['return y', 'return y + 1']
    const second = { python: 'def second(x):\n    y = 7\n    return x\n', typescript: 'export function second(x: number): number {\n  const y = 7\n  return x\n}\n' }[language]
    const end = { python: '', typescript: '}\n' }[language]
    const gap = { python: '\n\n', typescript: '\n' }[language]
    // Those who use the class import the file as well.
    const all = 'importer make sub'

    it('that changed and is followed directly by a new one is certain for its callers', async () => {
      expect(await after(language, [`${line}\n${end}`, `${changed}\n${end}${gap}${second}`])).toMatchObject({ sure: 'first' })
    })
    it('and by a new constant: that one alone cannot be placed', async () => {
      expect(await after(language, [`${line}\n${end}`, `${changed}\n${end}${gap}MORE = 4\n`])).toEqual({ sure: 'first', maybe: all, unsure: true })
    })
    it('a new one below it alone does not make its callers certain', async () => {
      expect(await after(language, [`${line}\n${end}`, `${line}\n${end}${gap}${second}`])).toEqual({ sure: '', maybe: `first ${all}`, unsure: true })
    })
  })

  it('in Python git puts both into one hunk: then nothing is left that cannot be placed, also when the function only got a line more', async () => {
    expect(await after('python', ['    return y\n', '    return y + 1\n\n\ndef second(x):\n    return x\n'])).toEqual({ sure: 'first', maybe: '', unsure: false })
    await rm(join(dir, '.git'), { recursive: true })
    expect(await after('python', ['    return y\n', '    return y\n    go(y)\n\n\ndef second(x):\n    return x\n'])).toEqual({ sure: 'first', maybe: '', unsure: false })
  })
  it('a function that got a line in the place of the one below it changed too, and that one is gone', async () => {
    expect(await after('python', ['    def close(self):\n        return 3\n', '        go(5)\n'])).toEqual({ sure: 'go shut', maybe: 'make sub', unsure: false })
  })
  it('a docstring of the class is no field', async () => {
    expect(await after('python', ['    url = "a"\n', '    """Sends: once (or twice)."""\n    url = "a"\n'])).toEqual({ sure: '', maybe: ALL.python, unsure: false })
  })
})

describe('graph service', () => {
  const ticket = (): { id: string; worktree: string; repo: string } => ({ id: 't', worktree: dir, repo: dir })
  const range = { file: 'client/retry.py', start: 10, end: 12 }

  async function service(over: { ranges?: typeof range[]; now?: () => number; approximate?: boolean } = {}): Promise<{ svc: ReturnType<typeof createGraphService>; diffs: () => number }> {
    const graph = await loadFixture()
    let calls = 0
    const svc = createGraphService({
      provider: { load: async () => graph },
      now: over.now ?? (() => 0),
      changes: async () => (calls++, { ranges: over.ranges ?? [range], approximate: over.approximate ?? false })
    })
    return { svc, diffs: () => calls }
  }

  it('answers ok with the changed count', async () => {
    const { svc } = await service()
    expect(await svc.impact(ticket(), { depth: 1, cap: 60 })).toEqual({ kind: 'ok', graph: expect.anything(), changedCount: 1, total: expect.any(Number), truncated: false })
  })

  it('reports no-changes when the diff is empty or touches nothing in the graph', async () => {
    expect(await (await service({ ranges: [] })).svc.impact(ticket(), { depth: 1, cap: 60 })).toMatchObject({ kind: 'empty', reason: 'no-changes' })
    expect(await (await service({ ranges: [{ file: 'README.md', start: 1, end: 2 }] })).svc.impact(ticket(), { depth: 1, cap: 60 })).toMatchObject({ kind: 'empty', reason: 'no-changes' })
  })

  it('says which branch the ticket is the same as when nothing differs from it', async () => {
    const graph = await loadFixture()
    const svc = createGraphService({
      provider: { load: async () => graph },
      now: () => 0,
      changes: async () => ({ ranges: [], approximate: false, sameAs: 'main' })
    })
    expect(await svc.impact(ticket(), { depth: 1, cap: 60 })).toEqual({ kind: 'empty', reason: 'no-changes', sameAs: 'main' })
  })

  it('counts every changed node, also when they fold into cards, and says nothing is cut when only they are folded', async () => {
    const nodes = Array.from({ length: 300 }, (_, i) => ({ id: `n${i}`, label: `f${i}()`, file: `src/p${i % 5}/x.ts`, line: i + 1 }))
    const svc = createGraphService({
      provider: { load: async () => ({ nodes, edges: [], source: { dir, path: '', stamp: '' } }) },
      now: () => 0,
      changes: async () => ({ ranges: nodes.map((n) => ({ file: n.file, start: n.line, end: n.line })), approximate: false })
    })
    expect(await svc.impact(ticket(), { depth: 1, cap: 60 })).toMatchObject({ kind: 'ok', changedCount: 300, total: 300, truncated: false })
  })

  it('flags a truncated result and reuses a result for 5 s', async () => {
    let t = 0
    const { svc } = await service({ ranges: [{ file: 'shared/log.py', start: 5, end: 6 }], now: () => t })
    const first = await svc.impact(ticket(), { depth: 1, cap: 100 })
    expect(first).toMatchObject({ kind: 'ok', truncated: true })
    // log() itself, its 32 callers and what it uses, before the leaf callers fold.
    expect(first).toMatchObject({ total: 34 })
    t = 4000
    expect(await svc.impact(ticket(), { depth: 1, cap: 100 })).toBe(first)
    expect(await svc.impact(ticket(), { depth: 2, cap: 100 })).not.toBe(first)
    t = 5001
    expect(await svc.impact(ticket(), { depth: 1, cap: 100 })).not.toBe(first)
  })

  it('passes the graph commit to the diff, and reports approximate line matching', async () => {
    const seen: Array<string | undefined> = []
    const graph = await loadFixture()
    const svc = createGraphService({ provider: { load: async () => graph }, now: () => 0, changes: async (_w, builtAt) => (seen.push(builtAt), { ranges: [range], approximate: true }) })
    expect(await svc.impact(ticket(), { depth: 1, cap: 60 })).toMatchObject({ kind: 'ok', approximate: true })
    expect(seen).toEqual(['b1c3754d2f7cf798d7b4e8b0b4d6718212b48541'])
  })

  it('says that there is no code where the graph is none', async () => {
    const svc = createGraphService({ provider: { load: async () => null }, now: () => 0 })
    expect(await svc.impact(ticket(), { depth: 2, cap: 60 })).toEqual({ kind: 'empty', reason: 'no-code' })
  })

  describe('while the code is read for the first time', () => {
    const none = { files: [], since: 'HEAD', ranges: [], approximate: false }
    function slow(): { svc: ReturnType<typeof createGraphService>; ready: (graph: CodeGraph) => void; fail: (err: Error) => void; loads: () => number } {
      let count = 0
      let done: { ready(g: CodeGraph): void; fail(e: Error): void }
      const load = (): Promise<CodeGraph> => (count++, new Promise((ready, fail) => (done = { ready, fail })))
      const svc = createGraphService({ provider: { load }, now: () => 0, describe: async () => none, waitMs: 5 })
      return { svc, ready: (g) => done.ready(g), fail: (e) => done.fail(e), loads: () => count }
    }
    const graphOfChange = async (svc: ReturnType<typeof createGraphService>): Promise<unknown> => {
      const r = await svc.change(ticket())
      return r.kind === 'ok' && r.graph
    }

    it('the files come all the same, and it is read only once, however often it is asked for', async () => {
      const { svc, ready, loads } = slow()
      expect(await graphOfChange(svc)).toEqual({ kind: 'making' })
      expect(await graphOfChange(svc)).toEqual({ kind: 'making' })
      ready(await loadFixture())
      expect(await graphOfChange(svc)).toMatchObject({ kind: 'ok' })
      expect(loads()).toBe(1)
      // The next one is read anew.
      expect(await graphOfChange(svc)).toEqual({ kind: 'making' })
      expect(loads()).toBe(2)
    })

    it('a reading that fails says why, once, and the next one tries again', async () => {
      const { svc, fail, loads } = slow()
      expect(await graphOfChange(svc)).toEqual({ kind: 'making' })
      fail(new Error('The code index stopped.'))
      expect(await graphOfChange(svc)).toEqual({ kind: 'unreadable', message: 'The code index stopped.' })
      expect(await graphOfChange(svc)).toEqual({ kind: 'making' })
      expect(loads()).toBe(2)
    })
  })
})

describe('the change for the picture', () => {
  const commit = (cwd: string, msg: string): Promise<string> => git(cwd, [...ID, 'commit', '-q', '-am', msg])

  /** A ticket's worktree with one file of each kind; a teammate's commit is on main meanwhile. */
  async function ticket(): Promise<string> {
    await git(dir, ['init', '-q', '-b', 'main'])
    await mkdir(join(dir, 'client'))
    await writeFile(join(dir, 'client/retry.py'), Array.from({ length: 40 }, (_, i) => `    # ${i + 1}`).join('\n') + '\n')
    for (const name of ['gone.py', 'other.py', 'half.py', 'kept.py']) await writeFile(join(dir, name), 'a\nb\nc\n')
    await git(dir, ['add', '.'])
    await commit(dir, 'start')
    const wt = join(dir, 'wt')
    await git(dir, ['worktree', 'add', '-q', '-b', 'ticket', wt])
    await writeFile(join(dir, 'other.py'), 'teammate\n')
    await commit(dir, 'a teammate')
    await writeFile(join(wt, 'half.py'), 'a\nB\nc\nd\n')
    await commit(wt, 'ticket')
    await writeFile(join(wt, 'client/retry.py'), (await readFile(join(wt, 'client/retry.py'), 'utf8')).replace('# 11', '# eleven'))
    await rm(join(wt, 'gone.py'))
    await writeFile(join(wt, 'pic.bin'), Buffer.from([1, 0, 2, 10]))
    await writeFile(join(wt, 'a "new" one.py'), 'x\ny')
    await symlink('/etc/hosts', join(wt, 'link'))
    await writeFile(join(wt, 'staged.py'), 'x\n')
    await git(wt, ['add', 'staged.py'])
    await git(wt, ['rm', '-q', '--cached', 'kept.py'])
    return wt
  }

  it('has each file of the ticket: new, changed or gone, its lines, and whether it is committed; and writes no index', async () => {
    const wt = await ticket()
    const index = (await git(wt, ['rev-parse', '--path-format=absolute', '--git-path', 'index'])).trim()
    await utimes(join(wt, 'other.py'), new Date(2020, 0, 1), new Date(2020, 0, 1))
    const before = await readFile(index)
    const { files, ranges } = await describeChanges(wt, { hasGraph: false })
    expect(files).toEqual([
      { path: 'a "new" one.py', state: 'new', added: 2, removed: 0, uncommitted: true, untracked: true },
      { path: 'client/retry.py', state: 'changed', added: 1, removed: 1, uncommitted: true },
      { path: 'gone.py', state: 'deleted', added: 0, removed: 3, uncommitted: true },
      { path: 'half.py', state: 'changed', added: 2, removed: 1 },
      { path: 'kept.py', state: 'changed', uncommitted: true, untracked: true },
      { path: 'link', state: 'new', uncommitted: true, untracked: true },
      { path: 'pic.bin', state: 'new', uncommitted: true, untracked: true },
      { path: 'staged.py', state: 'new', added: 1, removed: 0, uncommitted: true }
    ])
    // Lines are only for a graph.
    expect(ranges).toEqual([])
    expect((await readFile(index)).equals(before)).toBe(true)
  })

  const serviceWith = (load: () => Promise<CodeGraph | null>): ReturnType<typeof createGraphService> => createGraphService({ provider: { load }, now: () => 0 })

  it('comes with who relies on it directly, and with the files a step further', async () => {
    const wt = await ticket()
    const graph = { ...(await loadFixture()), builtAtCommit: (await git(wt, ['rev-parse', 'main~1'])).trim() }
    const r = await serviceWith(async () => graph).change({ id: 't', worktree: wt, repo: dir })
    if (r.kind !== 'ok' || r.graph.kind !== 'ok') throw new Error('no graph')
    expect(r.repo).toBe(dir)
    expect(r.graph.impact.direct).toEqual([{ path: 'client/http.py', functions: [{ name: '.request()', line: 12 }], from: ['client/retry.py'] }])
    expect(r.graph.impact.unknown).toContain('half.py')
    expect(r.graph.impact.unknown).not.toContain('client/retry.py')
    expect(r.graph.impact.further.length).toBeGreaterThan(0)
  })

  it('has the files without a graph too, and when the graph cannot be read', async () => {
    const wt = await ticket()
    const none = await serviceWith(async () => null).change({ id: 't', worktree: wt, repo: dir })
    expect(none).toMatchObject({ kind: 'ok', graph: { kind: 'none' } })
    expect(none.kind === 'ok' && none.files.length).toBe(8)
    const broken = await serviceWith(async () => Promise.reject(new Error('graph.json is cut off'))).change({ id: 't', worktree: wt, repo: dir })
    expect(broken).toMatchObject({ kind: 'ok', graph: { kind: 'unreadable', message: 'graph.json is cut off' } })
    expect(broken.kind === 'ok' && broken.files.length).toBe(8)
  })

  it('names the default branch when nothing differs from it', async () => {
    await git(dir, ['init', '-q', '-b', 'main'])
    await writeFile(join(dir, 'a.py'), 'a\n')
    await git(dir, ['add', '.'])
    await commit(dir, 'start')
    expect(await serviceWith(async () => null).change({ id: 't', worktree: dir, repo: dir })).toEqual({ kind: 'ok', files: [], since: expect.stringMatching(/^[0-9a-f]{40}$/), sameAs: 'main', repo: dir, graph: { kind: 'none' } })
  })
})

describe('reading the change again', () => {
  const commit = (cwd: string, msg: string): Promise<string> => git(cwd, [...ID, 'commit', '-q', '-am', msg])
  const NAMES = Array.from({ length: 12 }, (_, i) => `src/f${i}.ts`)
  const text = (n: number, word = 'old'): string => Array.from({ length: 9 }, (_, i) => `const ${word}${n}_${i} = ${i}`).join('\n') + '\n'
  async function ticket(): Promise<string> {
    await git(dir, ['init', '-q', '-b', 'main'])
    await mkdir(join(dir, 'src'))
    for (const [i, name] of NAMES.entries()) await writeFile(join(dir, name), text(i))
    await git(dir, ['add', '.'])
    await commit(dir, 'start')
    const wt = join(dir, 'wt')
    await git(dir, ['worktree', 'add', '-q', '-b', 'ticket', wt])
    for (const [i, name] of NAMES.slice(0, 10).entries()) await writeFile(join(wt, name), text(i, 'new'))
    await commit(wt, 'ticket')
    return wt
  }
  /** What git was asked to compare line by line, by its names. */
  const asked = (from: number): string[] =>
    vi.mocked(git).mock.calls.slice(from).flatMap(([, args]) => (args.includes('--numstat') || args.includes('-U0') ? args.slice(args.lastIndexOf('--') + 1) : []))

  it('compares only the files that changed since', async () => {
    const wt = await ticket()
    const known: Known = new Map()
    const o = { hasGraph: true, builtAtCommit: (await git(wt, ['rev-parse', 'main'])).trim() }
    await describeChanges(wt, o, known)
    let from = vi.mocked(git).mock.calls.length
    const same = await describeChanges(wt, o, known)
    expect(asked(from)).toEqual([])
    await writeFile(join(wt, NAMES[3]!), text(3, 'newer') + 'more\n')
    from = vi.mocked(git).mock.calls.length
    const next = await describeChanges(wt, o, known)
    expect(new Set(asked(from))).toEqual(new Set([NAMES[3]]))
    expect(next.files.find((f) => f.path === NAMES[3])).toEqual({ path: NAMES[3], state: 'changed', added: 10, removed: 9, uncommitted: true })
    expect(next.files.filter((f) => f.path !== NAMES[3])).toEqual(same.files.filter((f) => f.path !== NAMES[3]))
  })

  it('says the same as reading it for the first time, whatever happened to the files between', async () => {
    const wt = await ticket()
    const known: Known = new Map()
    const o = { hasGraph: true, builtAtCommit: (await git(wt, ['rev-parse', 'main'])).trim() }
    const steps: Array<() => Promise<unknown>> = [
      async () => writeFile(join(wt, NAMES[0]!), text(0, 'abc')),
      // Of the same length, and put back to the time it had.
      async () => {
        await writeFile(join(wt, NAMES[0]!), [...text(0).split('\n').slice(0, 4), ...text(0, 'abc').split('\n').slice(4)].join('\n'))
        await utimes(join(wt, NAMES[0]!), new Date(2020, 0, 1), new Date(2020, 0, 1))
      },
      async () => writeFile(join(wt, NAMES[0]!), text(0)),
      async () => utimes(join(wt, NAMES[11]!), new Date(2020, 0, 1), new Date(2020, 0, 1)),
      async () => writeFile(join(wt, NAMES[11]!), text(11) + 'x\n'),
      async () => commit(wt, 'more'),
      async () => writeFile(join(wt, 'new.ts'), 'a\nb\n'),
      async () => writeFile(join(wt, 'new.ts'), 'a\nb\nc\n'),
      async () => git(wt, ['add', 'new.ts']),
      async () => rm(join(wt, NAMES[1]!)),
      async () => git(wt, ['checkout', '-q', '--', NAMES[1]!]),
      async () => git(wt, ['reset', '-q', '--soft', 'HEAD~1']),
      async () => chmod(join(wt, NAMES[10]!), 0o755),
      async () => {
        await writeFile(join(dir, NAMES[10]!), text(10, 'teammate'))
        await commit(dir, 'a teammate')
        await commit(wt, 'all')
        await git(wt, [...ID, 'merge', '-q', '-m', 'merge', 'main'])
      }
    ]
    await describeChanges(wt, o, known)
    for (const [i, step] of steps.entries()) {
      await step()
      expect(await describeChanges(wt, o, known), `after step ${i}`).toEqual(await describeChanges(wt, o, new Map()))
    }
  })

  it('reads one at a time for each ticket, and once more for all who asked meanwhile', async () => {
    const ends: Array<(e?: Error) => void> = []
    const describe = vi.fn(() => new Promise<DescribedChanges>((resolve, reject) => ends.push((e) => (e ? reject(e) : resolve({ files: [], since: 'HEAD', ranges: [], approximate: false })))))
    const service = createGraphService({ provider: { load: async () => null }, now: () => 0, describe })
    const settled = (): Promise<unknown> => new Promise((r) => setTimeout(r))
    const ask = (id: string): Promise<unknown> => service.change({ id, worktree: `/r/${id}`, repo: '/r' })
    const first = ask('a')
    const later = [ask('a'), ask('a'), ask('a')]
    void ask('b')
    await settled()
    expect(describe.mock.calls.map((c) => c[0 as never])).toEqual(['/r/a', '/r/b'])
    ends[0]!(new Error('git is busy'))
    await expect(first).rejects.toThrow('git is busy')
    await settled()
    expect(describe).toHaveBeenCalledTimes(3)
    // Asked while the second one runs: that is news again.
    const last = ask('a')
    ends[2]!()
    expect(await Promise.all(later)).toHaveLength(3)
    await settled()
    expect(describe).toHaveBeenCalledTimes(4)
    ends[3]!()
    await last
    void ask('a')
    await settled()
    expect(describe).toHaveBeenCalledTimes(5)
  })
})

describe('seeding edge cases', () => {
  const src = { dir: '', path: '', stamp: '' }
  const labelsChanged = (g: DiagramGraph): string[] => items(g).filter((n) => n.tone === 'changed').map((n) => n.label).sort()

  it('seeds the outer function too when an edit is in its tail after a nested function', () => {
    const g: CodeGraph = {
      nodes: [
        { id: 'outer', label: 'outer', file: 'm.py', line: 10 },
        { id: 'inner', label: 'inner', file: 'm.py', line: 12 },
        { id: 'next', label: 'next', file: 'm.py', line: 30 },
        { id: 'caller', label: 'caller', file: 'c.py', line: 1 }
      ],
      edges: [
        { source: 'outer', target: 'inner', relation: 'contains' },
        { source: 'caller', target: 'outer', relation: 'calls' }
      ],
      source: src
    }
    const out = run(g, [{ file: 'm.py', start: 20, end: 20 }], { depth: 1, cap: 60 })
    expect(labelsChanged(out)).toEqual(['inner', 'outer'])
    expect(byLabel(out, 'caller')?.tone).toBe('impacted')
  })

  it('does not seed a file-level container', () => {
    const g: CodeGraph = {
      nodes: [
        { id: 'file', label: 'm.py', file: 'm.py', line: 1 },
        { id: 'f', label: 'f()', file: 'm.py', line: 5 }
      ],
      edges: [{ source: 'file', target: 'f', relation: 'contains' }],
      source: src
    }
    expect(labelsChanged(run(g, [{ file: 'm.py', start: 6, end: 6 }], { depth: 1, cap: 60 }))).toEqual(['f()'])
  })

  it('seeds the last node of a file for an edit after it, and nothing for an edit above the only node', () => {
    const many: CodeGraph = {
      nodes: [
        { id: 'a', label: 'a', file: 'm.py', line: 1 },
        { id: 'z', label: 'z', file: 'm.py', line: 50 }
      ],
      edges: [],
      source: src
    }
    expect(labelsChanged(run(many, [{ file: 'm.py', start: 400, end: 400 }], { depth: 1, cap: 60 }))).toEqual(['z'])
    const one: CodeGraph = { nodes: [{ id: 'only', label: 'only', file: 'm.py', line: 20 }], edges: [], source: src }
    expect(items(run(one, [{ file: 'm.py', start: 3, end: 3 }], { depth: 1, cap: 60 }))).toHaveLength(0)
  })

  it('seeds an unlined node of a mixed file only when no lined node of that file was seeded', () => {
    const g: CodeGraph = {
      nodes: [
        { id: 'a', label: 'a', file: 'm.py', line: 10 },
        { id: 'b', label: 'b', file: 'm.py', line: 40 },
        { id: 'u', label: 'u', file: 'm.py' }
      ],
      edges: [],
      source: src
    }
    expect(labelsChanged(run(g, [{ file: 'm.py', start: 1, end: 5 }], { depth: 1, cap: 60 }))).toEqual(['u'])
    expect(labelsChanged(run(g, [{ file: 'm.py', start: 12, end: 12 }], { depth: 1, cap: 60 }))).toEqual(['a'])
  })
})

describe('changes against the graph commit (R14)', () => {
  const commit = (cwd: string, msg: string): Promise<string> => git(cwd, [...ID, 'commit', '-q', '-am', msg])
  const lines = (n: number, from = 1): string[] => Array.from({ length: n }, (_, i) => `l${from + i}`)

  // Functions at old lines: alpha 1, beta 11, gamma 21 (10 lines each).
  const graph: CodeGraph = {
    nodes: [
      { id: 'alpha', label: 'alpha', file: 'm.py', line: 1 },
      { id: 'beta', label: 'beta', file: 'm.py', line: 11 },
      { id: 'gamma', label: 'gamma', file: 'm.py', line: 21 }
    ],
    edges: [],
    source: { dir: '', path: '', stamp: '' }
  }
  const seeded = (ranges: Array<{ file: string; start: number; end: number }>): string[] =>
    items(run(graph, ranges, { depth: 1, cap: 60 })).filter((n) => n.tone === 'changed').map((n) => n.label)

  async function built(): Promise<string> {
    await git(dir, ['init', '-q', '-b', 'main'])
    await writeFile(join(dir, 'm.py'), lines(30).join('\n') + '\n')
    await git(dir, ['add', '.'])
    await commit(dir, 'graph built here')
    return (await git(dir, ['rev-parse', 'HEAD'])).trim()
  }

  it('lines inserted above a function, then an edit inside it, seed that function and not its neighbour', async () => {
    const sha = await built()
    const body = lines(30)
    body.splice(0, 0, 'new1', 'new2', 'new3', 'new4', 'new5') // shifts everything by 5
    body[11 + 5 + 2] = 'EDITED' // inside beta (old line 14)
    await writeFile(join(dir, 'm.py'), body.join('\n') + '\n')
    const { ranges, approximate } = await resolveChanges(dir, sha)
    expect(approximate).toBe(false)
    // The insertion at the top anchors to old line 1 (alpha); the edit lands in beta, not in gamma where the shifted lines point.
    expect(seeded(ranges)).toContain('beta')
    expect(seeded(ranges)).not.toContain('gamma')
  })

  it('a pure insertion inside a function body seeds the enclosing function', async () => {
    const sha = await built()
    const body = lines(30)
    body.splice(15, 0, 'inserted') // after old line 15, inside beta
    await writeFile(join(dir, 'm.py'), body.join('\n') + '\n')
    const { ranges } = await resolveChanges(dir, sha)
    expect(ranges).toEqual([{ file: 'm.py', start: 15, end: 15 }])
    expect(seeded(ranges)).toEqual(['beta'])
  })

  it('counts commits made after the graph was built', async () => {
    const sha = await built()
    await git(dir, ['checkout', '-q', '-b', 'ticket'])
    const body = lines(30)
    body[22] = 'EDIT' // gamma, committed
    await writeFile(join(dir, 'm.py'), body.join('\n') + '\n')
    await commit(dir, 'later')
    const { ranges } = await resolveChanges(dir, sha)
    expect(seeded(ranges)).toEqual(['gamma'])
  })

  it("main's newer commits are not the ticket's changes: a graph built ahead of the worktree diffs from the merge-base, approximate (I10)", async () => {
    // The worktree branches off before the graph's commit; main then moves on and "Refresh graph" rebuilds on main.
    await git(dir, ['init', '-q', '-b', 'main'])
    await writeFile(join(dir, 'm.py'), lines(30).join('\n') + '\n')
    await writeFile(join(dir, 'other.py'), 'a\nb\nc\n')
    await git(dir, ['add', '.'])
    await commit(dir, 'branch point')
    const wt = join(dir, 'wt')
    await git(dir, ['worktree', 'add', '-q', '-b', 'ticket', wt])
    await writeFile(join(dir, 'other.py'), 'a\nB-on-main\nc\n')
    await commit(dir, 'main moves on')
    const graphCommit = (await git(dir, ['rev-parse', 'HEAD'])).trim()
    // The ticket edits m.py only.
    await writeFile(join(wt, 'm.py'), lines(30).map((l) => (l === 'l14' ? 'EDITED' : l)).join('\n') + '\n')
    await commit(wt, 'ticket work')
    const { ranges, approximate } = await resolveChanges(wt, graphCommit)
    expect(ranges).toEqual([{ file: 'm.py', start: 14, end: 14 }])
    expect(approximate).toBe(true)
  })

  it('a graph commit the worktree contains stays exact (I10)', async () => {
    const sha = await built()
    await git(dir, ['checkout', '-q', '-b', 'ticket'])
    await writeFile(join(dir, 'm.py'), lines(30).map((l) => (l === 'l14' ? 'EDITED' : l)).join('\n') + '\n')
    await commit(dir, 'ticket work')
    expect(await resolveChanges(dir, sha)).toEqual({ ranges: [{ file: 'm.py', start: 14, end: 14 }], approximate: false })
  })

  it('falls back to the merge-base and says it is approximate when the graph commit is missing or unknown', async () => {
    await built()
    await writeFile(join(dir, 'm.py'), lines(30).map((l) => (l === 'l14' ? 'EDITED' : l)).join('\n') + '\n')
    for (const unknown of [undefined, 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef']) {
      const { ranges, approximate } = await resolveChanges(dir, unknown)
      expect(approximate).toBe(true)
      expect(ranges).toEqual([{ file: 'm.py', start: 14, end: 14 }])
    }
  })
})

describe("what the ticket changed, and not its teammates", () => {
  const commit = (cwd: string, msg: string): Promise<string> => git(cwd, [...ID, 'commit', '-q', '-am', msg])
  const lines = (edits: Record<number, string> = {}): string => Array.from({ length: 30 }, (_, i) => edits[i + 1] ?? `l${i + 1}`).join('\n') + '\n'
  const headOf = async (cwd: string): Promise<string> => (await git(cwd, ['rev-parse', 'HEAD'])).trim()
  let graphCommit: string

  beforeEach(async () => {
    await git(dir, ['init', '-q', '-b', 'main'])
    await writeFile(join(dir, 'm.py'), lines())
    await writeFile(join(dir, 'other.py'), 'a\nb\nc\n')
    await git(dir, ['add', '.'])
    await commit(dir, 'graph built here')
    graphCommit = await headOf(dir)
  })

  /** A teammate's commit on main, after the graph was built; then the ticket's worktree branches off. */
  async function ticketAfterTeammate(files: Record<string, string> = { 'other.py': 'a\nB-by-a-teammate\nc\n' }): Promise<string> {
    for (const [file, text] of Object.entries(files)) await writeFile(join(dir, file), text)
    await commit(dir, 'a teammate merges')
    const wt = join(dir, 'wt')
    await git(dir, ['worktree', 'add', '-q', '-b', 'ticket', wt])
    return wt
  }

  it("commits merged to main before the ticket branched are not the ticket's changes", async () => {
    const wt = await ticketAfterTeammate()
    expect((await resolveChanges(wt, graphCommit)).ranges).toEqual([])
  })

  it("commits of main merged into the ticket's branch are not the ticket's changes", async () => {
    const wt = join(dir, 'wt')
    await git(dir, ['worktree', 'add', '-q', '-b', 'ticket', wt])
    await writeFile(join(wt, 'm.py'), lines({ 14: 'EDITED' }))
    await commit(wt, 'ticket work')
    await writeFile(join(dir, 'other.py'), 'a\nB-by-a-teammate\nc\n')
    await commit(dir, 'a teammate merges')
    await git(wt, [...ID, 'merge', '-q', '--no-edit', 'main'])
    expect(await resolveChanges(wt, graphCommit)).toEqual({ ranges: [{ file: 'm.py', start: 14, end: 14 }], approximate: false })
  })

  it("keeps the ticket's committed, uncommitted and untracked files, exact while teammates changed only other files", async () => {
    await writeFile(join(dir, 'n.py'), 'x\ny\n')
    await git(dir, ['add', '.'])
    const wt = await ticketAfterTeammate()
    await writeFile(join(wt, 'm.py'), lines({ 14: 'EDITED' }))
    await commit(wt, 'ticket work')
    await writeFile(join(wt, 'm.py'), lines({ 14: 'EDITED', 20: 'UNCOMMITTED' }))
    await writeFile(join(wt, 'new.py'), 'def f():\n  pass\n')
    const { ranges, approximate } = await resolveChanges(wt, graphCommit)
    expect(ranges).toEqual([
      { file: 'm.py', start: 14, end: 14 },
      { file: 'm.py', start: 20, end: 20 },
      expect.objectContaining({ file: 'new.py', start: 1 })
    ])
    expect(approximate).toBe(false)
  })

  it("reads the ticket's own files alone, however much teammates have changed since the graph", async () => {
    // More than git() takes from one command, as after 300 commits of a large repo.
    const wt = await ticketAfterTeammate({ 'other.py': `${'by a teammate, '.repeat(6)}\n`.repeat(130_000) })
    await writeFile(join(wt, 'm.py'), lines({ 5: 'BY-THE-TICKET' }))
    await writeFile(join(wt, 'a [x] *.py'), 'new\n')
    await git(wt, ['add', '.'])
    await commit(wt, 'the ticket')
    expect(await resolveChanges(wt, graphCommit)).toEqual({
      ranges: [
        { file: 'a [x] *.py', start: 1, end: 1 },
        { file: 'm.py', start: 5, end: 5 }
      ],
      approximate: false
    })
  })

  it("shows a ticket's own change that is larger than any other output of git", async () => {
    const wt = await ticketAfterTeammate()
    await writeFile(join(wt, 'made.lock'), `${'a long line of a lock file, '.repeat(4)}\n`.repeat(110_000))
    await writeFile(join(wt, 'm.py'), lines({ 5: 'BY-THE-TICKET' }))
    await git(wt, ['add', '.'])
    await commit(wt, 'the ticket')
    expect((await resolveChanges(wt, graphCommit)).ranges).toEqual([
      { file: 'm.py', start: 5, end: 5 },
      { file: 'made.lock', start: 1, end: Number.MAX_SAFE_INTEGER }
    ])
  })

  it('a file that both a teammate and the ticket changed stays, and the line matching is approximate', async () => {
    const wt = await ticketAfterTeammate({ 'm.py': lines({ 3: 'BY-A-TEAMMATE' }), 'other.py': 'a\nB-by-a-teammate\nc\n' })
    await writeFile(join(wt, 'm.py'), lines({ 3: 'BY-A-TEAMMATE', 14: 'EDITED' }))
    const { ranges, approximate } = await resolveChanges(wt, graphCommit)
    expect(ranges.map((r) => r.file)).toEqual(['m.py', 'm.py'])
    expect(ranges).toContainEqual({ file: 'm.py', start: 14, end: 14 })
    expect(approximate).toBe(true)
  })

  it("a graph built on the ticket's own branch stays exact", async () => {
    const wt = await ticketAfterTeammate()
    await writeFile(join(wt, 'm.py'), lines({ 14: 'EDITED' }))
    await commit(wt, 'ticket work')
    const own = await headOf(wt)
    await writeFile(join(wt, 'm.py'), lines({ 14: 'EDITED', 20: 'LATER' }))
    expect(await resolveChanges(wt, own)).toEqual({ ranges: [{ file: 'm.py', start: 20, end: 20 }], approximate: false })
  })

  it('without a default branch, nothing is dropped', async () => {
    await git(dir, ['branch', '-q', '-m', 'main', 'trunk'])
    const wt = await ticketAfterTeammate()
    expect(await resolveChanges(wt, graphCommit)).toEqual({ ranges: [{ file: 'other.py', start: 2, end: 2 }], approximate: false })
  })

  it("a teammate's file that was only touched stays out, and the index is not written", async () => {
    const wt = await ticketAfterTeammate()
    await utimes(join(wt, 'other.py'), new Date(2020, 0, 1), new Date(2020, 0, 1))
    const index = (await git(wt, ['rev-parse', '--path-format=absolute', '--git-path', 'index'])).trim()
    const before = await readFile(index)
    expect(await resolveChanges(wt, graphCommit)).toEqual({ ranges: [], approximate: false, sameAs: 'main' })
    expect((await readFile(index)).equals(before)).toBe(true)
  })

  it("a ticket that undoes a teammate's change has nothing to draw on this graph, and says it is approximate", async () => {
    const wt = await ticketAfterTeammate()
    await writeFile(join(wt, 'other.py'), 'a\nb\nc\n')
    expect(await resolveChanges(wt, graphCommit)).toEqual({ ranges: [], approximate: true })
  })

  it('a graph that shares no history with the default branch is approximate', async () => {
    const wt = join(dir, 'wt')
    await git(dir, ['worktree', 'add', '-q', '--detach', wt])
    await git(wt, ['checkout', '-q', '--orphan', 'ticket'])
    await git(wt, ['rm', '-rqf', '.'])
    await writeFile(join(wt, 'alone.py'), 'a\nb\nc\n')
    await git(wt, ['add', '.'])
    await commit(wt, 'a history of its own')
    const own = await headOf(wt)
    await git(wt, [...ID, 'merge', '-q', '--no-edit', '--allow-unrelated-histories', 'main'])
    await writeFile(join(wt, 'alone.py'), 'a\nB\nc\n')
    expect(await resolveChanges(wt, own)).toEqual({ ranges: [{ file: 'alone.py', start: 2, end: 2 }], approximate: true })
  })

  it('edits near each other stay apart, whatever diff.interHunkContext says', async () => {
    await git(dir, ['config', 'diff.interHunkContext', '20'])
    await writeFile(join(dir, 'm.py'), lines({ 5: 'EDITED', 14: 'EDITED' }))
    expect((await resolveChanges(dir, graphCommit)).ranges).toEqual([
      { file: 'm.py', start: 5, end: 5 },
      { file: 'm.py', start: 14, end: 14 }
    ])
  })

  it.each(['diff.mnemonicPrefix', 'diff.noprefix'])("the user's %s setting does not hide the changes", async (setting) => {
    await mkdir(join(dir, 'b'))
    await writeFile(join(dir, 'b/m.py'), lines())
    await git(dir, ['add', '.'])
    await commit(dir, 'a file under b/')
    await git(dir, ['config', setting, 'true'])
    await writeFile(join(dir, 'm.py'), lines({ 14: 'EDITED' }))
    await writeFile(join(dir, 'b/m.py'), lines({ 14: 'EDITED' }))
    expect((await resolveChanges(dir, await headOf(dir))).ranges).toEqual([
      { file: 'b/m.py', start: 14, end: 14 },
      { file: 'm.py', start: 14, end: 14 }
    ])
  })

  describe('with a default branch here and on origin', () => {
    /** A teammate's commit on origin/main, on top of the graph's commit; main here stays behind. */
    async function pushedByTeammate(): Promise<string> {
      const up = join(dir, 'up')
      await git(dir, ['worktree', 'add', '-q', '--detach', up, graphCommit])
      await writeFile(join(up, 'other.py'), 'a\nB-by-a-teammate\nc\n')
      await commit(up, 'a teammate pushes')
      const pushed = await headOf(up)
      await git(dir, ['update-ref', 'refs/remotes/origin/main', pushed])
      await git(dir, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main'])
      return pushed
    }
    /** A commit on main here that is not on origin. */
    async function committedHere(): Promise<void> {
      await writeFile(join(dir, 'local.py'), 'x\n')
      await git(dir, ['add', 'local.py'])
      await commit(dir, 'only here')
    }
    /** The ticket's worktree, cut from `from`. */
    async function ticketFrom(from: string): Promise<string> {
      const wt = join(dir, 'wt')
      await git(dir, ['worktree', 'add', '-q', '--no-track', '-b', 'ticket', wt, from])
      return wt
    }
    async function editAndMerge(wt: string, ...refs: string[]): Promise<void> {
      await writeFile(join(wt, 'm.py'), lines({ 14: 'EDITED' }))
      await commit(wt, 'ticket work')
      for (const ref of refs) await git(wt, [...ID, 'merge', '-q', '--no-edit', ref])
    }
    const edit = { file: 'm.py', start: 14, end: 14 }

    it('main is behind here and origin/main was merged', async () => {
      await pushedByTeammate()
      const wt = await ticketFrom('main')
      await editAndMerge(wt, 'origin/main')
      expect(await resolveChanges(wt, graphCommit)).toEqual({ ranges: [edit], approximate: false })
    })

    it('main is behind here and the branch was cut from origin/main', async () => {
      await pushedByTeammate()
      const wt = await ticketFrom('origin/main')
      expect(await resolveChanges(wt, graphCommit)).toEqual({ ranges: [], approximate: false, sameAs: 'main' })
      await writeFile(join(wt, 'new.py'), 'x\n')
      expect((await resolveChanges(wt, graphCommit)).sameAs).toBeUndefined()
    })

    it("the ticket's undo of a teammate's merged change is its own, also when main is behind here", async () => {
      const pushed = await pushedByTeammate()
      const wt = await ticketFrom('main')
      await editAndMerge(wt, 'origin/main')
      await writeFile(join(wt, 'other.py'), 'a\nb\nc\n')
      expect(await resolveChanges(wt, pushed)).toEqual({ ranges: [edit, { file: 'other.py', start: 2, end: 2 }], approximate: false })
    })

    it('both have commits of their own and both were merged: approximate', async () => {
      await pushedByTeammate()
      const wt = await ticketFrom('main')
      await committedHere()
      await editAndMerge(wt, 'main', 'origin/main')
      expect(await resolveChanges(wt, graphCommit)).toEqual({ ranges: [edit], approximate: true })
      // Without the graph's commit, the diff starts at one of the two; the other's files still stay out.
      expect(await resolveChanges(wt)).toEqual({ ranges: [edit], approximate: true })
    })

    it('both have commits of their own and only one was merged', async () => {
      await pushedByTeammate()
      const wt = await ticketFrom('main')
      await committedHere()
      await editAndMerge(wt, 'origin/main')
      expect(await resolveChanges(wt, graphCommit)).toEqual({ ranges: [edit], approximate: false })
    })

    it('there is no main here, only origin/main', async () => {
      await pushedByTeammate()
      const wt = await ticketFrom('origin/main')
      await git(dir, ['checkout', '-q', '--detach'])
      await git(dir, ['branch', '-q', '-D', 'main'])
      await editAndMerge(wt)
      expect(await resolveChanges(wt, graphCommit)).toEqual({ ranges: [edit], approximate: false })
    })
  })
})
