import { useEffect, useRef, useState } from 'react'
import { levelOfMemory, percentOf, type MemoryReading } from '@shared/memory'
import type { Ticket } from '@shared/ticket'
import { getApi } from '../api'
import { ButtonCard } from '../shell/ButtonCard'
import { selectStatus, useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { useMinuteClock } from '../util/useMinuteClock'
import { useWindowVisible } from '../util/useWindowVisible'
import { CheckpointDialog } from './CheckpointDialog'
import { useMemory } from './memoryStore'
import { ageWords, cardWords, headWords, labelOf, MEMORY, shortTime, spokenOf } from './memoryWords'

const UNKNOWN: MemoryReading = { is: 'unknown' }
/** Main reads no oftener than that itself. */
const LOOK_MS = 30_000

/** What is known. Main is told when this comes on screen, as a setting may have changed, and again and again while Claude works. */
function useReading(ticketId: string): MemoryReading {
  const reading = useMemory(ticketId)?.reading ?? UNKNOWN
  const isLive = useUi((s) => selectStatus(s, ticketId) === 'working')
  const isSeen = useWindowVisible()
  useEffect(() => {
    if (!isSeen) return
    const look = (): void => getApi().memory.look(ticketId)
    look()
    if (!isLive) return
    const timer = setInterval(look, LOOK_MS)
    return () => clearInterval(timer)
  }, [ticketId, isSeen, isLive])
  return reading
}

/** Quiet, amber and red, and how far it is filled. Without a number it is a line of dots, which cannot be read as an empty one. */
function Bar({ reading }: { reading: MemoryReading }) {
  const percent = reading.is === 'known' ? percentOf(reading) : undefined
  return (
    <span className={`memory-bar is-${percent === undefined ? 'unknown' : levelOfMemory(percent)}`} aria-hidden="true">
      {percent !== undefined && <span style={{ width: `${percent}%` }} />}
    </span>
  )
}

function Card({ ticketId, button, reading, onRead, onClose }: { ticketId: string; button: HTMLElement; reading: MemoryReading; onRead(id: string): void; onClose(toButton: boolean): void }) {
  const now = useMinuteClock()
  const checkpoints = useMemory(ticketId)?.checkpoints ?? []
  return (
    <ButtonCard button={button} title={MEMORY} onClose={onClose}>
      <div className="memory-card">
        {cardWords(reading).map((text, i) => (
          <p key={i}>{text}</p>
        ))}
        {reading.is === 'known' && <p className="usage-note">{ageWords(reading, now)}</p>}
        {checkpoints.length > 0 && (
          <section className="usage-part" aria-label="What it knew before">
            <h3>What it knew before</h3>
            <ul>
              {checkpoints.map((c) => (
                <li key={c.id}>
                  <button type="button" className="btn btn-small btn-ghost" aria-label={headWords(c, now)} onKeyDown={noRepeat} onClick={() => onRead(c.id)}>
                    {shortTime(c, now)}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </ButtonCard>
  )
}

/** In the header of a started ticket, always: "not known yet" too, so that its place can be found. */
export function MemoryMeter({ ticket: { id, sessionId } }: { ticket: Pick<Ticket, 'id' | 'sessionId'> }) {
  return sessionId === undefined ? null : <Meter key={id} ticketId={id} />
}

function Meter({ ticketId }: { ticketId: string }) {
  const reading = useReading(ticketId)
  const button = useRef<HTMLButtonElement>(null)
  const [isOpen, setOpen] = useState(false)
  const [read, setRead] = useState<string | null>(null)
  const close = (toButton: boolean): void => {
    setOpen(false)
    if (toButton) button.current?.focus()
  }
  return (
    <>
      <button
        ref={button}
        type="button"
        className={`memory-meter${reading.is === 'known' ? '' : ' is-unknown'}`}
        aria-label={spokenOf(reading)}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        data-tour="memory"
        onKeyDown={noRepeat}
        onClick={() => {
          if (!isOpen) getApi().memory.look(ticketId)
          setOpen(!isOpen)
        }}
      >
        <Bar reading={reading} />
        <span>{labelOf(reading)}</span>
      </button>
      {isOpen && button.current && (
        <Card
          ticketId={ticketId}
          button={button.current}
          reading={reading}
          onClose={close}
          onRead={(id) => {
            // The dialog gives the keyboard back to the meter.
            close(true)
            setRead(id)
          }}
        />
      )}
      {read !== null && <CheckpointDialog ticketId={ticketId} id={read} onClose={() => setRead(null)} />}
    </>
  )
}

/** In the header of a column, which has no room for words: the bar alone, and from 70% on a sign beside it. */
export function ColumnMemory({ ticketId }: { ticketId: string }) {
  const reading = useReading(ticketId)
  const level = reading.is === 'known' ? levelOfMemory(percentOf(reading)) : 'plenty'
  return (
    <span className="column-memory" role="img" aria-label={spokenOf(reading)} title={spokenOf(reading)}>
      <Bar reading={reading} />
      {level !== 'plenty' && <span aria-hidden="true">{level === 'full' ? '!!' : '!'}</span>}
    </span>
  )
}
