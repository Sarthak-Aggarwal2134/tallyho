// "Which of these Slack groups are you in?": only by a press, on the line in the list or in Settings. Slack says neither the groups of
// somebody nor their names, so each one is shown by what was written with its tag, and the user names it.
import { useEffect, useId, useRef, useState, type JSX } from 'react'
import type { GroupCandidate } from '@shared/groupCandidates'
import { errorMessage, getApi } from '../api'
import { plural } from '../dashboard/change/parts'
import { Dialog } from '../tickets/Dialog'
import { closeGroups, useGroups } from './groupStore'

/** So many at first, and with each press on "Show … more". */
export const SHOWN = 6
const LIST = new Intl.ListFormat('en-GB')

/** App renders it once. */
export function GroupQuestion(): JSX.Element | null {
  const open = useGroups((s) => s.open)
  return open && <Question key={open.map((g) => g.id).join()} groups={open} />
}

export function whereWords({ tags, places, wroteIn }: Pick<GroupCandidate, 'tags' | 'places' | 'wroteIn'>): string {
  const shown = places.slice(0, 2).map((p) => `#${p}`)
  const rest = places.length - shown.length
  const where = shown.length === 0 ? '' : ` in ${LIST.format(rest > 0 ? [...shown, plural(rest, 'more channel')] : shown)}`
  return `${plural(tags, 'tag')}${where}${wroteIn === 0 ? '' : ` · you wrote in ${wroteIn} of the threads`}`
}

function Question({ groups }: { groups: GroupCandidate[] }): JSX.Element {
  const [count, setCount] = useState(SHOWN)
  const [mine, setMine] = useState<readonly string[]>([])
  const [names, setNames] = useState<Record<string, string>>(() => Object.fromEntries(groups.flatMap((g) => (g.name === undefined ? [] : [[g.id, g.name]]))))
  const [problem, setProblem] = useState<string | null>(null)
  const isSaving = useRef(false)
  const list = useRef<HTMLDivElement>(null)
  // The line with the button that led here is gone when all is answered: the keyboard goes on in the list.
  useEffect(
    () => () =>
      void requestAnimationFrame(() => {
        if (document.activeElement === document.body) document.querySelector<HTMLElement>('.ticket-groups :is([data-stop-id], .ticket-main)[tabindex="0"]')?.focus()
      }),
    []
  )
  const shown = groups.slice(0, count)
  const more = Math.min(SHOWN, groups.length - shown.length)
  const tick = (id: string, on: boolean): void => {
    setProblem(null)
    setMine((all) => (on ? [...all.filter((x) => x !== id), id] : all.filter((x) => x !== id)))
  }

  /** Only what was shown is answered. */
  function answer(its: readonly string[]): void {
    if (isSaving.current) return
    isSaving.current = true
    getApi()
      .slackGroups.answer({ mine: its.map((id) => ({ id, ...(names[id]?.trim() && { name: names[id].trim() }) })), not: shown.map((g) => g.id).filter((id) => !its.includes(id)) })
      .then(closeGroups)
      .catch((err: unknown) => setProblem(`That could not be saved: ${errorMessage(err)}`))
      .finally(() => (isSaving.current = false))
  }
  const save = (): void => (mine.length === 0 ? setProblem('Tick the groups that you are in, or press “None of these”.') : answer(mine))
  const showMore = (): void => {
    const first = shown.length
    setCount(count + SHOWN)
    // The button may go: the keyboard goes on with the first of the new ones.
    requestAnimationFrame(() => list.current?.querySelectorAll<HTMLElement>('input[type="checkbox"]')[first]?.focus())
  }

  return (
    <Dialog title="Which of these Slack groups are you in?" onClose={closeGroups} describedBy="group-question-text">
      <p id="group-question-text" className="muted small">
        Slack tells the app neither your groups nor their names. Tick yours and name them. Each one adds a small search to every check.
      </p>
      <div ref={list} className="group-list">
        {shown.map((g, i) => (
          <Group key={g.id} group={g} n={i + 1} isMine={mine.includes(g.id)} name={names[g.id] ?? ''} onTick={(on) => tick(g.id, on)} onName={(name) => {
            setNames((all) => ({ ...all, [g.id]: name }))
            // Whoever names a group is in it.
            if (name.trim() !== '') tick(g.id, true)
          }} />
        ))}
      </div>
      {more > 0 && (
        <button type="button" className="group-more" onClick={showMore}>
          Show {more} more
        </button>
      )}
      {problem !== null && (
        <p className="inline-error" role="alert">
          {problem}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={closeGroups}>
          Not now
        </button>
        <button type="button" className="btn" onClick={() => answer([])}>
          None of these
        </button>
        <button type="button" className="btn btn-primary" onClick={save}>
          Save
        </button>
      </div>
    </Dialog>
  )
}

function Group({ group, n, isMine, name, onTick, onName }: { group: GroupCandidate; n: number; isMine: boolean; name: string; onTick(on: boolean): void; onName(name: string): void }): JSX.Element {
  const [nameId, whereId] = [useId(), useId()]
  return (
    <fieldset className="group-asked" aria-describedby={whereId}>
      <legend className="sr-only">Group {n}</legend>
      <div className="group-head">
        <label className="group-tick">
          <input type="checkbox" checked={isMine} onChange={(e) => onTick(e.target.checked)} />I am in it
        </label>
        <label htmlFor={nameId}>Name</label>
        <input id={nameId} className="group-name" value={name} maxLength={80} placeholder="as in Slack" spellCheck={false} autoComplete="off" onChange={(e) => onName(e.target.value)} />
      </div>
      <div id={whereId} className="group-where">
        <p className="muted small">{whereWords(group)}</p>
        {group.messages.map((m, i) => (
          <p key={i} className="group-said" dir="auto">
            {m.author !== '' && <strong>{m.author}: </strong>}
            {m.text}
          </p>
        ))}
      </div>
    </fieldset>
  )
}
