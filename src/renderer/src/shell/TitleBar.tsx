import { Fragment } from 'react'
import type { Appearance } from '@shared/settings'
import { PresetSwitch, usePresetSetting, type PresetOption } from '../dashboard/PresetSwitch'
import { TicketSearch } from '../search/TicketSearch'
import { useUi } from '../store'
import { UsageButton } from '../usage/UsageButton'
import { Icon } from './Icon'
import { PlaceCount, placeName, placeTitle, usePlaces } from './IconRail'
import { NEW_TICKET_KEYS, NEW_TICKET_SHORTCUT } from './shortcuts'
import { SidebarButton } from './SidebarButton'
import { Wordmark } from './Wordmark'

/** The desktop app on macOS hides the system title bar, so its traffic lights sit at the left of this bar. */
const hasTrafficLights = typeof navigator !== 'undefined' && /Macintosh/.test(navigator.userAgent) && /\bElectron\//.test(navigator.userAgent)

const LAYOUTS: PresetOption[] = [
  { id: 'dashboard-first', label: 'Dashboard first', icon: 'panel-bottom' },
  { id: 'side-by-side', label: 'Side by side', icon: 'columns-2' },
  { id: 'flip', label: 'Flip', icon: 'layers-2' }
]
const isLayout = (id: string): id is Appearance['layout'] => LAYOUTS.some((l) => l.id === id)

/** The layout preset (spec §5.2): saved at once, like the tabs' view switchers. Desktop only; the phone always stacks. */
function LayoutSwitch() {
  const [layout, setLayout] = usePresetSetting('layout')
  return <PresetSwitch label="Layout" iconsOnly tour="layouts" value={layout} options={LAYOUTS} onChange={(id) => isLayout(id) && setLayout(id)} />
}

/** The phone header: the v1 bar, with the rail's places and New ticket (there is no rail below 900 px). */
function PhoneHeader({ onNew }: { onNew(): void }) {
  const [tickets, ...places] = usePlaces()
  return (
    <header className={`titlebar is-phone${hasTrafficLights ? ' has-traffic-lights' : ''}`}>
      <Wordmark />
      <div className="header-actions">
        {places.map((p) => (
          <Fragment key={p.label}>
            {p.label === 'Settings' && <UsageButton className="is-in-bar" />}
            <button
              type="button"
              className={`btn btn-ghost${p.active ? ' is-active' : ''}`}
              aria-pressed={p.active}
              title={p.unsaved ? placeTitle(p) : undefined}
              aria-label={p.count === undefined ? undefined : placeName(p)}
              // A second press goes back to the tickets, as in v1.
              onClick={() => (p.active ? tickets?.go() : p.go())}
            >
              {p.count === undefined ? p.label : <Icon name={p.icon} size={17} />}
              <PlaceCount count={p.count} />
              {p.unsaved && <span className="unsaved-dot" aria-hidden="true" />}
            </button>
          </Fragment>
        ))}
        <button type="button" className="btn btn-primary" title={`New ticket (${NEW_TICKET_SHORTCUT})`} aria-keyshortcuts={NEW_TICKET_KEYS} onClick={onNew}>
          New ticket
        </button>
      </div>
    </header>
  )
}

/** The top bar: room for the traffic lights, the sidebar's button (and while it is hidden what is left of the limits), a centred ticket search, and the layout switcher on the right. */
export function TitleBar({ phone, onNew }: { phone: boolean; onNew(): void }) {
  const isRailAway = useUi((s) => s.sidebarHidden)
  if (phone) return <PhoneHeader onNew={onNew} />
  return (
    <header className={`titlebar${hasTrafficLights ? ' has-traffic-lights' : ''}`}>
      <div className="titlebar-start">
        <SidebarButton />
        {isRailAway && <UsageButton className="is-in-bar" />}
      </div>
      <TicketSearch />
      <div className="titlebar-end">
        <LayoutSwitch />
      </div>
    </header>
  )
}
