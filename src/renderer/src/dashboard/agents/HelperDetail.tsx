// The detail card for one agent (spec §5.0 "Detail panel"): its type, how long it ran, how many tool calls it made,
// its latest three activities. What v1's card showed (last message, files touched, prompt) sits inline in the overlay card
// and behind "More" in the docked panel, so Latest is never pushed out of view. Props only, so the
// Flow canvas and the Tree view (Task 12) open the same card. All text is plain React text: it comes from tool input.
import { useEffect, useId, useMemo, type JSX } from 'react'
import { runStart, type AgentNode } from '@shared/agents'
import { clip } from '@shared/text'
import type { TdEvent } from '@shared/events'
import { getApi } from '../../api'
import { Icon, type IconName } from '../../shell/Icon'
import { useSecondClock } from '../../util/useSecondClock'
import { formatDuration, isAbsolutePath, latestActivities, toolCallCount } from '../agentsGraph'

const PROMPT_MAX = 400
const MESSAGE_MAX = 600
const FILES_MAX = 10

export interface HelperDetailProps {
  node: AgentNode
  /** The ticket's events, for the agent's tool calls and latest activities. */
  events: readonly TdEvent[]
  onClose(): void
  /** 'docked': beside the canvas (wide windows). 'overlay': over the canvas, as v1's card was (narrow windows). */
  placement: 'docked' | 'overlay'
}

/** "Edit src/a.ts" as the verb and a mono argument. */
function Activity({ icon, text }: { icon: IconName; text: string }) {
  const space = text.indexOf(' ')
  const verb = space < 0 ? text : text.slice(0, space)
  const rest = space < 0 ? '' : text.slice(space + 1)
  return (
    <li title={text}>
      <Icon name={icon} size={12} />
      {verb} {rest && <span className="helper-detail-arg">{rest}</span>}
    </li>
  )
}

export function HelperDetail({ node, events, onClose, placement }: HelperDetailProps): JSX.Element {
  const running = node.status === 'running'
  const now = useSecondClock(running)
  const latestId = useId()
  const filesId = useId()
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      // Esc typed into the terminal drawer belongs to Claude Code, and Esc under a modal dialog (the onboarding tour, New
      // ticket, Start) belongs to that dialog: neither closes this card.
      if (e.target instanceof Element && e.target.closest('.drawer')) return
      if (document.querySelector('[aria-modal="true"]')) return
      onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const activities = useMemo(() => latestActivities(events, node.id), [events, node.id])
  const calls = useMemo(() => toolCallCount(events, node.id), [events, node.id])
  const isMain = node.parentId === null
  const name = isMain ? 'Main session' : node.agentType
  const heading = isMain ? name : node.description || node.agentType
  const duration = formatDuration((node.endedAt ?? now) - runStart(node))
  const patterns = new Set(node.patterns)

  const hasExtra = Boolean(node.lastMessage) || node.filesTouched.length > 0 || Boolean(node.prompt)
  const extra = (
    <>
      {node.lastMessage && (
        <section>
          <h3>Last message</h3>
          <pre className="helper-detail-pre">{clip(node.lastMessage, MESSAGE_MAX)}</pre>
        </section>
      )}
      {node.filesTouched.length > 0 && (
        <section>
          <h3 id={filesId}>Files touched</h3>
          <ul className="helper-detail-files" aria-labelledby={filesId}>
            {node.filesTouched.slice(0, FILES_MAX).map((f) => (
              <li key={f}>
                {isAbsolutePath(f) ? (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() =>
                      void getApi()
                        .system.openFile(f)
                        .catch(() => undefined)
                    }
                  >
                    {f}
                  </button>
                ) : (
                  <span className="helper-detail-file">{patterns.has(f) ? `${f} (pattern)` : f}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {node.prompt && (
        <section>
          <h3>Prompt</h3>
          <pre className="helper-detail-pre">{clip(node.prompt, PROMPT_MAX)}</pre>
        </section>
      )}
    </>
  )

  return (
    <aside className={`helper-detail is-${placement}`} aria-label={`Details for ${name}`}>
      <header className="helper-detail-head">
        <h2 title={heading}>{heading}</h2>
        <button type="button" className="helper-detail-close" aria-label="Close details" onClick={onClose}>
          ✕
        </button>
      </header>
      <dl className="helper-detail-facts">
        <dt>Type</dt>
        <dd>{isMain ? 'main' : node.agentType}</dd>
        <dt>{running ? 'Running' : 'Ran'}</dt>
        <dd>{duration}</dd>
        <dt>Tools</dt>
        <dd>{`${calls} ${calls === 1 ? 'call' : 'calls'}`}</dd>
      </dl>
      {activities.length > 0 && (
        <section>
          <h3 id={latestId}>Latest</h3>
          <ul className="helper-detail-latest" aria-labelledby={latestId}>
            {activities.map((a) => (
              <Activity key={`${a.at}:${a.text}`} icon={a.icon} text={a.text} />
            ))}
          </ul>
        </section>
      )}
      {placement === 'docked'
        ? hasExtra && (
            <details className="helper-detail-more">
              <summary>More</summary>
              {extra}
            </details>
          )
        : extra}
    </aside>
  )
}
