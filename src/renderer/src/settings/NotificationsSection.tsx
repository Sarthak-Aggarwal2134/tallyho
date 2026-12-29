// Settings → Notifications (spec §5.8): what glows here or gets a banner of the system, and the Dock badge. New Slack messages have no switch of their own.
import type { NotificationSettings } from '@shared/settings'
import { useWhatIsRead } from '../watcher/whatIsRead'
import { CheckField } from './fields'
import type { SettingsForm } from './settingsForm'

const TOGGLES: Array<{ key: keyof NotificationSettings; label: string }> = [
  { key: 'needsYou', label: 'Alert when a ticket needs me' },
  { key: 'finished', label: 'Alert when Claude finishes' },
  { key: 'sound', label: 'Play a sound' },
  { key: 'dockBadge', label: 'Show the Dock badge' }
]

export function NotificationsSection({ form, change }: { form: SettingsForm; change(patch: Partial<SettingsForm>): void }) {
  const { hasTeams } = useWhatIsRead()
  const messages = hasTeams ? 'Slack and Teams messages' : 'Slack messages'
  return (
    <section className="settings-section" aria-labelledby="settings-notifications">
      <h2 id="settings-notifications">Notifications</h2>
      <p className="muted small">
        While this window is in front, the ticket glows here and there is no system notification. When the app is behind other windows or hidden, or the screen is locked, you get one at once. What follows within 5 seconds, or within a minute for new {messages}, is combined into one. New {messages} always alert while the watcher is on. New Jira tickets are added without a notice.
      </p>
      <div className="form settings-form">
        {TOGGLES.map(({ key, label }) => (
          <CheckField
            key={key}
            place={{ field: 'notifications', part: key }}
            label={label}
            checked={form.notifications[key]}
            onCheck={(isOn) => change({ notifications: { ...form.notifications, [key]: isOn } })}
          />
        ))}
      </div>
    </section>
  )
}
