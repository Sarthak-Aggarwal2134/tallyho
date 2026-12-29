// An invented graph of a small service in Python (tests/fixtures/graph/small-graph.json), as the plain data that the Graph tab works on.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CodeGraph } from '@shared/codeGraph'

interface Written {
  nodes: Array<{ id: string; label: string; file_type: string; source_file: string; source_location: string }>
  links: Array<{ source: string; target: string; relation: string }>
  built_at_commit: string
}

export async function smallGraph(): Promise<CodeGraph> {
  const written = JSON.parse(await readFile(join(import.meta.dirname, '../fixtures/graph/small-graph.json'), 'utf8')) as Written
  const nodes = written.nodes.filter((n) => n.file_type === 'code').map(({ id, label, source_file: file, source_location: at }) => ({ id, label, file, line: Number(at.slice(1)) }))
  const ids = new Set(nodes.map((n) => n.id))
  return { nodes, edges: written.links.filter((l) => ids.has(l.source) && ids.has(l.target)), builtAtCommit: written.built_at_commit, source: { dir: '', path: '', stamp: 'small' } }
}
