import { useEffect, useId, useState } from 'react'
import type { AppSum, AppUsage } from '@shared/appUsage'
import { getApi } from '../api'
import { APP_ITSELF, APP_NOTE, APP_NOTHING, dollarWords, KIND_NAME, runWords, sinceWords, tokenWords } from './usageWords'

function Sum({ sum }: { sum: AppSum }) {
  const dollars = dollarWords(sum)
  if (sum.runs === 0) return <span className="usage-none">none</span>
  return (
    <>
      <b>{tokenWords(sum.tokens)}</b>
      {dollars !== undefined && <span>{dollars}</span>}
      <span>{runWords(sum.runs)}</span>
    </>
  )
}

/** What the app's own runs of Claude Code took. It is read when the card is opened. */
export function AppUsagePart() {
  const id = useId()
  const [all, setAll] = useState<AppUsage>()
  useEffect(() => {
    let isGone = false
    getApi()
      .usage.ofApp()
      .then((u) => isGone || setAll(u))
      .catch(() => undefined)
    return () => void (isGone = true)
  }, [])
  if (!all) return null
  return (
    <section className="usage-part usage-app" aria-labelledby={id}>
      <div className="usage-head">
        <h3 id={id}>{APP_ITSELF}</h3>
      </div>
      {all.week.runs === 0 ? (
        <p className="usage-note">{APP_NOTHING}</p>
      ) : (
        <>
          <dl>
            {(['today', 'week'] as const).map((when) => (
              <div key={when}>
                <dt>{when === 'today' ? 'Today' : 'Last 7 days'}</dt>
                <dd>
                  <Sum sum={all[when]} />
                </dd>
              </div>
            ))}
          </dl>
          <details>
            <summary>By what it was for</summary>
            <table>
              <thead>
                <tr>
                  <td />
                  <th scope="col">Today</th>
                  <th scope="col">Last 7 days</th>
                </tr>
              </thead>
              {all.kinds.map(({ kind, today, week }) => (
                <tbody key={kind}>
                  <tr>
                    <th scope="rowgroup" colSpan={3}>
                      {KIND_NAME[kind]}
                    </th>
                  </tr>
                  <tr>
                    <td />
                    <td>
                      <Sum sum={today} />
                    </td>
                    <td>
                      <Sum sum={week} />
                    </td>
                  </tr>
                </tbody>
              ))}
            </table>
          </details>
          {all.since !== undefined && <p className="usage-note">{sinceWords(all.since)}</p>}
        </>
      )}
      <p className="usage-note">{APP_NOTE}</p>
    </section>
  )
}
