import { WATCHER_TICKET_ID } from '@shared/ticket'
import { newThings, openGuide } from '../onboarding/useGuide'
import { useNews } from '../onboarding/useTour'
import { selectQuestionCount } from '../questions/questionsStore'
import { selectUnsaved, useUi } from '../store'
import { UsageButton } from '../usage/UsageButton'
import { openWatcher } from '../watcher/openWatcher'
import { Icon, type IconName } from './Icon'

export interface Place {
  label: string
  icon: IconName
  active: boolean
  /** Something typed there is not saved yet: its button shows a dot. */
  unsaved?: boolean
  /** So many things wait there: its button has the number. In the narrow header it stands with its icon, as its name is long. */
  count?: number
  /** Where the guide points at it (onboarding/features.ts), when it is not its name. */
  tour?: string
  go(): void
}

/** A button's tooltip. Beside its name, a screen reader reads it as the description. */
export const placeTitle = (p: Place): string => (p.unsaved ? `${p.label} (unsaved changes)` : placeName(p))
/** With its number, which a screen reader would not say as one with the name. */
export const placeName = (p: Place): string => (p.count ? `${p.label}: ${p.count} ${p.count === 1 ? 'question' : 'questions'}` : p.label)
/** Two digits have room at the button. */
export const PlaceCount = ({ count = 0 }: { count?: number | undefined }) => (count > 0 ? <span className="place-count" aria-hidden="true">{count > 99 ? '99+' : count}</span> : null)

/** The app's places: Tickets, Waiting for you, Worktrees, Watcher and Settings. The rail shows them; on a phone the header does. */
export function usePlaces(): Place[] {
  const view = useUi((s) => s.view)
  const watcherSelected = useUi((s) => s.selectedId === WATCHER_TICKET_ID)
  const unsaved = useUi(selectUnsaved)
  const count = useUi(selectQuestionCount)
  const { setView, select } = useUi.getState()
  return [
    {
      label: 'Tickets',
      icon: 'ticket',
      // The page of a folder stands among the tickets, and a press here leads back to them.
      active: (view === 'dashboard' && !watcherSelected) || view === 'folder',
      go: () => {
        setView('dashboard')
        if (watcherSelected) select(null)
      }
    },
    { label: 'Waiting for you', icon: 'bell', active: view === 'questions', count, tour: 'questions', go: () => setView('questions') },
    { label: 'Worktrees', icon: 'git-branch', active: view === 'worktrees', go: () => setView('worktrees') },
    {
      label: 'Watcher',
      icon: 'radar',
      active: view === 'dashboard' && watcherSelected,
      go: openWatcher
    },
    { label: 'Settings', icon: 'sliders-horizontal', active: view === 'settings', unsaved, go: () => setView('settings') }
  ]
}

function PlaceButton({ place: p }: { place: Place }) {
  return (
    <button
      type="button"
      className={`rail-item${p.active ? ' is-active' : ''}`}
      aria-label={placeName(p)}
      title={placeTitle(p)}
      aria-current={p.active ? 'page' : undefined}
      // Where the guide points at them (onboarding/features.ts).
      data-tour={p.label === 'Tickets' ? undefined : (p.tour ?? p.label.toLowerCase())}
      onClick={p.go}
    >
      <Icon name={p.icon} size={17} />
      <PlaceCount count={p.count} />
      {p.unsaved && <span className="unsaved-dot" aria-hidden="true" />}
    </button>
  )
}

/** Opens the guide. It has a dot while something in there is new to the user. Not a place, so the phone header, which lists the places, leaves it out. */
function GuideButton() {
  const news = useNews().length
  return (
    <button type="button" className="rail-item is-bottom" data-guide-button data-tour="guide" aria-label="Guide" title={news > 0 ? `Guide (${newThings(news)})` : 'Guide'} aria-haspopup="dialog" onClick={openGuide}>
      <Icon name="circle-question-mark" size={17} />
      {news > 0 && <span className="unsaved-dot" aria-hidden="true" />}
    </button>
  )
}

/** The icon bar on the left; the guide's "?", what is left of the limits and Settings are pinned at the bottom. */
export function IconRail() {
  const places = usePlaces()
  return (
    <nav className="rail" aria-label="Sections">
      {places
        .filter((p) => p.label !== 'Settings')
        .map((p) => (
          <PlaceButton key={p.label} place={p} />
        ))}
      <GuideButton />
      <UsageButton className="rail-item" isPlace />
      {places
        .filter((p) => p.label === 'Settings')
        .map((p) => (
          <PlaceButton key={p.label} place={p} />
        ))}
    </nav>
  )
}
