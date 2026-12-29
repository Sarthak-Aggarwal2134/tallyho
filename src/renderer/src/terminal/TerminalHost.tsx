import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Divider } from '../shell/Divider'
import { usePhone } from '../shell/usePhone'
import { clampSideWidth, MAX_SIDE_FRACTION, MIN_SIDE, roomNow, selectFlipFace, selectFolded, selectIsSplit, selectLayout, useUi } from '../store'
import { charWidth, useTerminalFont } from '../theme/fonts'
import { minColumn } from './columns'
import { TerminalDrawer } from './TerminalDrawer'

/**
 * The terminal's one place in the work area (spec §5.2, §6b item 7). App mounts it once, after `main`, in every layout
 * and on the phone. A layout only changes the classes and grid areas around it, so the TerminalDrawer inside, and every
 * xterm in it, is never moved or re-created (moving it in the DOM would remount xterm).
 * - Dashboard first: the drawer keeps its own height (`drawerHeight`).
 * - Side by side: this is the terminal column, with the width the user dragged it to (`sideWidth`, clamped to the
 *   panel) and the divider on its right edge. Folded, it is the drawer's bar under the dashboard.
 * - Two to four tickets beside each other, whatever the layout: it has the whole work area (App's classes), and the drawer the columns.
 * - Flip: App's classes show or hide it (hidden, it is also inert); FlipSwitch picks the face.
 */
export function TerminalHost() {
  const phone = usePhone()
  const layout = useUi(selectLayout)
  const folded = useUi(selectFolded)
  const sideWidth = useUi((s) => s.sideWidth)
  const flipView = useUi(selectFlipFace)
  const split = useUi(selectIsSplit)
  const sideBySide = layout === 'side-by-side' && !phone && !split
  const column = sideBySide && !folded
  // Flip's dashboard face: out of sight (App's classes) and inert, so nothing in it takes a click or focus.
  const away = layout === 'flip' && flipView === 'dashboard' && !phone
  const font = useTerminalFont()
  // How many columns the window has room for goes with its width, and with that of a character.
  useEffect(() => {
    const least = minColumn(charWidth(font))
    const onResize = (): void => useUi.getState().setRoom(roomNow(useUi.getState().sidebarHidden, least), least)
    onResize()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [font])
  const slotRef = useRef<HTMLDivElement>(null)
  // The panel holding both columns; the 70 % bound is of its width, which follows the window.
  const [panelWidth, setPanelWidth] = useState(0)

  // Before paint, so a saved width wider than today's panel is never drawn (nor fitted to) unclamped. Also while it is folded: a ticket
  // without a session folds it, and the next one with a session opens it at once.
  useLayoutEffect(() => {
    const panel = slotRef.current?.parentElement
    if (!sideBySide || !panel) return
    const measure = (): void => setPanelWidth(panel.getBoundingClientRect().width)
    measure()
    if (typeof ResizeObserver !== 'function') return
    const ro = new ResizeObserver(measure)
    ro.observe(panel)
    return () => ro.disconnect()
  }, [sideBySide])

  // Shown within today's panel; the width the user chose is kept for a wider window.
  const width = panelWidth > 0 ? clampSideWidth(sideWidth, panelWidth) : sideWidth
  const panelNow = (): number => slotRef.current?.parentElement?.getBoundingClientRect().width || window.innerWidth

  return (
    <div ref={slotRef} className="term-slot" style={column ? { width } : undefined} inert={away}>
      <TerminalDrawer />
      {column && (
        <Divider
          className="side-divider"
          label="Resize terminal column"
          size={width}
          min={MIN_SIDE}
          max={panelWidth > 0 ? Math.max(MIN_SIDE, Math.floor(panelWidth * MAX_SIDE_FRACTION)) : undefined}
          onSize={(px) => useUi.getState().setSideWidth(px, panelNow())}
          onReset={() => useUi.getState().resetSize('sideWidth')}
        />
      )}
    </div>
  )
}
