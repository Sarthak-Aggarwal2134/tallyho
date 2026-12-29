import { isOld, levelOf, nearestWindow, percentLeft, type Provider, type ProviderUsage } from '@shared/usage'

/** One simple sign for each provider, so that they are told apart without a colour. Drawn here: none is a company's own mark. */
const SIGNS: Record<Provider, string> = {
  // A burst, a prompt, a peak.
  claude: 'M12 7.6v8.8M7.6 12h8.8M8.9 8.9l6.2 6.2M15.1 8.9l-6.2 6.2',
  codex: 'M8.4 8.9l3 3.1-3 3.1M12.9 15.3h3.2',
  google: 'M8 15.4l4-7 4 7'
}

export function ProviderSign({ provider, size = 18 }: { provider: Provider; size?: number }) {
  return (
    <svg className="usage-sign" width={size} height={size} viewBox="6 6 12 12" aria-hidden="true">
      <path d={SIGNS[provider]} />
    </svg>
  )
}

/**
 * How much is left of the limit that is nearest to its end. Quiet while there is plenty; from 20 % on the number stands below it, so that
 * the colour is never alone. Without a number that counts now it is a ring of dots. Of a provider that takes no more work it is empty, with a
 * mark instead of a number, as what is left of its limits does not matter then.
 */
export function UsageRing({ usage, now }: { usage: ProviderUsage; now: number }) {
  const { stopped } = usage
  const w = stopped ? undefined : nearestWindow(usage, now)
  const level = stopped ? 'stopped' : w === undefined ? 'unknown' : levelOf(w.left)
  const read = stopped ?? w
  const percent = w === undefined ? 0 : percentLeft(w.left)
  return (
    <span className={`usage-ring is-${level}${read && isOld(read, now) ? ' is-old' : ''}`} data-provider={usage.provider} aria-hidden="true">
      <svg width="26" height="26" viewBox="0 0 24 24">
        <circle className="usage-track" cx="12" cy="12" r="10" />
        {percent > 0 && <circle className="usage-arc" cx="12" cy="12" r="10" pathLength={100} strokeDasharray={`${percent} 100`} transform="rotate(-90 12 12)" />}
        <path className="usage-sign" d={SIGNS[usage.provider]} />
      </svg>
      {(level === 'low' || level === 'nearly-out') && <span className="usage-number">{percent}%</span>}
      {stopped && <span className="usage-number">!</span>}
    </span>
  )
}
