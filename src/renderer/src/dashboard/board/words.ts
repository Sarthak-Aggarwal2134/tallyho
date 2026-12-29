/** What the ticket's summary says of the same change. */
export interface BoardWords {
  why?: string
  /** The ways that were not taken. */
  ways: Array<{ name: string; gist: string }>
}
