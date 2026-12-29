import type { ReactNode } from 'react'
import type { StepState } from '@shared/testing/judge'

const SIGNS: Record<StepState, ReactNode> = {
  waiting: null,
  asks: <path d="M12 5.5v8M12 18h.01" />,
  running: <path d="M7 12h.01M12 12h.01M17 12h.01" />,
  passed: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  failed: <path d="M7 7l10 10M17 7 7 17" />,
  old: <path d="M12 7v5l3 2M4.5 9A8 8 0 1 1 4 12.5M4 5v4h4" />,
  hand: <path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11V4.8a1.5 1.5 0 0 1 3 0V11V6.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-.5a6 6 0 0 1-4.6-2.2L4.4 14.6a1.5 1.5 0 0 1 2.3-1.9L8 14" />,
  ticked: <path d="m4 12.5 3.5 3.5L14 9M20.2 8a2.2 2.2 0 1 1-4.4 0a2.2 2.2 0 1 1 4.4 0M14.8 18a3.2 4 0 0 1 6.4 0" />,
  unclear: <path d="M9 9.2a3 3 0 1 1 4.3 2.7c-.9.5-1.3 1-1.3 2.1M12 17.5h.01" />,
  looking: <path d="M16 16l3.5 3.5M17.5 11a6.5 6.5 0 1 1-13 0a6.5 6.5 0 1 1 13 0" />
}

/** The round node of a step: ring, sign and colour say the same. Whoever shows it says the state in words too. */
export function TestNode({ state, isSmall = false }: { state: StepState; isSmall?: boolean }) {
  return (
    <span className={`test-node is-${state}${isSmall ? ' is-small' : ''}`} aria-hidden="true">
      <span className="test-ring" />
      {state === 'running' && <span className="test-arc" />}
      <svg viewBox="0 0 24 24">{SIGNS[state]}</svg>
    </span>
  )
}
