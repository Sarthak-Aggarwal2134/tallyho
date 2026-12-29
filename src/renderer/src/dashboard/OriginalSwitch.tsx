import { useUi } from '../store'

/** Whether the messages of this ticket are shown as the app saved them, with Slack's ids and marks. Off at first, and for this one ticket. */
export const useOriginal = (ticketId: string): boolean => useUi((s) => s.originalId === ticketId)

/** At the head of a conversation: each message as the app saved it, or made easy to read. */
export function OriginalSwitch({ ticketId }: { ticketId: string }) {
  const isOn = useOriginal(ticketId)
  return (
    <button type="button" className="switch is-small" role="switch" data-tour="original" aria-checked={isOn} title="Each message as the app saved it, with its ids and marks" onClick={() => useUi.getState().setOriginal(isOn ? null : ticketId)}>
      <span className="switch-track" aria-hidden="true">
        <span className="switch-thumb" />
      </span>
      Original
    </button>
  )
}
