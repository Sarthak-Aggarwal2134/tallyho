// The text of a message or a description, to read: line breaks, code, names and links. It is other people's (M10): only ever text.
import { Fragment, useState, type JSX, type MouseEvent } from 'react'
import type { AppName } from '@shared/appName'
import { linkText, type SlackPart } from '@shared/slackThread'
import { errorMessage, getApi } from '../api'

/** Opens a link in the browser, through main, which decides again whether it does. `error` is why the last one did not open. */
export function useOpenLink(): { error: string | null; setError(message: string | null): void; open(url: string): void } {
  const [error, setError] = useState<string | null>(null)
  const open = (url: string): void => {
    setError(null)
    getApi()
      .system.openLink(url)
      .catch((err: unknown) => setError(errorMessage(err)))
  }
  return { error, setError, open }
}

/** Its own words say which way it runs, not a name or code in it. The page itself never follows a link, on any button. */
export function MessageText({ parts, onOpen, title }: { parts: SlackPart[]; onOpen(url: string): void; title?: string }) {
  const isBlock = (p: SlackPart | undefined): boolean => p?.kind === 'code' && p.text.includes('\n')
  const show = (p: SlackPart, i: number): JSX.Element | string => {
    let words = shown(p, i)
    // As elements, so that a screen reader can tell of them.
    if (p.strike) words = <s>{words}</s>
    if (p.italic) words = <em>{words}</em>
    if (p.bold) words = <strong>{words}</strong>
    return typeof words === 'string' ? words : <Fragment key={i}>{words}</Fragment>
  }
  const shown = (p: SlackPart, i: number): JSX.Element | string => {
    if (p.kind === 'text') return isBlock(parts[i - 1]) ? p.text.replace(/^\n/, '') : p.text
    if (p.kind === 'code') {
      return (
        <code dir="ltr" className={`slack-code${isBlock(p) ? ' is-block' : ''}`}>
          {isBlock(p) ? p.text.replace(/^\n+|\n+$/g, '') : p.text}
        </code>
      )
    }
    if (p.kind === 'link') {
      const stay = (e: MouseEvent): void => e.preventDefault()
      return (
        <a
          className="slack-link"
          href={p.url}
          title={p.url}
          onAuxClick={stay}
          onClick={(e) => {
            stay(e)
            onOpen(p.url)
          }}
        >
          {linkText(p)}
        </a>
      )
    }
    return (
      <bdi className="slack-mention">
        {p.text}
      </bdi>
    )
  }
  return (
    <div className="slack-text" dir="auto" title={title}>
      {parts.map(show)}
    </div>
  )
}

const CUT: Record<AppName, string> = {
  Slack: 'The app saved only the beginning. Open it in Slack for the rest.',
  Teams: 'Teams gave only the beginning.'
}

/** Under a message of which only the beginning is there: its "…" alone would read as the author's own. */
export function CutNote({ app, url, onOpen }: { app: AppName; url?: string; onOpen(url: string): void }) {
  return (
    <p className="slack-cut muted small">
      {CUT[app]}
      {url !== undefined && (
        <>
          {' '}
          <button type="button" className="slack-action" title={url} onClick={() => onOpen(url)}>
            Open in {app}
          </button>
        </>
      )}
    </p>
  )
}
