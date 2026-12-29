import type { JSX } from 'react'

/** Whose word it is, where the lines beside it are git's. */
export const By = ({ who = 'Claude' }: { who?: string }): JSX.Element => <span className="tale-by">{who}</span>
/** The name of a lane, with whose word it is: that stands there in every room. */
export const LaneName = ({ side }: { side: 'before' | 'now' }): JSX.Element => (
  <span className="fork-side">
    {side === 'before' ? 'Before' : 'Now'}
    {side === 'now' && (
      <>
        {' '}
        <By />
      </>
    )}
  </span>
)
/** Of what to know before one changes it. */
export const byOf = (by: 'author' | 'code' | undefined): string => (by === 'author' ? "author's note" : by === 'code' ? 'in the code' : 'Claude')
