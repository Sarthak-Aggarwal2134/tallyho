// Tickets of the demo that change one file: one pair on the same lines and with more files, and one on other lines.
import { inOrder, isPutAway, type PutAway, type SameFile, type SharedFile } from '@shared/sameFile'

const PAIRS: Array<{ ids: [string, string]; files: SharedFile[] }> = [
  { ids: ['SHOP-214', 'SHOP-198'], files: [{ path: 'src/clients/orders.ts', lines: 'same' }, { path: 'src/lib/config.ts', lines: 'other' }, { path: 'docs/orders.png' }] },
  { ids: ['SHOP-198', 'TD-1'], files: [{ path: 'src/pages/Order.tsx', lines: 'other' }] }
]

/** `away`: what was put away on the page of each ticket. */
export function demoSame(ticketId: string, away: ReadonlyMap<string, readonly PutAway[]>, isAtWork: (id: string) => boolean): SameFile {
  const its = isAtWork(ticketId) ? PAIRS.filter(({ ids }) => ids.includes(ticketId)) : []
  const others = its.map(({ ids, files }) => {
    const other = ids[0] === ticketId ? ids[1] : ids[0]
    return { ticketId: other, key: other, files: files.map((f) => ({ ...f, ...(isPutAway(away.get(ticketId) ?? [], { ...f, ticketId: other }) && { isAway: true as const }) })) }
  })
  return { ticketId, others: inOrder(others.filter((o) => isAtWork(o.ticketId))) }
}
export const DEMO_SHARING = [...new Set(PAIRS.flatMap((p) => p.ids))]
