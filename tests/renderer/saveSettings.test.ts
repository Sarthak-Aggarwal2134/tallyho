// I2 in the window: one save helper that sends patches, takes main's saved settings, and rolls back only its own fields.
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TdApi } from '@shared/ipc'
import { defaultAppearance, defaultSettings, type Settings } from '@shared/settings'
import { applySettingsPatch, type SettingsPatch } from '@shared/settingsPatch'
import { setApi } from '../../src/renderer/src/api'
import { usePresetSetting } from '../../src/renderer/src/dashboard/PresetSwitch'
import { saveSettings, settingsTold } from '../../src/renderer/src/settings/saveSettings'
import { useUi } from '../../src/renderer/src/store'

/** A main process whose saves the test answers one by one: each patch is merged in arrival order, as main does. */
function fakeMain(initial: Settings = defaultSettings) {
  let saved = initial
  const waiting: Array<{ patch: SettingsPatch; settle(fail?: string): void }> = []
  const patch = (p: SettingsPatch): Promise<Settings> =>
    new Promise((resolve, reject) => {
      waiting.push({
        patch: p,
        settle: (fail) => {
          if (fail) return reject(new Error(`Error invoking remote method 'settings:patch': Error: ${fail}`))
          saved = applySettingsPatch(saved, p)
          resolve(saved)
        }
      })
    })
  setApi({ settings: { patch, read: async () => saved } } as unknown as TdApi)
  return {
    saved: () => saved,
    pending: () => waiting.length,
    /** Answers the oldest save still waiting. */
    async answer(fail?: string): Promise<void> {
      const next = waiting.shift()
      if (!next) throw new Error('nothing is waiting')
      await act(async () => next.settle(fail))
    }
  }
}

const store = (): Settings => {
  const s = useUi.getState().settings
  if (!s) throw new Error('no settings in the store')
  return s
}

beforeEach(() => {
  useUi.setState(useUi.getInitialState(), true)
  useUi.getState().setSettings(defaultSettings)
})
afterEach(() => setApi(null))

describe('what main tells after a save', () => {
  it('is shown, whoever saved it, and what is on its way from here stays on top', async () => {
    const main = fakeMain()
    act(() => settingsTold({ ...defaultSettings, keepAwake: !defaultSettings.keepAwake }))
    expect(store().keepAwake).toBe(!defaultSettings.keepAwake)
    const save = saveSettings({ appearance: { layout: 'flip' } }).catch(() => undefined)
    // From before that save.
    act(() => settingsTold(defaultSettings))
    expect([store().appearance.layout, store().keepAwake]).toEqual(['flip', defaultSettings.keepAwake])
    await main.answer('disk full')
    await save
    expect(store().appearance.layout).toBe(defaultSettings.appearance.layout)
  })
})

describe('usePresetSetting (Task 4 minor)', () => {
  it('a failed layout save puts back only the layout: a theme picked meanwhile stays', async () => {
    const main = fakeMain()
    const { result } = renderHook(() => usePresetSetting('layout'))
    act(() => result.current[1]('flip'))
    expect(store().appearance.layout).toBe('flip')
    // A theme pick lands in the window while the layout save is out.
    act(() => useUi.getState().setSettings({ ...store(), appearance: { ...store().appearance, themeDark: 'dracula' } }))
    await main.answer('disk full')
    expect(store().appearance).toEqual({ ...defaultAppearance, themeDark: 'dracula' })
  })
})

describe('saveSettings: the window\'s one way to change settings', () => {
  it('two changes of one field that both fail leave what main holds, whichever fails first', async () => {
    const sizeOf = (): number => store().appearance.terminalFontSize
    const main = fakeMain()
    const both = [15, 18].map((terminalFontSize) => saveSettings({ appearance: { terminalFontSize } }).catch(() => undefined))
    expect(sizeOf()).toBe(18)
    await main.answer('disk full')
    expect(sizeOf()).toBe(18)
    await main.answer('disk full')
    await Promise.all(both)
    expect(sizeOf()).toBe(13)
    // The first is saved and the second is not.
    const next = [15, 18].map((terminalFontSize) => saveSettings({ appearance: { terminalFontSize } }).catch(() => undefined))
    await main.answer()
    await main.answer('disk full')
    await Promise.all(next)
    expect([sizeOf(), main.saved().appearance.terminalFontSize]).toEqual([15, 15])
  })
  it('shows the change at once, then takes what main saved', async () => {
    const main = fakeMain({ ...defaultSettings, repos: [{ path: '/real/repo', jiraProjectKeys: [], branchTemplate: '{key}' }] })
    const done = saveSettings({ attribution: 'off' })
    expect(store().attribution).toBe('off')
    await main.answer()
    await expect(done).resolves.toEqual(main.saved())
    expect(store()).toEqual(main.saved())
  })

  it('concurrent patches from two writers both survive, in main and in the window', async () => {
    const main = fakeMain()
    const preset = renderHook(() => usePresetSetting('layout'))
    act(() => preset.result.current[1]('side-by-side'))
    const theme = saveSettings({ appearance: { themeDark: 'dracula' } })
    expect(main.pending()).toBe(2)
    // The layout's answer comes first; it does not know the theme yet, and the window must not drop it meanwhile.
    await main.answer()
    expect(store().appearance).toMatchObject({ layout: 'side-by-side', themeDark: 'dracula' })
    await main.answer()
    await theme
    expect(main.saved().appearance).toEqual({ ...defaultAppearance, layout: 'side-by-side', themeDark: 'dracula' })
    expect(store()).toEqual(main.saved())
  })

  it('a failed write rolls back only its own fields', async () => {
    const main = fakeMain()
    const theme = saveSettings({ appearance: { themeMode: 'dark', themeDark: 'dracula' } }).catch((err: unknown) => err)
    const layout = saveSettings({ appearance: { layout: 'flip' } })
    // A later pick replaces one of the failing save's fields before it fails.
    const mode = saveSettings({ appearance: { themeMode: 'light' } })
    await main.answer('disk full')
    expect(String(await theme)).toContain('disk full')
    // Its other field goes back; the later pick and the other writer's layout stay.
    expect(store().appearance).toEqual({ ...defaultAppearance, layout: 'flip', themeMode: 'light' })
    await main.answer()
    await main.answer()
    await Promise.all([layout, mode])
    expect(store()).toEqual(main.saved())
    expect(main.saved().appearance).toEqual({ ...defaultAppearance, layout: 'flip', themeMode: 'light' })
  })

  it('optimistic: false shows the change only once main has saved it, and a failure leaves the window as it is', async () => {
    const main = fakeMain()
    const theme = saveSettings({ appearance: { themeDark: 'nord' } })
    const repos = saveSettings({ repos: [{ path: '/link/repo', jiraProjectKeys: [], branchTemplate: '{key}' }] }, { optimistic: false }).catch((err: unknown) => err)
    expect(store().repos).toEqual([])
    expect(store().appearance.themeDark).toBe('nord')
    await main.answer()
    await main.answer('disk full')
    await theme
    expect(String(await repos)).toContain('disk full')
    expect(store()).toEqual({ ...defaultSettings, appearance: { ...defaultAppearance, themeDark: 'nord' } })
  })
})
