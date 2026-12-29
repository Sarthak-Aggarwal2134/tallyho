import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { defaultSettings } from '@shared/settings'
import { NotificationsSection } from '../../src/renderer/src/settings/NotificationsSection'
import { formPatch, toForm } from '../../src/renderer/src/settings/settingsForm'

describe('Settings → Notifications', () => {
  it('shows the four toggles with their defaults and reports a change', () => {
    const change = vi.fn()
    render(<NotificationsSection form={toForm(defaultSettings)} change={change} />)
    expect((screen.getByLabelText('Alert when a ticket needs me') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('Alert when Claude finishes') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('Play a sound') as HTMLInputElement).checked).toBe(false)
    expect((screen.getByLabelText('Show the Dock badge') as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByLabelText('Play a sound'))
    expect(change).toHaveBeenCalledWith({ notifications: { needsYou: true, finished: true, sound: true, dockBadge: true } })
  })

  it('says when a banner is used, and promises none for new Jira tickets', () => {
    const text = render(<NotificationsSection form={toForm(defaultSettings)} change={vi.fn()} />).container.textContent
    expect(text).toContain('While this window is in front, the ticket glows here and there is no system notification.')
    expect(text).toContain('When the app is behind other windows or hidden, or the screen is locked, you get one at once.')
    expect(text).toContain('What follows within 5 seconds, or within a minute for new Slack messages, is combined into one.')
    expect(text).toContain('New Jira tickets are added without a notice.')
    expect(text).not.toContain('Slack and Jira')
  })

  it('the form round-trips the notification settings', () => {
    const form = { ...toForm(defaultSettings), notifications: { needsYou: false, finished: true, sound: true, dockBadge: false } }
    // Only the two that changed are sent.
    expect(formPatch(defaultSettings, form)).toEqual({ notifications: { needsYou: false, sound: true, dockBadge: false } })
  })
})
