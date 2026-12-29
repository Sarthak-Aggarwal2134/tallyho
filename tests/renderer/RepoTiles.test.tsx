import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings } from '@shared/settings'
import { RepoTiles } from '../../src/renderer/src/tickets/RepoTiles'
import { useUi } from '../../src/renderer/src/store'
import { repoTintIndex } from '../../src/renderer/src/util/repoTint'
import { mouse } from './input'

afterEach(cleanup)

describe('repo tiles (Ruling P11)', () => {
  it('each tile wears the tint its path hashes to', () => {
    const repos = ['/work/payments-api', '/work/web-app', '/work/docs'].map((path) => ({ path, jiraProjectKeys: [], branchTemplate: '{key}-{title}' }))
    useUi.setState({ settings: { ...defaultSettings, repos } })
    const { container } = render(<RepoTiles />)
    const avatars = [...container.querySelectorAll<HTMLElement>('.repo-avatar')]
    expect(avatars.map((a) => a.style.getPropertyValue('--tint'))).toEqual(repos.map((r) => `var(--repo-tint-${repoTintIndex(r.path)})`))
    expect(avatars.map((a) => a.style.getPropertyValue('--tint-ink'))).toEqual(repos.map((r) => `var(--repo-tint-ink-${repoTintIndex(r.path)})`))
  })

  it('the menu of the rest closes when the keyboard leaves it, but not when another window comes to the front', () => {
    const repos = ['/r/a', '/r/b', '/r/c', '/r/d', '/r/e'].map((path) => ({ path, jiraProjectKeys: [], branchTemplate: '{key}' }))
    useUi.setState({ settings: { ...defaultSettings, repos } })
    const { container } = render(
      <>
        <RepoTiles />
        <button type="button">Elsewhere</button>
      </>
    )
    const more = container.querySelector<HTMLElement>('.repo-tile.is-more')!
    const menu = (): Element | null => container.querySelector('[role="menu"]')
    const elsewhere = [...container.querySelectorAll('button')].at(-1)!
    mouse(more)
    expect(menu()?.contains(document.activeElement)).toBe(true)
    // From one entry to the next, and to its own tile.
    act(() => menu()!.querySelectorAll<HTMLElement>('button')[1]!.focus())
    act(() => more.focus())
    expect(menu()).not.toBeNull()
    act(() => elsewhere.focus())
    expect(menu()).toBeNull()
    mouse(more)
    const front = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    act(() => (document.activeElement as HTMLElement).blur())
    expect(menu()).not.toBeNull()
    front.mockRestore()
    // The tile itself still closes it.
    mouse(more)
    expect(menu()).toBeNull()
  })
})
