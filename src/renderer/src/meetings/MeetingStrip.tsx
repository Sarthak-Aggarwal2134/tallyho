import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { dayWords, isOld, knowsToday, stateOf, stripOf, type Meeting, type MeetingsView, type MeetingsWay } from '@shared/meetings'
import { Icon } from '../shell/Icon'
import { noRepeat } from '../terminal/presses'
import { DayList, WayList } from './DayList'
import { clock, DOING, MEETINGS, nameOf, NONE_TODAY, oldWords, opensLabel, QUESTION, tipOf, unsureWords, WAYS, whenWords } from './meetingWords'
import { chooseWay, leadTo, openMeeting, readAgain, useMeetings, wasShown, noteShown } from './meetingsStore'
import { Panel } from './Panel'
import { useFitting, useSettled, useStripClock } from './useStrip'
import { selectHasNone, useUi } from '../store'

/** A press with the pointer leaves the keyboard where it is, which can be a terminal. */
const keepsKeyboard = (e: MouseEvent): void => e.preventDefault()

/** One meeting. The whole of it is one button, which joins it. `day`: of one that is not today. */
export function MeetingButton({ meeting: m, now, onOpen, day, isHidden }: { meeting: Meeting; now: number; onOpen(id: string): void; day?: string; isHidden?: boolean }) {
  const state = stateOf(m, now)
  const when = whenWords(m, now)
  return (
    <button
      type="button"
      className={`meeting is-${state}${isHidden ? ' is-behind' : ''}`}
      title={tipOf(m, now)}
      aria-label={nameOf(m, now)}
      onMouseDown={keepsKeyboard}
      onKeyDown={noRepeat}
      onClick={() => onOpen(m.id)}
    >
      {m.answer === 'open' && <span className="meeting-open" aria-hidden="true" />}
      {state === 'now' ? <span className="meeting-now">Now</span> : <time>{day === undefined ? clock(m.start) : `${day} ${clock(m.start)}`}</time>}
      <bdi className="meeting-title">{m.title}</bdi>
      {when !== '' && <span className="meeting-when">{when}</span>}
      {state === 'now' && <span className="meeting-join">{opensLabel(m)}</span>}
    </button>
  )
}

function Press({ children, onPress, isMain }: { children: ReactNode; onPress(): void; isMain?: boolean }) {
  return (
    <button type="button" className={`btn btn-small${isMain ? '' : ' btn-ghost'}`} onMouseDown={keepsKeyboard} onKeyDown={noRepeat} onClick={onPress}>
      {children}
    </button>
  )
}

/** Nobody has said yet whether meetings are to be shown: the two ways, of which only one that works here is offered. */
function Question({ view }: { view: MeetingsView }) {
  const [isOpen, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const said = view.ways
  const ways = (['mac', 'claude'] as const).filter((way) => said?.[way].ok)
  // A button that goes or comes moves the others under the pointer.
  const settled = useSettled(`${said === undefined} ${ways.join()}`)
  const choose = (from: MeetingsWay | 'off') => (): void => {
    if (!settled()) return
    setOpen(false)
    void chooseWay(from)
  }
  // Until both were looked at none can be pressed: one that does not work here would give its place to the other.
  if (said === undefined) return <span className="meetings-text">{QUESTION}</span>
  if (ways.length === 0) {
    const { claude } = said
    return (
      <>
        <span className="meetings-text" title={claude.ok ? undefined : claude.reason}>
          To see your meetings here, connect Google Calendar in Claude Code with /mcp.
        </span>
        <Press onPress={choose('off')}>Put away</Press>
      </>
    )
  }
  return (
    <>
      <span className="meetings-text">{QUESTION}</span>
      {ways.map((way) => (
        <span key={way} className="meetings-way">
          <Press isMain onPress={choose(way)}>
            {WAYS[way].label}
            <span className="meetings-cost"> · {WAYS[way].cost}</span>
          </Press>
        </span>
      ))}
      <button ref={button} type="button" className="btn btn-small meetings-choose" aria-haspopup="dialog" aria-expanded={isOpen} onMouseDown={keepsKeyboard} onKeyDown={noRepeat} onClick={() => settled() && setOpen(!isOpen)}>
        Choose…
      </button>
      <Press onPress={choose('off')}>Not now</Press>
      {isOpen && button.current && (
        <Panel button={button.current} title={QUESTION} onClose={() => setOpen(false)}>
          <WayList view={view} onChoose={(way) => choose(way)()} />
        </Panel>
      )}
    </>
  )
}

/** Why there is nothing to show, and what helps. */
function Trouble({ view: { from, trouble, ways } }: { view: MeetingsView }) {
  const settled = useSettled(trouble?.is ?? '')
  if (!trouble) return null
  const press = (run: () => void) => (): void => void (settled() && run())
  const helps = {
    refused: <Press isMain onPress={press(() => leadTo('privacy'))}>Open System Settings</Press>,
    'ask-again': <Press isMain onPress={press(readAgain)}>Ask again</Press>,
    'no-account': <Press isMain onPress={press(() => leadTo('accounts'))}>Add the account</Press>,
    failed: <Press isMain onPress={press(readAgain)}>Read again</Press>,
    stopped: <Press isMain onPress={press(readAgain)}>Read again</Press>
  }[trouble.is]
  const isOfMac = from === 'mac' && trouble.is !== 'failed'
  return (
    <>
      <span className="meetings-text" role="status" title={trouble.text}>
        {trouble.is === 'stopped' ? `Stopped: ${trouble.text}` : trouble.text}
      </span>
      {helps}
      {isOfMac && ways?.claude.ok && (
        <span className="meetings-way">
          <Press onPress={press(() => void chooseWay('claude'))}>{WAYS.claude.label}</Press>
        </span>
      )}
    </>
  )
}

/** The meetings of today in their order, as many as fit, and behind them how many do not. */
function Today({ meetings, now, onOpen, onMore, isOpen }: { meetings: Meeting[]; now: number; onOpen(id: string): void; onMore(): void; isOpen: boolean }) {
  const row = useRef<HTMLDivElement>(null)
  const key = meetings.map((m) => `${m.id} ${m.title} ${m.answer} ${stateOf(m, now)} ${whenWords(m, now).length}`).join('\n')
  const fits = Math.max(1, useFitting(row, key, meetings.length))
  const more = meetings.length - fits
  return (
    <>
      <div ref={row} className="meetings-row">
        {meetings.map((m, i) => (
          <MeetingButton key={m.id} meeting={m} now={now} onOpen={onOpen} isHidden={i >= fits} />
        ))}
      </div>
      {more > 0 && (
        <button type="button" className="meetings-more" aria-haspopup="dialog" aria-expanded={isOpen} aria-label={`${more} more today`} onMouseDown={keepsKeyboard} onKeyDown={noRepeat} onClick={onMore}>
          +{more}
        </button>
      )}
    </>
  )
}

function Meetings({ view }: { view: MeetingsView }) {
  const now = useStripClock(view.meetings)
  const [isOpen, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const { today, next } = stripOf(view.meetings, now)
  // What a press can hit: an entry that has just taken the place of another is not meant yet.
  const settled = useSettled([String(knowsToday(view, now)), ...today, ...(next && today.length === 0 ? [next] : [])].map((m) => (typeof m === 'string' ? m : `${m.id} ${stateOf(m, now)}`)).join('\n'))
  const open = (id: string): void => void (settled() && openMeeting(id))
  const toggle = (): void => setOpen(!isOpen)
  const isLate = view.readAt !== undefined && isOld(view.readAt, now)
  const isKnown = knowsToday(view, now)
  const isWrong = view.trouble !== undefined
  const says = isWrong ? view.trouble!.text : 'All of today, and what is read'
  return (
    <>
      <button ref={button} type="button" className={`meetings-day${isWrong && today.length > 0 ? ' is-wrong' : ''}`} aria-haspopup="dialog" aria-expanded={isOpen} aria-label={isWrong ? `${MEETINGS}: ${says}` : MEETINGS} title={says} onMouseDown={keepsKeyboard} onKeyDown={noRepeat} onClick={toggle}>
        <Icon name={isWrong && today.length > 0 ? 'cloud-alert' : 'calendar'} />
      </button>
      {today.length > 0 ? (
        <Today meetings={today} now={now} onOpen={open} onMore={toggle} isOpen={isOpen} />
      ) : view.doing !== undefined && (view.readAt === undefined || view.doing !== 'reading') ? (
        <span className="meetings-text" role="status">
          {DOING[view.doing]}
        </span>
      ) : isWrong ? (
        <Trouble view={view} />
      ) : (
        <>
          {isKnown ? (
            <span className="meetings-text is-whole">{NONE_TODAY}</span>
          ) : (
            <>
              <span className="meetings-text">{unsureWords(view, now)}</span>
              <Press isMain onPress={() => void (settled() && readAgain())}>
                Read again
              </Press>
            </>
          )}
          {next && <MeetingButton meeting={next} now={now} onOpen={open} day={dayWords(next.start, now)} />}
        </>
      )}
      {isLate && today.length > 0 && <span className="meetings-old">{oldWords(view.readAt!, now)}</span>}
      {isOpen && button.current && (
        <Panel button={button.current} title={MEETINGS} onClose={() => setOpen(false)}>
          <DayList view={view} now={now} onOpen={open} onDone={() => setOpen(false)} />
        </Panel>
      )}
    </>
  )
}

/** One quiet line over the page. It keeps its height whatever it says, and there is none once the user does not want it. */
export function MeetingStrip() {
  const view = useMeetings()
  // The question waits for the first ticket: until then there is enough to answer.
  const isEarly = useUi(selectHasNone) && view?.from === undefined
  const isShown = view === null ? undefined : view.from !== 'off' && !isEarly
  useEffect(() => {
    if (isShown !== undefined) noteShown(isShown)
  }, [isShown])
  // Main has not answered yet. The page has its place from the start, and does not move down when it has.
  if (view === null) return wasShown() ? <div className="meetings" aria-hidden="true" /> : null
  if (view.from === 'off' || isEarly) return null
  return (
    <section className="meetings" aria-label={MEETINGS} data-tour="meetings">
      {view.from === undefined ? <Question view={view} /> : <Meetings key={view.from} view={view} />}
    </section>
  )
}
