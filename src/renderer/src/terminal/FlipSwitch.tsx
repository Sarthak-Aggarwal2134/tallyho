import { PresetSwitch } from '../dashboard/PresetSwitch'
import { selectFlipFace, useUi } from '../store'
import { COLLAPSE_SHORTCUT } from './useCollapseShortcut'

/** The switch's element id: hiding the terminal by hand in Flip hands focus to its checked option. */
export const FLIP_SWITCH_ID = 'flip-switch'

/** Flip's segmented control (spec §5.2): which face the work area shows. ⌘/Ctrl+J does the same. */
export function FlipSwitch() {
  const face = useUi(selectFlipFace)
  return (
    <div className="flip-bar">
      <PresetSwitch
        id={FLIP_SWITCH_ID}
        label="Show"
        value={face}
        options={[
          { id: 'terminal', label: 'Claude Code', icon: 'terminal' },
          { id: 'dashboard', label: 'Dashboard', icon: 'layout-dashboard' }
        ]}
        onChange={(id) => useUi.getState().setFlipView(id === 'terminal' ? 'terminal' : 'dashboard')}
      />
      <kbd className="flip-kbd" aria-hidden="true">
        {COLLAPSE_SHORTCUT}
      </kbd>
    </div>
  )
}
