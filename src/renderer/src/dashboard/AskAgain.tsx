import type { JSX } from 'react'
import { noRepeat } from '../terminal/presses'

/** Beside the words about a request that was made: nobody can see whether it still stands in the prompt, so the user says that it is lost. */
export function AskAgain({ pending, refused, onAsk }: { pending: boolean; /** Why it was not typed once more. */ refused?: { why: string } | undefined; onAsk(): void }): JSX.Element {
  return (
    <>
      <button type="button" className="btn btn-small" disabled={pending} title={pending ? 'Waiting for the terminal to accept the earlier paste' : 'If the request is not in the terminal any more'} onKeyDown={noRepeat} onClick={onAsk}>
        Ask again
      </button>
      {refused && (
        <span className="why-error" role="alert">
          Not typed again: {refused.why}
        </span>
      )}
    </>
  )
}
