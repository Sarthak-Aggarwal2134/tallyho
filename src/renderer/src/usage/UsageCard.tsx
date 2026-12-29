import { useId } from 'react'
import { hasRestarted, isAhead, isOld, levelOf, percentLeft, type ProviderUsage, type UsageWindow } from '@shared/usage'
import { ButtonCard } from '../shell/ButtonCard'
import { AppUsagePart } from './AppUsagePart'
import { ProviderSign } from './UsageRing'
import { HAS_RESTARTED, leftWords, missingWords, NOT_READ_AGAIN, OLD_NUMBERS, OLD_WITHOUT_END, onlyUnnamedWords, paceWords, PROVIDER_NAME, readWords, stopWords, unnamedWords, USAGE, whenWords } from './usageWords'

/** `isStopped`: the provider takes no more work, so there is no pace, and an end that has passed says nothing. */
function Limit({ w, now, newest, isStopped }: { w: UsageWindow; now: number; newest: number; isStopped: boolean }) {
  const isOver = hasRestarted(w, now)
  const old = !isOver && isOld(w, now)
  const pace = isStopped ? undefined : paceWords(w, now)
  const again = !isOver && w.resetsAt !== undefined ? `Starts again ${whenWords(w.resetsAt, now)}` : undefined
  // The head says how old the newest one is.
  const age = old && !isOld({ at: newest }, now) ? readWords(w.at, now) : undefined
  return (
    <li className={`usage-limit is-${isOver ? 'over' : levelOf(w.left)}${old ? ' is-old' : ''}`}>
      <span className="usage-name">{w.name}</span>
      <span className="usage-left">{!isOver ? leftWords(w) : isStopped ? NOT_READ_AGAIN : HAS_RESTARTED}</span>
      {/* An empty one would say that nothing is left. */}
      {!isOver && (
        <span className="usage-bar" aria-hidden="true">
          <span style={{ width: `${percentLeft(w.left)}%` }} />
        </span>
      )}
      {(again ?? age) !== undefined && <span className="usage-when">{[again, age].filter((x) => x !== undefined).join(' · ')}</span>}
      {pace !== undefined && <span className="usage-pace">{pace}</span>}
    </li>
  )
}

function Part({ usage: u, now, noNumbers }: { usage: ProviderUsage; now: number; noNumbers: string }) {
  const id = useId()
  const hasNumbers = u.windows.length > 0
  // One from before the clock was set back only when there is no other.
  const known = u.windows.map((w) => w.at)
  const past = known.filter((at) => !isAhead(at, now))
  const newest = Math.max(...(past.length > 0 ? past : known))
  const stop = stopWords(u, now, true)
  const old = isOld({ at: newest }, now) ? u.windows.filter((w) => !hasRestarted(w, now) && !w.isUsedUp) : []
  return (
    <section className="usage-part" aria-labelledby={id}>
      <div className="usage-head">
        <ProviderSign provider={u.provider} />
        <h3 id={id}>{PROVIDER_NAME[u.provider]}</h3>
        {hasNumbers && <span className="usage-age">{readWords(newest, now)}</span>}
      </div>
      {stop !== undefined && <p className="usage-stop">{stop}</p>}
      {hasNumbers && (
        <ul>
          {u.windows.map((w) => (
            <Limit key={w.name} w={w} now={now} newest={newest} isStopped={u.stopped !== undefined} />
          ))}
        </ul>
      )}
      {old.length > 0 && <p className="usage-note">{old.some((w) => w.resetsAt === undefined) ? OLD_WITHOUT_END : OLD_NUMBERS}</p>}
      {u.problem !== undefined ? <p className="usage-note">{u.problem}</p> : !hasNumbers && u.unnamed === undefined && u.provider === 'claude' && <p className="usage-note">{noNumbers}</p>}
      {u.unnamed !== undefined && <p className="usage-note">{hasNumbers ? unnamedWords(u.unnamed) : onlyUnnamedWords(u, u.unnamed)}</p>}
    </section>
  )
}

/**
 * One part for each provider that is on this Mac, a line for the others, and what the app itself uses.
 * `noNumbers`: what is said of Claude while it has none.
 */
export function UsageCard({ button, all, now, noNumbers, onClose }: { button: HTMLElement; all: ProviderUsage[]; now: number; noNumbers: string; onClose(toButton: boolean): void }) {
  const missing = missingWords(all)
  return (
    <ButtonCard button={button} title={USAGE} onClose={onClose}>
      {all
        .filter((u) => u.isThere && (u.provider === 'claude' || u.windows.length > 0 || u.stopped !== undefined || u.unnamed !== undefined || u.problem !== undefined))
        .map((u) => (
          <Part key={u.provider} usage={u} now={now} noNumbers={noNumbers} />
        ))}
      {missing !== undefined && <p className="usage-missing">{missing}</p>}
      <AppUsagePart />
    </ButtonCard>
  )
}
