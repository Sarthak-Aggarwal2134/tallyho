import type { Piece } from '../tickets/searchTickets'

/** A text in which the words that were found are marked. */
export const Pieces = ({ of }: { of: readonly Piece[] }) => of.map((p, i) => (p.isHit ? <mark key={i}>{p.text}</mark> : p.text))
