// Why / Impact as a page to read: what is different now, why, the other ways, the ideas behind it, and what it means for others.
import { useId, useState, type JSX } from 'react'
import type { TdEvent } from '@shared/events'
import { plainParagraphs, plainText } from '@shared/sanitize'
import type { SummaryField, TicketSummary } from '@shared/summary'
import { staleness } from '../staleness'
import { Ideas } from './Ideas'
import { AskAbout, FileChips, NotWritten, OlderThanCode, Part } from './PageParts'
import { Ways } from './Ways'

const CAPTION_MAX = 240
/** A headline this long is set smaller, or it fills the page. */
const LONG_HEADLINE = 90
const NOT_YET = "Claude hasn't written this yet"

/** The first paragraph of a detail as plain text, at most 240 characters. */
export function captionFrom(paragraphs: string): string {
  const first = plainText(paragraphs.split(/\n\s*\n/)[0] ?? '')
  const chars = Array.from(first)
  return chars.length <= CAPTION_MAX ? first : `${chars.slice(0, CAPTION_MAX - 1).join('').trimEnd()}…`
}

/** More of what stands above it. The button stays where it is, so the keyboard is not lost. */
function More({ id, isOpen, onToggle, what }: { id: string; isOpen: boolean; onToggle(): void; what?: string }): JSX.Element {
  return (
    <button type="button" className="why-link" aria-expanded={isOpen} aria-controls={id} onClick={onToggle} {...(what && { 'aria-label': `${isOpen ? 'Show less' : 'Show more'}: ${what}` })}>
      {isOpen ? 'Show less' : 'Show more'}
    </button>
  )
}

function Head({ summary: { why, what }, base }: { summary: TicketSummary; base: string | undefined }): JSX.Element {
  const [isOpen, setOpen] = useState(false)
  const id = useId()
  const [headline, lead] = [plainText(what.short), plainText(why.short)]
  const details = [
    { title: 'Why it was needed', text: plainParagraphs(why.detail ?? '') },
    { title: 'What changes', text: plainParagraphs(what.detail ?? '') }
  ].filter((d) => d.text !== '')
  return (
    <header className="why-top">
      <h2 className={`why-headline${headline.length > LONG_HEADLINE ? ' is-long' : ''}${headline ? '' : ' is-missing'}`}>{headline || NOT_YET}</h2>
      <p className={`why-lead${lead ? '' : ' is-missing'}`}>{lead || NOT_YET}</p>
      <FileChips links={[...(why.links ?? []), ...(what.links ?? [])]} base={base} />
      {details.length > 0 && (
        <>
          <div id={id} className="why-reasoning" hidden={!isOpen}>
            {details.map((d) => (
              <div key={d.title}>
                <h3 className="why-label">{d.title}</h3>
                <p>{d.text}</p>
              </div>
            ))}
          </div>
          <button type="button" className="why-link" aria-expanded={isOpen} aria-controls={id} onClick={() => setOpen(!isOpen)}>
            {isOpen ? 'Hide the full reasoning' : 'Show the full reasoning'}
          </button>
        </>
      )}
    </header>
  )
}

function Fact({ title, field, base }: { title: string; field: SummaryField; base: string | undefined }): JSX.Element {
  const [isOpen, setOpen] = useState(false)
  const id = useId()
  const short = plainText(field.short)
  const detail = plainParagraphs(field.detail ?? '')
  const caption = captionFrom(detail)
  return (
    <section className="fact" aria-label={title}>
      <h4 className="why-label">{title}</h4>
      <p className={`fact-short${short ? '' : ' is-missing'}`}>{short || NOT_YET}</p>
      {caption && (
        <p id={id} className="fact-detail">
          {isOpen ? detail : caption}
        </p>
      )}
      {detail !== caption && <More id={id} isOpen={isOpen} what={title} onToggle={() => setOpen(!isOpen)} />}
      <FileChips links={field.links ?? []} base={base} />
    </section>
  )
}

const FOR_OTHERS = 'What it means for others'

/** How many edits came after each of the two lists. Undefined: Claude has not written it. */
export function listAges(summary: TicketSummary, events: readonly TdEvent[]): { ways: number | undefined; ideas: number | undefined } {
  const edits = (at: number | undefined): number => staleness({ ...summary, updatedAt: at ?? summary.updatedAt }, events).changesSince
  return { ways: summary.ways && edits(summary.waysAt), ideas: summary.ideas && edits(summary.ideasAt) }
}

/** `isStale`: the top of the page says already that the code went on, with Refresh. */
export function Overview({ ticketId, summary, ages, base, isStale }: { ticketId: string; summary: TicketSummary; ages: ReturnType<typeof listAges>; base: string | undefined; isStale: boolean }): JSX.Element {
  const { ways, ideas } = summary
  const id = useId()
  // What became of the request is told once: at the top, or in the first part that asks for it.
  const isBelow = isStale || ages.ways !== 0
  // What Claude did not say is not claimed here: which one it took, or that there was only one.
  const hasTaken = ways?.some((w) => w.isTaken) ?? true
  const isAlone = hasTaken && ways?.length === 1
  return (
    <div className="why-page">
      <Head summary={summary} base={base} />

      <Part id={`${id}-ways`} title={ways && !(hasTaken && ways.length > 0) ? 'The ways to solve it' : 'The ways to solve it, and why this one'} {...(ways && ways.length > 1 && { hint: 'Press a way to see what speaks for it, and what against it.' })}>
        {ways === undefined ? (
          <NotWritten ticketId={ticketId} isAbove={isStale}>
            Here stand the other ways to solve it, and why Claude did not take them. It has not written that for this ticket.
          </NotWritten>
        ) : (
          <>
            <OlderThanCode ticketId={ticketId} edits={ages.ways ?? 0} hasRefresh={isStale} isAbove={isStale} />
            {ways.length > 0 && !hasTaken && <p className="why-none">Claude marked none of them as the one that it took.</p>}
            {ways.length > 0 && <Ways key={ways.map((w) => w.name).join('\n')} ways={ways} from={summary.story?.scenes[0]?.when} />}
            {(ways.length === 0 || isAlone) && <p className="why-none">Claude named no other real way.</p>}
          </>
        )}
      </Part>

      <Part id={`${id}-ideas`} title="What helps to know" {...(ideas?.length && { hint: 'The ideas behind this change. You will meet them again.' })}>
        {ideas === undefined ? (
          <NotWritten ticketId={ticketId} isAbove={isBelow}>
            Here stand the ideas behind the change, each in two sentences. Claude has not written them for this ticket.
          </NotWritten>
        ) : (
          <>
            <OlderThanCode ticketId={ticketId} edits={ages.ideas ?? 0} hasRefresh={isStale} isAbove={isBelow} />
            {ideas.length === 0 ? <p className="why-none">Claude says that nothing here needs explaining.</p> : <Ideas ideas={ideas} base={base} />}
          </>
        )}
      </Part>

      <Part id={`${id}-others`} title={FOR_OTHERS}>
        <div className="facts">
          <Fact title="Impact" field={summary.impact} base={base} />
          <Fact title="Side effects" field={summary.sideEffects} base={base} />
          <Fact title="Architecture" field={summary.architecture} base={base} />
        </div>
        <AskAbout about={FOR_OTHERS} question="What could go wrong here?" />
      </Part>
    </div>
  )
}
