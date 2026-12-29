/// <reference types="node" />
// The app's mark stands beside its name, in three places and nowhere else.
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApi } from '../../src/renderer/src/api'
import { Tour } from '../../src/renderer/src/onboarding/Tour'
import { WAY } from '../../src/renderer/src/onboarding/way'
import { tourStore, type Walk } from '../../src/renderer/src/onboarding/useTour'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { AboutSection } from '../../src/renderer/src/settings/AboutSection'
import { Wordmark } from '../../src/renderer/src/shell/Wordmark'
import { TitleBar } from '../../src/renderer/src/shell/TitleBar'
import { useUi } from '../../src/renderer/src/store'

const SRC = resolve(process.cwd(), 'src/renderer/src')
const marks = (): SVGSVGElement[] => [...document.querySelectorAll<SVGSVGElement>('.app-mark')]

beforeEach(() => {
  useUi.setState(useUi.getInitialState(), true)
  setApi(createPreviewApi())
})
afterEach(() => {
  act(() => tourStore.setState(tourStore.getInitialState(), true))
  cleanup()
})

describe('the mark', () => {
  it('has the colour of the words beside it, and a screen reader hears the name alone', () => {
    const { container } = render(<Wordmark />)
    expect(container.textContent).toBe('Tallyho')
    const [mark] = marks()
    expect(mark?.getAttribute('aria-hidden')).toBe('true')
    expect(mark?.getAttribute('stroke')).toBe('currentColor')
    expect(mark?.outerHTML).not.toMatch(/#[0-9a-f]{3,8}"/i)
  })

  it('is cut by a mask of its own: one that is hidden would take the strokes of the other with it', () => {
    render(
      <>
        <Wordmark />
        <Wordmark />
      </>
    )
    const ids = marks().map((m) => m.querySelector('mask')?.id)
    expect(new Set(ids).size).toBe(2)
    for (const [i, m] of marks().entries()) expect(m.querySelector('[mask]')?.getAttribute('mask')).toBe(`url(#${ids[i]})`)
  })

  it('is drawn as in the icon', () => {
    render(<Wordmark />)
    const icon = readFileSync(resolve(process.cwd(), 'resources/icon.svg'), 'utf8')
    for (const p of marks()[0]!.querySelectorAll('path')) for (const line of p.getAttribute('d')!.match(/M[^M]+/g)!) expect(icon, line).toContain(`"${line}"`)
  })
})

describe('the name with its mark', () => {
  it("stands in the phone's header, and in no bar of a wide window", () => {
    const { rerender } = render(<TitleBar phone onNew={() => undefined} />)
    expect(document.querySelector('.titlebar .app-name')?.textContent).toBe('Tallyho')
    expect(marks()).toHaveLength(1)
    rerender(<TitleBar phone={false} onNew={() => undefined} />)
    expect(marks()).toHaveLength(0)
  })

  it('stands in About', () => {
    render(<AboutSection info={null} />)
    expect(marks()).toHaveLength(1)
    expect(marks()[0]!.closest('section')?.getAttribute('aria-labelledby')).toBe('settings-about')
  })

  it('stands on the first page of the tour, not on the next, nor when the guide shows that one feature', () => {
    render(<Tour />)
    const show = (walk: Walk, step: number): void => act(() => tourStore.setState({ open: true, walk, steps: walk === 'tour' ? WAY : WAY.slice(0, 1), step }))
    show('tour', 0)
    expect(screen.getByRole('dialog').querySelector('.app-name')?.textContent).toBe('Tallyho')
    show('tour', 1)
    expect(marks()).toHaveLength(0)
    show('one', 0)
    expect(marks()).toHaveLength(0)
  })

  it('and nowhere else', () => {
    const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx') && readFileSync(resolve(SRC, f), 'utf8').includes('<Wordmark'))
    expect(files.sort()).toEqual(['onboarding/Tour.tsx', 'settings/AboutSection.tsx', 'shell/TitleBar.tsx'])
  })
})
