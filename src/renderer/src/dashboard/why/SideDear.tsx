// The card before a dear question: how much has to be read for it, and the one button that spends it.
import type { JSX } from 'react'
import { plainText } from '@shared/sanitize'
import { noRepeat } from '../../terminal/presses'
import { letHeldGo, sendHeld, type Held } from './sideStore'
import { useMeant } from './useMeant'

const howMuch = (tokens: number | undefined): string =>
  tokens === undefined
    ? 'it has to read the main session first. The app could not see how much that is. It can be a lot.'
    : `it has to read the main session first: about ${(Math.round(tokens / 1000) * 1000).toLocaleString('en-US')} tokens, all of them anew.`

/** Keyed by the question, so that another one in its place begins anew. */
export function SideDear({ ticketId, held, isBusy, toField }: { ticketId: string; held: Held; isBusy: boolean; toField(): void }): JSX.Element {
  const { hasStood, isMeant } = useMeant()
  const button = (words: string, look: string, isOff: boolean, press: () => void): JSX.Element => (
    <button
      type="button"
      className={`btn btn-small ${look}`}
      aria-disabled={isOff}
      onKeyDown={noRepeat}
      onClick={(e) => {
        if (isOff || !isMeant(e)) return
        toField()
        press()
      }}
    >
      {words}
    </button>
  )
  return (
    <div className="talk-held" role="group" aria-label="Before it answers">
      <p role="status">
        For <q>{plainText(held.text)}</q> {howMuch(held.tokens)} Resume costs the same. After that, questions cost little.
      </p>
      <div className="for-main-ways">
        {button('Read it and answer', 'btn-primary', isBusy || !hasStood, () => void sendHeld(ticketId, held.id))}
        {button('Not now', 'btn-ghost', !hasStood, () => letHeldGo(ticketId))}
      </div>
    </div>
  )
}
