// Fonts for tests in jsdom, which has neither files of fonts nor a canvas to measure with. Each family has a width for each character, as
// a share of its size: one for all, or a list. Like a browser, it draws a name that it does not know in the next one of the list.
import { vi } from 'vitest'

type Widths = number | { [char: string]: number; other: number }
const GENERIC: Record<string, Widths> = { monospace: 0.6, serif: { i: 0.3, l: 0.3, W: 0.95, m: 0.8, other: 0.5 }, 'sans-serif': { i: 0.25, l: 0.25, W: 0.9, m: 0.85, other: 0.55 } }

/** Stands in for the canvas. `fonts` can be changed while a test runs. */
export function stubCanvas(fonts: Record<string, Widths>): void {
  class FakeCanvas {
    getContext(): object {
      const ctx = {
        font: '',
        measureText(text: string): { width: number } {
          const [, size, families] = /^([\d.]+)px (.+)$/.exec(ctx.font)!
          const known = { ...GENERIC, ...fonts }
          const widths = families!.split(',').map((f) => known[f.trim().replaceAll(/["']/g, '')]).find((w) => w !== undefined) ?? 0.5
          return { width: [...text].reduce((sum, c) => sum + Number(size) * (typeof widths === 'number' ? widths : (widths[c] ?? widths.other)), 0) }
        }
      }
      return ctx
    }
  }
  vi.stubGlobal('OffscreenCanvas', FakeCanvas)
}

/** Stands in for `document.fonts`: each load waits until `settle` says what came of it. */
export function stubFontFiles(): { asked: string[]; settle(name: string, ok: boolean): Promise<void> } {
  const waiting: Array<{ font: string; done(found: object[]): void; fail(err: Error): void }> = []
  const asked: string[] = []
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: {
      load: (font: string) => {
        asked.push(font)
        return new Promise((done, fail) => waiting.push({ font, done, fail }))
      }
    }
  })
  return {
    asked,
    settle: async (name, ok) => {
      for (const w of waiting.filter((x) => x.font.includes(`"${name}"`))) {
        if (ok) w.done([{}])
        else w.fail(new Error('NetworkError'))
      }
      await Promise.resolve()
    }
  }
}
export const unstubFontFiles = (): void => void Reflect.deleteProperty(document, 'fonts')
