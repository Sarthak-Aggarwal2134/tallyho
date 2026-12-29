// What the app saw of the demo's tickets: one where Claude says something else, and one with the facts alone.
import type { Saw } from '@shared/saw'
import { DEMO_STORY } from './demoData'
import { DEMO_TESTED, demoLook } from './demoTesting'

/** `pullReadAt`: when the pull request of the story was read last; undefined while nobody has. */
export function demoSaw(ticketId: string, scene: string, now: number, pullReadAt: () => number | undefined = () => undefined): Saw {
  if (ticketId === DEMO_STORY) {
    const at = pullReadAt()
    return { at: now, hasChange: true, commits: 2, uncommitted: at === undefined ? 2 : 0, unpushed: at === undefined ? 2 : 0, ...(at !== undefined && { pull: { name: 'demo/web-shop #57', state: 'open', head: 'shop-214', readAt: at, decision: 'waits', checks: { passed: 6, failed: 0, running: 0 } }, isPullOfNow: true }) }
  }
  if (ticketId !== DEMO_TESTED) return { at: now, hasChange: false }
  return {
    at: now,
    hasChange: true,
    commits: 2,
    uncommitted: 3,
    unpushed: 0,
    pull: { name: 'demo/web-shop #42', state: 'open', head: 'shop-198', readAt: now - 3_600_000 },
    claims: { tests: 'passed', committed: 'yes', pushed: 'yes' },
    tree: demoLook(scene, now).tree!
  }
}
