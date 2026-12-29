/** News that was not looked at yet; a question has the colour of "Needs you". `tooltip`: where the dot has to say more than that. */
export const UnreadDot = ({ needsYou, tooltip }: { needsYou: boolean; tooltip?: string }) => (
  <span className={`unread-dot${needsYou ? ' is-needs-you' : ''}`} role="img" aria-label={tooltip ?? 'Unread'} title={tooltip} />
)
