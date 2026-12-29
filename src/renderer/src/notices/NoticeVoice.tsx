import { noticeStore } from './noticeStore'

/** Says each notice to a screen reader when it shows. Always there, or what comes into it would not be heard. */
export function NoticeVoice() {
  const said = noticeStore((s) => s.said)
  return (
    <div className="notice-voice sr-only" role="status" aria-live="polite" aria-atomic="false">
      {said.map((line) => (
        <p key={line.id}>{line.text}</p>
      ))}
    </div>
  )
}
