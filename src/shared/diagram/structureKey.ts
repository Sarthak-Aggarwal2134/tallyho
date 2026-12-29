import type { DiagramGraph } from './types'

/** cyrb53: a fast, well-mixed 53-bit string hash (public domain). No Node crypto, so it runs anywhere. */
function cyrb53(text: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

/**
 * Changes exactly when a new layout is needed: node ids, parents and kinds (kind sets the size),
 * edge endpoints, and their order (the layout follows model order). Labels, tones, sublabels, meta,
 * counts and relations are ignored, so status and text updates re-render in place.
 * Layouts that place nodes by rank (Left to right, Rings) pass `ranks`, so a node changing rank lays out again.
 * Built from JSON, so ids containing separators cannot collide.
 */
export function structureKey(g: DiagramGraph, ranks?: ReadonlyMap<string, number>): string {
  const canonical = JSON.stringify([
    g.nodes.map((n) => [n.id, n.parentId ?? null, n.kind, ...(ranks ? [ranks.get(n.id) ?? null] : [])]),
    g.edges.map((e) => [e.source, e.target])
  ])
  return `${g.nodes.length}.${g.edges.length}.${cyrb53(canonical)}`
}
