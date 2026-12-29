import type { TdApi } from '@shared/ipc'

declare global {
  interface Window {
    /** Exposed by the sandboxed preload; the only way the renderer talks to the main process. */
    td: TdApi
  }
}
