import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CodeGraph } from '@shared/codeGraph'
import type { ChangeResult } from '@shared/ipc'
import { answer } from '../../../src/main/codeIndex/answers'
import type { IndexClient } from '../../../src/main/codeIndex/client'
import { graphOf } from '../../../src/main/codeIndex/graph'
import { Indexer } from '../../../src/main/codeIndex/indexer'
import { createIndexProvider } from '../../../src/main/codeIndex/provider'
import { createGraphService } from '../../../src/main/graph/service'
import { git } from '../../../src/main/git/git'
import { indexOf, theReader } from './world'

const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com']
let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-graph-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

/** Without a thread of its own. */
async function client(): Promise<IndexClient> {
  const indexer = new Indexer(await theReader())
  return { ask: (question, ask) => answer(indexer, question, ask), close: async () => undefined }
}
const put = async (home: string, path: string, text: string): Promise<void> => {
  await mkdir(dirname(join(home, path)), { recursive: true })
  await writeFile(join(home, path), text)
}
const commit = async (home: string): Promise<string> => {
  await git(home, ['add', '-A'])
  await git(home, [...ID, 'commit', '-q', '-m', 'x'])
  return (await git(home, ['rev-parse', 'HEAD'])).trim()
}

describe('the graph of the index', () => {
  it('has the functions and calls of the small graph of the other tests, written out as files', async () => {
    const raw = JSON.parse(await readFile(join(import.meta.dirname, '../../fixtures/graph/small-graph.json'), 'utf8')) as {
      nodes: Array<{ id: string; label: string; file_type: string; source_file: string; source_location: string }>
      links: Array<{ source: string; target: string; relation: string }>
    }
    const code = new Map(raw.nodes.filter((n) => n.file_type === 'code').map((n) => [n.id, { ...n, line: Number(n.source_location.slice(1)), name: n.label.replace(/^\.|\(\)$/g, '') }]))
    const isMethod = (label: string): boolean => label.startsWith('.')
    const files = new Map<string, string[]>()
    const linesOf = (file: string): string[] => files.get(file) ?? files.set(file, []).get(file)!
    const imports = new Map<string, Set<string>>()
    for (const { source, target, relation } of raw.links) {
      const [from, to] = [code.get(source), code.get(target)]
      if (!from || !to || relation === 'contains' || from.source_file === to.source_file) continue
      const names = imports.get(from.source_file) ?? imports.set(from.source_file, new Set()).get(from.source_file)!
      names.add(`from ${to.source_file.replace('.py', '').replaceAll('/', '.')} import ${isMethod(to.label) ? 'Http' : to.name}`)
    }
    for (const n of code.values()) {
      if (n.label === n.source_file.split('/').pop()) continue
      const lines = linesOf(n.source_file)
      const uses = raw.links.filter((l) => l.source === n.id && code.has(l.target) && l.relation !== 'contains').map((l) => ({ ...code.get(l.target)!, relation: l.relation }))
      const inside = uses.map((u) => (u.relation !== 'calls' ? u.name : isMethod(u.label) ? `Http().${u.name}()` : `${u.name}()`))
      if (!n.label.endsWith(')')) lines[n.line - 1] = `${n.name} = 3`
      else if (isMethod(n.label)) {
        lines[2] = 'class Http:'
        lines[n.line - 1] = `    def ${n.name}(self): ${inside.join('; ') || 'pass'}`
      } else lines[n.line - 1] = `def ${n.name}(): ${inside.join('; ') || 'pass'}`
    }
    for (const [file, names] of imports) linesOf(file)[0] = [...names].join('; ')
    const graph = graphOf(await indexOf(Object.fromEntries([...files].map(([file, lines]) => [file, Array.from(lines, (l) => l ?? '').join('\n')]))), { dir })

    const place = (n: { label: string; file: string; line?: number | undefined }): string => `${n.file}:${n.line} ${n.label}`
    const theirs = [...code.values()].filter((n) => n.label.endsWith(')') || n.label === 'RETRY_MAX').map((n) => place({ ...n, file: n.source_file }))
    // Beside these it has the class that the methods need, and each file.
    expect(graph.nodes.map(place)).toEqual(expect.arrayContaining(theirs))
    const nodes = new Map(graph.nodes.map((n) => [n.id, n]))
    const calls = graph.edges.filter((e) => e.relation === 'calls' && nodes.get(e.target)!.label !== 'Http').map((e) => `${place(nodes.get(e.source)!)} > ${place(nodes.get(e.target)!)}`)
    const wanted = raw.links.filter((l) => l.relation === 'calls').map((l) => [code.get(l.source)!, code.get(l.target)!] as const).map(([a, b]) => `${place({ ...a, file: a.source_file })} > ${place({ ...b, file: b.source_file })}`)
    expect(calls.sort()).toEqual([...new Set(wanted)].sort())
    expect(graph.edges.filter((e) => e.relation === 'uses').map((e) => [nodes.get(e.source)!.label, nodes.get(e.target)!.label])).toEqual([
      ['backoff()', 'RETRY_MAX'],
      ['load_config()', 'RETRY_MAX']
    ])
  })

  it('has only what is sure, a method of its class, a function in a function, and names two files alike by their folders', async () => {
    const graph = graphOf(
      await indexOf({
        'a/index.ts': 'export class A { url = 1; send() { const inner = () => this.url; inner() } }\n',
        'b/index.ts': "import { A } from '../a'\nexport function run(x: any, a: A) { x.send(); a.send(); list.map(run) }\nexport * from '../a'\n"
      }),
      { dir }
    )
    expect(graph.nodes.map((n) => n.label)).toEqual(['a/index.ts', 'b/index.ts', 'A', '.send()', 'inner()', 'run()'])
    const label = new Map(graph.nodes.map((n) => [n.id, n.label]))
    expect(graph.edges.map((e) => `${label.get(e.source)} ${e.relation} ${label.get(e.target)}`)).toEqual([
      'a/index.ts contains A', 'A method .send()', '.send() contains inner()', 'b/index.ts contains run()',
      '.send() calls inner()', 'b/index.ts imports A', 'run() references A', 'run() calls .send()', 'b/index.ts imports_from a/index.ts'
    ])
  })
})

describe('the Graph tab with the graph of the index', () => {
  const LIB = 'export function one() {\n  return 1\n}\n\nexport function two() {\n  return 2\n}\n'
  let wt: string
  const change = async (): Promise<Extract<ChangeResult, { kind: 'ok' }>> => {
    const service = createGraphService({ provider: createIndexProvider(await client()), now: () => 0 })
    const result = await service.change({ id: 't', worktree: wt, repo: dir })
    if (result.kind !== 'ok') throw new Error('no change')
    return result
  }
  const relies = (r: Extract<ChangeResult, { kind: 'ok' }>): Record<string, string[]> => {
    if (r.graph.kind !== 'ok') throw new Error(JSON.stringify(r.graph))
    const { direct, partly, among, unsure, unknown } = r.graph.impact
    const names = (list: typeof direct): string[] => list.map((d) => `${d.path} ${d.functions.map((f) => f.name).join(' ')}`.trim())
    return { direct: names(direct), partly: names(partly), among: names(among), unsure, unknown }
  }
  beforeEach(async () => {
    await git(dir, ['init', '-q', '-b', 'main'])
    await put(dir, 'lib.ts', LIB)
    await put(dir, 'use1.ts', "import { one } from './lib'\nexport const a = () => one()\n")
    await put(dir, 'use2.ts', "import { two } from './lib'\nexport const b = () => two()\n")
    await put(dir, 'other.ts', 'export const c = () => 1\n')
    await commit(dir)
    wt = `${dir}-wt`
    await git(dir, ['worktree', 'add', '-q', '-b', 'ticket', wt])
  })
  afterEach(async () => {
    await rm(wt, { recursive: true, force: true, maxRetries: 5 })
  })

  it('lines above a function, committed, and then an edit inside of the one below it: the right one is found, and nothing is approximate', async () => {
    await put(wt, 'lib.ts', `// one\n// two\n// three\n// four\n${LIB}`)
    await commit(wt)
    await put(wt, 'lib.ts', `// one\n// two\n// three\n// four\n${LIB.replace('return 2', 'return 3')}`)
    const r = await change()
    expect(relies(r)).toMatchObject({ direct: ['use2.ts b()'], unknown: [] })
    expect(r.graph.kind === 'ok' && r.graph.approximate).toBeUndefined()
  })

  it('commits of others on main since, merged or not, change nothing of it', async () => {
    await put(dir, 'lib.ts', `// from others\n${LIB}`)
    await put(dir, 'use3.ts', "import { two } from './lib'\nexport const late = () => two()\n")
    await commit(dir)
    await put(wt, 'use1.ts', "import { one } from './lib'\nexport const a = () => one() + 1\n")
    expect(relies(await change())).toMatchObject({ direct: [], among: [] })
    await commit(wt)
    await git(wt, [...ID, 'merge', '-q', '--no-edit', 'main'])
    await put(wt, 'lib.ts', `// from others\n${LIB.replace('return 2', 'return 3')}`)
    expect(relies(await change())).toMatchObject({ direct: ['use2.ts b()', 'use3.ts late()'] })
  })

  it('what a changed file uses since is in it, also from a new function', async () => {
    await put(wt, 'lib.ts', LIB.replace('return 2', 'return 3'))
    await put(wt, 'other.ts', "import { two } from './lib'\nexport const c = () => two()\nexport const fresh = () => two()\n")
    expect(relies(await change())).toMatchObject({ direct: ['use2.ts b()'], among: ['other.ts c()'] })
  })

  it('a function that is gone is certain for those who still call it', async () => {
    await put(wt, 'lib.ts', LIB.slice(0, LIB.indexOf('export function two')))
    expect(relies(await change())).toMatchObject({ direct: ['use2.ts b()'] })
  })

  it('draws every function too, and a folder without a commit is as it is now', async () => {
    await put(wt, 'lib.ts', LIB.replace('return 1', 'return 5'))
    const provider = createIndexProvider(await client())
    const drawn = await createGraphService({ provider, now: () => 0 }).impact({ id: 't', worktree: wt, repo: dir }, { depth: 2, cap: 60 })
    expect(drawn.kind === 'ok' && drawn.graph.nodes.filter((n) => n.kind === 'item').map((n) => `${n.label} ${n.tone}`)).toEqual(expect.arrayContaining(['one() changed', 'a() impacted']))
    const fresh = `${dir}-new`
    await mkdir(fresh)
    try {
      await git(fresh, ['init', '-q'])
      expect(await provider.load(fresh)).toBeNull()
      await put(fresh, 'x.py', 'def x(): pass\n')
      const graph = (await provider.load(fresh)) as CodeGraph
      expect([graph.nodes.map((n) => n.label), graph.builtAtCommit]).toEqual([['x.py', 'x()'], undefined])
    } finally {
      await rm(fresh, { recursive: true, force: true, maxRetries: 5 })
    }
  })

  it('of a file that it has no rules for it knows nothing, and a folder with only such files has no graph', async () => {
    await put(wt, 'Lib.kt', 'fun one() = 1\n')
    const r = await change()
    expect(relies(r)).toMatchObject({ direct: [], unknown: ['Lib.kt'] })
    const prose = `${dir}-prose`
    try {
      await put(prose, 'README.md', '# Words\n')
      await put(prose, 'package.json', '{}\n')
      await put(prose, 'Main.swift', 'func one() {}\n')
      expect(await createIndexProvider(await client()).load(prose)).toBeNull()
    } finally {
      await rm(prose, { recursive: true, force: true, maxRetries: 5 })
    }
  })

  it('writes nothing into the worktree', async () => {
    await put(wt, 'lib.ts', LIB.replace('return 1', 'return 5'))
    await change()
    expect(await git(wt, ['status', '--porcelain', '--ignored'])).toBe(' M lib.ts\n')
  })
})
