import { useId } from 'react'

const FIFTH = 'M226 622L798 402'

/** A tally of five in the colour of the words beside it, drawn as in resources/icon.svg. It says no more than the name, so a screen reader hears nothing of it. */
function Mark() {
  // A mask of its own for each: a second mark would look for that of the first, which can be hidden.
  const cut = useId()
  return (
    <svg className="app-mark" viewBox="182 182 660 660" fill="none" stroke="currentColor" strokeWidth={62} strokeLinecap="round" aria-hidden="true" focusable="false">
      <mask id={cut} maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024">
        <rect width="1024" height="1024" fill="white" stroke="none" />
        <path d={FIFTH} stroke="black" strokeWidth={114} />
      </mask>
      <path mask={`url(#${cut})`} d="M338 326V698M454 326V698M570 326V698M686 326V698" />
      <path d={FIFTH} />
    </svg>
  )
}

/** The app's name with its mark: in the phone's header, in About and on the first page of the tour. */
export function Wordmark() {
  return (
    <span className="app-name">
      <Mark />
      Tallyho
    </span>
  )
}
