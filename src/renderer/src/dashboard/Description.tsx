import { isOpenableLink } from '@shared/openableLink'
import { plainParagraphs } from '@shared/sanitize'
import { partText, slackParts, type SlackPart } from '@shared/slackThread'
import type { Ticket } from '@shared/ticket'
import { stripHeadingMarkers } from './captionOf'
import { MessageText, useOpenLink } from './MessageText'

/**
 * What a ticket that is not from Slack says of itself, in parts; empty when it says nothing. Only an address that main opens for it
 * is a link, one of Jira or Slack: any other is text that shows it.
 */
export function descriptionOf({ source, description = '' }: Pick<Ticket, 'source' | 'description'>): SlackPart[] {
  const text = source === 'slack' ? '' : plainParagraphs(stripHeadingMarkers(description))
  return text === '' ? [] : slackParts(text).map((p) => (p.kind === 'link' && !isOpenableLink(p.url) ? { kind: 'text', text: partText(p) } : p))
}

/** Whose words they are is said beside them. */
export const JIRA_WORDS = 'Jira description (written by others)'

/** A ticket's description over the whole page, until a session has it. Keyed by ticket by its parent, so each begins at its top. */
export function Description({ ticket, parts }: { ticket: Ticket; parts: SlackPart[] }) {
  const { error, open } = useOpenLink()
  return (
    // As the conversation: a stop for Tab, so that the keys scroll it.
    <div className="slack-area" role="region" aria-label="Description" tabIndex={0}>
      <div className="slack-description">
        {ticket.source === 'jira' && <p className="slack-in-thread">{JIRA_WORDS}</p>}
        <MessageText parts={parts} onOpen={open} />
        {error && (
          <p className="inline-error small" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}
