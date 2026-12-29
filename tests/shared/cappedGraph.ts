import type { CodeGraph } from '@shared/codeGraph'

/**
 * The review's capped graph (Task 13, I1): s() (a/s.py) is changed and uses u() (b/u.py); 70 callers (c/d.py) call
 * both. At the default cap of 60 the cap keeps s() and 59 callers, so u() becomes a "+1" in b/ and the other 11
 * callers a "+11" in c/. `order` puts the callers' edges or s() → u() first, as a graph might have them.
 */
export function cappedUsesGraph(order: 'callers-first' | 'change-first'): CodeGraph {
  const nodes: CodeGraph['nodes'] = [
    { id: 's', label: 's()', file: 'a/s.py', line: 1 },
    { id: 'u', label: 'u()', file: 'b/u.py', line: 1 }
  ]
  const callers: CodeGraph['edges'] = []
  for (let i = 0; i < 70; i++) {
    nodes.push({ id: `d${i}`, label: `d${i}()`, file: 'c/d.py', line: i + 1 })
    callers.push({ source: `d${i}`, target: 's', relation: 'calls' }, { source: `d${i}`, target: 'u', relation: 'calls' })
  }
  const uses = { source: 's', target: 'u', relation: 'uses' }
  return { nodes, edges: order === 'callers-first' ? [...callers, uses] : [uses, ...callers], source: { dir: '', path: '', stamp: '' } }
}
