import { useState, type JSX, type ReactNode } from 'react'
import type { SlackScope } from '@shared/settings'
import { useUi } from '../store'
import { SetupCheck } from './SetupCheck'
import { useSetupFound } from './setupStore'
import { useAddRepo } from './useAddRepo'
import { usePageScheme } from './usePageScheme'
import { WAY } from './way'

/** Opens Settings and brings the Jira section into view once it has rendered. */
export function openJiraSettings(): void {
  useUi.getState().setView('settings')
  setTimeout(() => document.getElementById('settings-jira')?.scrollIntoView?.({ block: 'start' }), 0)
}

interface PageProps {
  title: string
  /** One sentence: what the app does here. */
  says: string
  /** What comes next, in three short lines. */
  next: [string, string, string]
  /** The step of the tour whose picture stands beside. */
  step: string
  /** The buttons. */
  children: ReactNode
  /** Under the words: the check of what the app needs, on the welcome. */
  below?: ReactNode
  /** The check has something to say: its list takes the place of the picture. */
  picture?: 'looking' | 'ready' | 'missing'
}

/** A first page of the app: words and buttons at the left, a picture of what they lead to at the right. */
function Page({ title, says, next, step, children, below, picture = 'ready' }: PageProps): JSX.Element {
  const scheme = usePageScheme()
  const src = WAY.find((s) => s.id === step)?.pictures?.[scheme]
  return (
    <div className="first-run">
      <div className="welcome">
        <section className="welcome-words">
          <h2 className="welcome-title">{title}</h2>
          <p className="welcome-says">{says}</p>
          <ol className="welcome-next">
            {next.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
          {children}
        </section>
        {src && picture !== 'missing' && <img className={`welcome-picture${picture === 'looking' ? ' is-looking' : ''}`} src={src} alt="" width={560} height={350} />}
        {below}
      </div>
    </div>
  )
}

/** The welcome shown while there are no repos and no tickets (spec §5.0 "First run"). What the check finds missing holds up nothing on it. Jira comes with the first ticket. */
export function FirstRun({ onNew }: { onNew(): void }): JSX.Element {
  const [error, setError] = useState<string | null>(null)
  const addRepo = useAddRepo(setError)
  const found = useSetupFound()
  return (
    <Page
      title="Welcome to Tallyho"
      says="Your work from Slack and Jira in one list, each piece with a Claude Code of its own."
      next={['Add the repo that you work in.', 'Take a short tour.', 'Make your first ticket.']}
      step="way-list"
      picture={found}
      below={<SetupCheck />}
    >
      <div className="welcome-actions">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setError(null)
            void addRepo()
          }}
        >
          Add a repo
        </button>
        <button type="button" className="btn" onClick={onNew}>
          New ticket
        </button>
      </div>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </Page>
  )
}

/** What the app brings by itself, by what it may read: without an answer about Slack it reads nothing through Claude Code yet. */
function comesIn(hasToken: boolean, slack: SlackScope | undefined): string {
  const mayRead = slack === 'all' || slack === 'public'
  if (hasToken) return mayRead ? 'Your tickets from Jira and what waits for you in Slack come in by themselves.' : 'Your tickets from Jira come in by themselves.'
  if (slack === 'off') return 'Your tickets from Jira come in by themselves, with the checks.'
  return `What waits for you in Slack and Jira comes in by itself${mayRead ? '' : ', once the app may look there'}.`
}

/** With a repo and no ticket yet: how the first one comes, also for somebody who has neither Slack nor Jira. */
export function FirstTicket({ onNew }: { onNew(): void }): JSX.Element {
  const hasToken = useUi((s) => s.jira.configured)
  const slack = useUi((s) => s.settings?.slackScope)
  return (
    <Page
      title="Your first ticket"
      says={comesIn(hasToken, slack)}
      next={['Write down one thing that you want done.', 'Press Start on it: Claude gets a folder and a branch of its own.', 'Answer what it asks, then see what it changed.']}
      step="way-start"
    >
      <div className="welcome-actions">
        <button type="button" className="btn btn-primary" onClick={onNew}>
          New ticket
        </button>
        {!hasToken && (
          <button type="button" className="btn" onClick={openJiraSettings}>
            Connect Jira
          </button>
        )}
      </div>
    </Page>
  )
}
