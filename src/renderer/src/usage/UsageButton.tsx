import { useRef, useState } from 'react'
import { isGone, type ProviderUsage } from '@shared/usage'
import { getApi } from '../api'
import { useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { useMinuteClock } from '../util/useMinuteClock'
import { UsageCard } from './UsageCard'
import { UsageRing } from './UsageRing'
import { noNumbersWords, onlyUnnamedWords, ringWords, USAGE } from './usageWords'
import { useUsage } from './usageStore'

const NOTHING: ProviderUsage = { provider: 'claude', isThere: true, windows: [] }

/**
 * One ring for each provider that has numbers, and the card with all of them. It stands above Settings in the rail; in the title bar while
 * the sidebar is hidden; and in the header of a small window. `isPlace`: where the guide points at it.
 */
export function UsageButton({ className, isPlace }: { className: string; isPlace?: true }) {
  const known = useUsage()
  const now = useMinuteClock()
  const noNumbers = useUi((s) => noNumbersWords(s.watcher))
  const button = useRef<HTMLButtonElement>(null)
  const [isOpen, setOpen] = useState(false)
  // Before main has answered there is nothing to say of the others either.
  const all = (known.length > 0 ? known : [NOTHING]).map((u) => ({ ...u, windows: u.windows.filter((w) => !isGone(w, now)) }))
  const rings = all.filter((u) => u.isThere && (u.windows.length > 0 || u.stopped !== undefined))
  const nameless = rings.length === 0 ? all.find((u) => u.unnamed !== undefined) : undefined
  const words = nameless?.unnamed !== undefined ? [onlyUnnamedWords(nameless, nameless.unnamed)] : rings.map((u) => ringWords(u, now))
  const close = (toButton: boolean): void => {
    setOpen(false)
    if (toButton) button.current?.focus()
  }
  return (
    <>
      <button
        ref={button}
        type="button"
        className={`usage-button ${className}`}
        aria-label={`${USAGE}: ${words.length > 0 ? words.join('. ') : 'no numbers yet'}`}
        title={words.length > 0 ? words.join('\n') : noNumbers}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        data-tour={isPlace ? 'usage' : undefined}
        onKeyDown={noRepeat}
        onClick={() => {
          if (!isOpen) getApi().usage.look()
          setOpen(!isOpen)
        }}
      >
        {(rings.length > 0 ? rings : [NOTHING]).map((u) => (
          <UsageRing key={u.provider} usage={u} now={now} />
        ))}
      </button>
      {isOpen && button.current && <UsageCard button={button.current} all={all} now={now} noNumbers={noNumbers} onClose={close} />}
    </>
  )
}
