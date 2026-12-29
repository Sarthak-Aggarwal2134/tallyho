// What the parts of Why / Impact are made of.
import { useState, type JSX, type ReactNode } from 'react'
import { plainText } from '@shared/sanitize'
import type { SummaryLink } from '@shared/summary'
import { noRepeat } from '../../terminal/presses'
import { AskClaude } from '../AskClaude'
import { plural } from '../change/parts'
import { useSummaryAsk } from '../summaryAsk'
import { useAskPart } from './askPart'
import { FileChip, resolveLinkPath } from './FileChip'
import { LeavingButton } from './LeavingButton'

/** One press asks the chat about this part. `question` is what it asks, and its tooltip. */
export function AskAbout({ about, question, label = 'Ask about this' }: { about: string; question: string; label?: string }): JSX.Element | null {
  const part = useAskPart()
  if (!part) return null
  const name = plainText(about)
  return (
    <LeavingButton to={part.toChat} className="why-link why-ask" aria-label={`${label}: ${name}`} title={`Asks: ${question}`} onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && part.ask(name, question)}>
      {label}
    </LeavingButton>
  )
}

/** Files that open in the editor, each place once, and what to say when one could not. */
export function FileChips({ links: all, base }: { links: readonly SummaryLink[]; base: string | undefined }): JSX.Element | null {
  const [error, setError] = useState<string | null>(null)
  const placeOf = (l: SummaryLink): string => `${resolveLinkPath(l.path, base) ?? l.path.replace(/^(\.\/)+/, '')}:${l.line ?? ''}`
  const links = all.filter((l, i) => all.findIndex((other) => placeOf(other) === placeOf(l)) === i)
  if (links.length === 0) return null
  return (
    <>
      <div className="why-files">
        {links.map((l, i) => (
          <FileChip key={i} link={l} base={base} onError={setError} />
        ))}
      </div>
      {error && (
        <p className="why-error small" role="alert">
          {error}
        </p>
      )}
    </>
  )
}

/** A part of the page with its heading. */
export function Part({ id, title, hint, children }: { id: string; title: string; hint?: string; children: ReactNode }): JSX.Element {
  return (
    <section className="why-part" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {hint && <p className="why-hint">{hint}</p>}
      {children}
    </section>
  )
}

/** The request for a part that is missing or old. `isAbove`: what became of it stands further up already. */
function AskHere({ ticketId, name, then, isAbove }: { ticketId: string; name: string; then: string; isAbove: boolean }): JSX.Element {
  const { ask } = useSummaryAsk(ticketId)
  const isAsked = ask !== undefined && ask.is !== 'failed' && ask.is !== 'asking'
  return isAbove && isAsked ? <p className="why-hint">It is part of the request above.</p> : <AskClaude ticketId={ticketId} name={name} then={then} isPlain isQuiet={isAbove} />
}

/** In place of a part that Claude has not written: what belongs there, and the way to it. */
export const NotWritten = ({ ticketId, isAbove, children }: { ticketId: string; isAbove: boolean; children: ReactNode }): JSX.Element => (
  <div className="why-missing">
    <p>{children}</p>
    <AskHere ticketId={ticketId} name="Ask Claude for it" then="it has written this, it stands here" isAbove={isAbove} />
  </div>
)

/** Over a list that Claude sent before the last `edits` of the code. `hasRefresh`: the top of the page has the same button already. */
export function OlderThanCode({ ticketId, edits, hasRefresh, isAbove }: { ticketId: string; edits: number; hasRefresh: boolean; isAbove: boolean }): JSX.Element | null {
  if (edits === 0) return null
  const says = `Claude wrote this before the last ${edits === 1 ? 'edit' : plural(edits, 'edit')} of the code.`
  if (hasRefresh) return <p className="why-old-note">{says}</p>
  return (
    <div className="why-older">
      <p>{says}</p>
      <AskHere ticketId={ticketId} name="Ask Claude for it again" then="it has written this again, it stands here" isAbove={isAbove} />
    </div>
  )
}
