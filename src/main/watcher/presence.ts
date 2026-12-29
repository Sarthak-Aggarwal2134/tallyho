import { net, powerMonitor } from 'electron'

export interface Presence {
  isOnline(): boolean
  idleState(thresholdSec: number): 'active' | 'idle' | 'locked' | 'unknown'
  /** Calls `cb` when the computer wakes or the screen unlocks. Returns an unsubscribe function. */
  onResume(cb: () => void): () => void
}

export function electronPresence(): Presence {
  return {
    isOnline: () => net.isOnline(),
    idleState: (thresholdSec) => powerMonitor.getSystemIdleState(thresholdSec),
    onResume(cb) {
      powerMonitor.on('resume', cb)
      powerMonitor.on('unlock-screen', cb)
      return () => {
        powerMonitor.removeListener('resume', cb)
        powerMonitor.removeListener('unlock-screen', cb)
      }
    }
  }
}
