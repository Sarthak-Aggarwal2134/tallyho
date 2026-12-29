// The small sign on a row of the list: this ticket and another one change the same file.
import type { JSX } from 'react'
import { Icon } from '../shell/Icon'
import { useSame } from './sameStore'

const LIST = new Intl.ListFormat('en-GB')

export function SameSign({ ticketId }: { ticketId: string }): JSX.Element | null {
  const others = useSame(ticketId)
  if (others.length === 0) return null
  const words = `Changes a file that ${LIST.format(others.map((o) => o.key))} ${others.length === 1 ? 'changes' : 'change'} too`
  return (
    <span className="row-same" role="img" aria-label={words} title={words}>
      <Icon name="files" size={11} />
    </span>
  )
}
