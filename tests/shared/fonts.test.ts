import { describe, expect, it } from 'vitest'
import { codeFontStack, FONT_NAME_PATTERN, textFontStack } from '@shared/fonts'
import { defaultAppearance, defaultSettings, settingsSchema } from '@shared/settings'
import { applySettingsPatch, settingsPatchSchema } from '@shared/settingsPatch'

const BAD_NAMES = ['a"b', "a'b", 'a;b', 'a\nb', 'Menlo\n', 'a,b', 'a\\b', 'a{b}', 'a(b)', 'a/b', ' Menlo', 'Menlo ', '', ' ', 'x'.repeat(81)]
const GOOD_NAMES = ['JetBrains Mono', 'MesloLGS NF', 'SF Mono', 'M+ 1m', 'Source_Code-Pro 2.0', 'Ubuntu Mono', 'Größe', 'ヒラギノ角ゴ', 'x', 'x'.repeat(80)]

describe('the name of a font', () => {
  it('has letters, digits, spaces and . _ - + alone, at most 80', () => {
    for (const name of GOOD_NAMES) expect(FONT_NAME_PATTERN.test(name), name).toBe(true)
    for (const name of BAD_NAMES) expect(FONT_NAME_PATTERN.test(name), JSON.stringify(name)).toBe(false)
  })
  it('stands in quotes in CSS, with Menlo or the font of the system behind it', () => {
    expect(codeFontStack('Fira Code')).toBe('"Fira Code", Menlo, Consolas, monospace')
    expect(codeFontStack('Menlo')).toBe('Menlo, Consolas, monospace')
    expect(textFontStack('System')).toBe("system-ui, -apple-system, 'Segoe UI', sans-serif")
    expect(textFontStack('Inter')).toBe(`"Inter", ${textFontStack('System')}`)
  })
})

describe('the fonts in the settings', () => {
  it('a file from before them gets JetBrains Mono, the font of the system and 13 px', () => {
    const { appearance } = settingsSchema.parse({ appearance: { layout: 'flip' } })
    expect(appearance).toEqual({ ...defaultAppearance, layout: 'flip' })
    expect(appearance).toMatchObject({ codeFont: 'JetBrains Mono', textFont: 'System', terminalFontSize: 13 })
  })
  it('keeps the name of a font that is not shipped', () => {
    const fonts = { codeFont: 'MesloLGS NF', textFont: 'Avenir Next', terminalFontSize: 18 }
    expect(settingsSchema.parse({ appearance: fonts }).appearance).toMatchObject(fonts)
  })
  it('a bad value falls back by itself and leaves the others', () => {
    for (const bad of [...BAD_NAMES, 7, null])
      expect(settingsSchema.parse({ appearance: { codeFont: bad, textFont: 'Inter', terminalFontSize: 15, themeDark: 'nord' } }).appearance, JSON.stringify(bad)).toEqual({
        ...defaultAppearance,
        textFont: 'Inter',
        terminalFontSize: 15,
        themeDark: 'nord'
      })
    for (const bad of [10, 19, 13.5, '13', null, Number.NaN])
      expect(settingsSchema.parse({ appearance: { codeFont: 'Menlo', terminalFontSize: bad } }).appearance, String(bad)).toEqual({ ...defaultAppearance, codeFont: 'Menlo' })
  })
  it('a patch with a bad one is refused, and a good one changes only what it names', () => {
    for (const bad of BAD_NAMES)
      for (const key of ['codeFont', 'textFont']) expect(settingsPatchSchema.safeParse({ appearance: { [key]: bad } }).success, `${key} ${JSON.stringify(bad)}`).toBe(false)
    for (const bad of [10, 19, 13.5, '13']) expect(settingsPatchSchema.safeParse({ appearance: { terminalFontSize: bad } }).success, String(bad)).toBe(false)
    const patch = { appearance: { codeFont: 'Fira Code', textFont: 'Geist', terminalFontSize: 11 } }
    expect(settingsPatchSchema.parse(patch)).toEqual(patch)
    expect(applySettingsPatch(defaultSettings, { appearance: { codeFont: 'Fira Code' } }).appearance).toEqual({ ...defaultAppearance, codeFont: 'Fira Code' })
  })
})
