// A small sign for what is there and was not tried with the real thing yet. It stands beside a name and is no part of it.
export const TEAMS_IS_BETA = 'Beta: not yet tried with a real Teams account'

export function BetaTag({ why = TEAMS_IS_BETA }: { why?: string }) {
  return (
    <span className="beta-tag" title={why}>
      Beta
    </span>
  )
}
