import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import { defaultSettings } from '@shared/settings'
import { setApi } from '../../src/renderer/src/api'
import { PresetSwitch, usePresetSetting } from '../../src/renderer/src/dashboard/PresetSwitch'
import { Tabs } from '../../src/renderer/src/dashboard/Tabs'
import { useUi, type Tab } from '../../src/renderer/src/store'
import { fakeSettings } from './settingsFake'

afterEach(() => {
  cleanup()
  setApi(null)
})

describe('Tabs', () => {
  it('reads 01 Agents, 02 Plan, 03 Exploration, 04 Graph, 05 Changes, 06 Testing, 07 Why / Impact and shows the right-hand slot', () => {
    render(<Tabs tab="graph" onTab={() => undefined} right={<span>updated 4s ago</span>} />)
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['01 Agents', '02 Plan', '03 Exploration', '04 Graph', '05 Changes', '06 Testing', '07 Why / Impact'])
    expect(screen.getByRole('tab', { name: '04 Graph' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText('updated 4s ago')).toBeTruthy()
  })

  it('keyboard: ArrowRight moves focus, Enter selects', () => {
    const onTab = vi.fn<(t: Tab) => void>()
    render(<Tabs tab="agents" onTab={onTab} />)
    const [agents, plan] = screen.getAllByRole('tab') as HTMLElement[]
    agents?.focus()
    fireEvent.keyDown(agents as HTMLElement, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(plan)
    expect(onTab).not.toHaveBeenCalled()
    // Enter on a focused button is its click.
    fireEvent.click(plan as HTMLElement)
    expect(onTab).toHaveBeenCalledWith('plan')
  })

  it('the tab row wraps its right slot instead of overlapping', () => {
    // jsdom lays nothing out, so this pins the rules: the row may wrap, and the right slot (view switch, "updated …")
    // keeps its own width and is pushed right, so in a narrow column it moves to a second line, right-aligned.
    const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/dashboard.css'), 'utf8')
    const rules = (selector: string): string[] => [...css.matchAll(new RegExp(`(?:^|\\n)\\s*${selector.replace('.', '\\.')}\\s*{([^}]*)}`, 'g'))].map((m) => m[1] ?? '')
    expect(rules('.tabs').some((r) => /flex-wrap: wrap/.test(r))).toBe(true)
    expect(rules('.tabs').some((r) => /flex-wrap: nowrap/.test(r))).toBe(false)
    expect(rules('.tabs-right').join('\n')).toMatch(/margin-left: auto/)
    expect(rules('.tabs-right').join('\n')).toMatch(/flex-shrink: 0/)
  })

  it('ArrowLeft wraps to the last tab', () => {
    render(<Tabs tab="agents" onTab={() => undefined} />)
    const tabs = screen.getAllByRole('tab')
    tabs[0]?.focus()
    fireEvent.keyDown(tabs[0] as HTMLElement, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(tabs.at(-1))
  })
})

describe('PresetSwitch', () => {
  let main: ReturnType<typeof fakeSettings>
  beforeEach(() => {
    main = fakeSettings()
    setApi({ settings: main } as unknown as TdApi)
    useUi.setState(useUi.getInitialState(), true)
    useUi.getState().setSettings(defaultSettings)
  })

  function Harness() {
    const [value, set] = usePresetSetting('agentsView')
    return (
      <PresetSwitch
        value={value}
        options={[
          { id: 'flow', label: 'Flow' },
          { id: 'tree', label: 'Tree' }
        ]}
        onChange={(id) => set(id as 'flow' | 'tree')}
      />
    )
  }

  it('saves the choice to appearance immediately', async () => {
    render(<Harness />)
    expect(screen.getByRole('radio', { name: 'Flow' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('radio', { name: 'Tree' }))
    expect(screen.getByRole('radio', { name: 'Tree' }).getAttribute('aria-checked')).toBe('true')
    expect(useUi.getState().settings?.appearance.agentsView).toBe('tree')
    await waitFor(() => expect(main.patch).toHaveBeenCalledTimes(1))
    // Only this preset is sent; the others stay as main has them.
    expect(main.patch).toHaveBeenCalledWith({ appearance: { agentsView: 'tree' } })
    expect(main.saved().appearance).toMatchObject({ agentsView: 'tree', graphView: 'folders' })
  })

  it('goes back to the saved value when main refuses the write', async () => {
    main.patch.mockRejectedValueOnce(new Error('no'))
    render(<Harness />)
    fireEvent.click(screen.getByRole('radio', { name: 'Tree' }))
    await waitFor(() => expect(useUi.getState().settings?.appearance.agentsView).toBe('flow'))
  })
})
