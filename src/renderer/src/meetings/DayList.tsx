import { dayWords, knowsToday, stripOf, type MeetingsView, type MeetingsWay } from '@shared/meetings'
import { errorMessage } from '../api'
import { saveSettings } from '../settings/saveSettings'
import { answerWords, clock, HIDDEN, nameOf, NONE_TODAY, opensLabel, readWords, unreadWords, unsureWords, WAYS, whenWords } from './meetingWords'
import { chooseWay, leadTo, readAgain, tellOfMeetings } from './meetingsStore'

/** The two ways, with what each one costs and, of one that does not work here, why. */
export function WayList({ view, onChoose }: { view: MeetingsView; onChoose(way: MeetingsWay): void }) {
  return (
    <ul className="meetings-ways">
      {(['mac', 'claude'] as const).map((way) => {
        const state = view.ways?.[way]
        return (
          <li key={way}>
            <button type="button" className="btn btn-small" disabled={!state?.ok || view.from === way} onClick={() => onChoose(way)}>
              {view.from === way ? `${WAYS[way].label}: in use` : WAYS[way].label}
            </button>
            <span className="muted small">{state === undefined || state.ok ? WAYS[way].means : state.reason}</span>
          </li>
        )
      })}
    </ul>
  )
}

/** All that is known of today and the next days, what was read when, and the way out. */
export function DayList({ view, now, onOpen, onDone }: { view: MeetingsView; now: number; onOpen(id: string): void; onDone(): void }) {
  const { today } = stripOf(view.meetings, now)
  const later = view.meetings.filter((m) => !today.includes(m) && m.start > now).sort((a, b) => a.start - b.start)
  const days = [...new Set(later.map((m) => dayWords(m.start, now)))]
  const { from, trouble } = view
  if (from === undefined || from === 'off') return null
  const toggle = (id: string, isOn: boolean): void => {
    const next = view.calendars.filter((c) => (c.id === id ? !isOn : c.isOff)).map((c) => c.id)
    saveSettings({ meetingCalendarsOff: next }, { optimistic: false }).catch((err: unknown) => tellOfMeetings(errorMessage(err)))
  }
  const part = (title: string, meetings: typeof today) => (
    <section key={title} aria-label={title}>
      <h3>{title}</h3>
      {meetings.length === 0 ? (
        <p className="muted small">{knowsToday(view, now) ? NONE_TODAY : unsureWords(view, now)}.</p>
      ) : (
        <ul>
          {meetings.map((m) => (
            <li key={m.id}>
              <button type="button" className="meetings-entry" aria-label={nameOf(m, now)} onClick={() => onOpen(m.id)}>
                <time>
                  {clock(m.start)} to {clock(m.end)}
                </time>
                <bdi>{m.title}</bdi>
                <span className="meetings-does">{opensLabel(m)}</span>
                <span className="meetings-says">{[whenWords(m, now), answerWords(m)].filter((w) => w !== '').join('. ')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
  return (
    <>
      {trouble && (
        <p className="meetings-trouble">
          {trouble.is === 'stopped' ? 'Stopped, as it failed: ' : ''}
          {trouble.text}
        </p>
      )}
      {trouble?.is === 'refused' && (
        <button type="button" className="btn btn-small" onClick={() => leadTo('privacy')}>
          Open System Settings
        </button>
      )}
      {trouble?.is === 'no-account' && (
        <button type="button" className="btn btn-small" onClick={() => leadTo('accounts')}>
          Add the account
        </button>
      )}
      {from === 'mac' && trouble && trouble.is !== 'failed' && view.ways?.claude.ok && (
        <button type="button" className="btn btn-small btn-ghost" onClick={() => void chooseWay('claude')}>
          {WAYS.claude.label}
        </button>
      )}
      {part('Today', today)}
      {days.map((day) => part(day, later.filter((m) => dayWords(m.start, now) === day)))}
      {view.isCut && <p className="muted small">There is more in these days than is read at once.</p>}
      {view.unread !== undefined && <p className="muted small">{unreadWords(view.unread)}.</p>}
      {view.calendars.length > 1 && (
        <fieldset>
          <legend>Calendars</legend>
          {view.calendars.map((c) => (
            <label key={c.id} className="radio">
              <input type="checkbox" checked={!c.isOff} onChange={(e) => toggle(c.id, e.target.checked)} />
              <bdi>{c.name}</bdi>
            </label>
          ))}
        </fieldset>
      )}
      <div className="meetings-foot">
        <span className="muted small">{view.readAt === undefined ? 'Not read yet' : readWords(view.readAt, from, now)}</span>
        {/* Not `disabled`: the keyboard would be nowhere after the press. */}
        <button type="button" className="btn btn-small" aria-disabled={view.doing !== undefined || undefined} onClick={() => view.doing === undefined && readAgain()}>
          {view.doing !== undefined ? 'Reading…' : 'Read again'}
        </button>
        <button
          type="button"
          className="btn btn-small btn-ghost"
          onClick={() => {
            onDone()
            void chooseWay('off').then((isDone) => isDone && tellOfMeetings(HIDDEN, false))
          }}
        >
          Hide meetings
        </button>
      </div>
    </>
  )
}
