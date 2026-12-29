import type { TicketStatus } from '@shared/status'

export const STATUS_LABEL: Record<TicketStatus, string> = {
  'not-started': 'not started',
  working: 'working',
  'helpers-running': 'helpers running',
  'needs-you': 'needs you',
  'your-turn': 'your turn',
  ended: 'ended'
}

/** Colour plus text plus a dot shape, so status never relies on colour alone. `words`: what the state is called (util/statusWords.ts). */
export function StatusBadge({ status, words }: { status: TicketStatus; words: string }) {
  return (
    <span className={`badge badge-${status}`} role="img" aria-label={`Status: ${words}`}>
      <span className="badge-dot" aria-hidden="true" />
      {words}
    </span>
  )
}
