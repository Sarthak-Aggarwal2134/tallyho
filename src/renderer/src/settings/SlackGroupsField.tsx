// "Your Slack groups" in Settings: their names and ids, and the ways to add one (docs/architecture/slack-groups.md). Each change is saved at once.
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { isGroupId } from '@shared/settings'
import { errorMessage, getApi } from '../api'
import { lineWords, openGroups, useGroups } from '../slackGroups/groupStore'
import { useUi } from '../store'
import { saveSettings } from './saveSettings'

const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })

const without = (names: Record<string, string>, id: string): Record<string, string> => Object.fromEntries(Object.entries(names).filter(([key]) => key !== id))

export function SlackGroupsField() {
  const settings = useUi((s) => s.settings)
  const view = useGroups((s) => s.view)
  const [said, setSaid] = useState<{ words: string; isError?: true } | null>(null)
  const [link, setLink] = useState('')
  const field = useRef<HTMLFieldSetElement>(null)
  if (!settings) return null
  const { teamHandles, groupNames, slackScope } = settings
  const hasGroups = teamHandles.some(isGroupId)
  const found = view.candidates.length

  const failed = (err: unknown): void => setSaid({ words: `That could not be saved: ${errorMessage(err)}`, isError: true })
  function takeOut(handle: string): void {
    setSaid(null)
    saveSettings({ teamHandles: teamHandles.filter((h) => h !== handle), groupNames: without(groupNames, handle) }, { optimistic: false })
      // The button that was pressed is gone.
      .then(() => field.current?.focus())
      .catch(failed)
  }
  function rename(id: string, name: string): void {
    const others = without(useUi.getState().settings?.groupNames ?? {}, id)
    saveSettings({ groupNames: name === '' ? others : { ...others, [id]: name } }).then(() => setSaid(null), failed)
  }
  function lookAgain(): void {
    getApi().slackGroups.lookAgain().then(() => setSaid(null), failed)
  }
  function add(e: FormEvent): void {
    e.preventDefault()
    const its = link.trim()
    if (its === '') return
    if (isGroupId(its)) {
      getApi()
        .slackGroups.answer({ mine: [{ id: its }], not: [] })
        .then(() => (setLink(''), setSaid({ words: 'Added. Give it a name, as Slack does not say it.' })), failed)
      return
    }
    getApi()
      .slackGroups.addLink(its)
      .then((r) => {
        if ('refused' in r) return setSaid({ words: r.refused, isError: true })
        setLink('')
        if (r.isThere) return (setSaid(null), openGroups())
        setSaid({ words: 'The next check reads that thread. The group that is tagged there stands here then.' })
      }, failed)
  }

  return (
    <fieldset ref={field} className="field" tabIndex={-1} aria-describedby="slack-groups-note">
      <legend>Your Slack groups</legend>
      <p id="slack-groups-note" className="muted small">
        A message that tags one of these, and not you, stands in “To your Slack groups”, without a sound. Slack tells the app neither your groups nor their names. Each one adds a small search to every check.
      </p>
      {teamHandles.length > 0 && (
        <ul className="slack-groups">
          {teamHandles.map((h) =>
            isGroupId(h) ? (
              <li key={h} className="settings-tool-row">
                <NameField id={h} name={groupNames[h] ?? ''} onSave={(name) => rename(h, name)} />
                <code>{h}</code>
                <button type="button" className="btn" aria-label={`Take out ${groupNames[h] ?? h}`} onClick={() => takeOut(h)}>
                  Take out
                </button>
              </li>
            ) : (
              <li key={h} className="settings-tool-row">
                <span className="slack-group-name">
                  <bdi>{h}</bdi> <span className="muted small">is a name, so it is not searched for.</span>
                </span>
                <button type="button" className="btn" aria-label={`Take out ${h}`} onClick={() => takeOut(h)}>
                  Take out
                </button>
              </li>
            )
          )}
        </ul>
      )}
      <p className="small" role="status">
        {view.problem ??
          (view.isDue
            ? slackScope === undefined || slackScope === 'off'
              ? 'Once a check may read Slack, it looks through the last 30 days for groups that are tagged.'
              : 'The next check looks through the last 30 days for groups that are tagged.'
            : `${lineWords(view, hasGroups) ?? (found > 0 ? `${found} more ${found === 1 ? 'was' : 'were'} tagged where you do not write.` : 'No other group was found.')}${view.lookedAt === undefined ? '' : ` Slack was looked through on ${DATE.format(view.lookedAt)}.`}`)}
      </p>
      {view.toRead === 0 && view.isLinkForNothing && <p className="small">In the thread of your last link the app has found no Slack group.</p>}
      <div className="settings-actions">
        {found > 0 && (
          <button type="button" className="btn" onClick={openGroups}>
            Which are yours?
          </button>
        )}
        {view.problem === undefined && !view.isDue && (
          <button type="button" className="btn" aria-describedby="slack-groups-again" onClick={lookAgain}>
            Look again
          </button>
        )}
      </div>
      {view.problem === undefined && !view.isDue && (
        <p id="slack-groups-again" className="muted small">
          “Look again” lets the next check make seven more searches, once, and also asks about the groups that you have said no to.
        </p>
      )}
      <form className="settings-tool-row slack-group-add" onSubmit={add}>
        <label className="field">
          <span>Add one: a link to a message that tags it, or its id</span>
          <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://example.slack.com/archives/…" spellCheck={false} autoComplete="off" />
        </label>
        <button type="submit" className="btn">
          Add
        </button>
      </form>
      {said && (
        <p className={said.isError ? 'inline-error' : 'small'} role={said.isError ? 'alert' : 'status'}>
          {said.words}
        </p>
      )}
    </fieldset>
  )
}

/** Saved when the field is left, with Enter, and when Settings close. Esc takes back what was typed. */
function NameField({ id, name, onSave }: { id: string; name: string; onSave(name: string): void }) {
  const [typed, setTyped] = useState<string | null>(null)
  const leave = (): void => {
    if (typed !== null && typed.trim() !== name) onSave(typed.trim())
    setTyped(null)
  }
  const latest = useRef(leave)
  latest.current = leave
  useEffect(() => () => latest.current(), [])
  return (
    <input
      className="slack-group-name"
      aria-label={`Name of ${id}`}
      value={typed ?? name}
      maxLength={80}
      placeholder="Name, as in Slack"
      spellCheck={false}
      autoComplete="off"
      onChange={(e) => setTyped(e.target.value)}
      onBlur={leave}
      onKeyDown={(e) => {
        if (e.key === 'Enter') leave()
        if (e.key !== 'Escape' || typed === null) return
        e.stopPropagation()
        setTyped(null)
      }}
    />
  )
}
