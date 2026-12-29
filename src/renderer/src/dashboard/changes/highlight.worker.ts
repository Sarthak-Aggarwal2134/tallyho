// `{ id, ...request }` in, `{ id, tokens }` or `{ id, error }` out.
import type { HunkTokens } from 'react-diff-view'
import { tokensOf, type TokenRequest } from './tokens'

export type HighlightRequest = TokenRequest & { id: number }
export type HighlightResponse = { id: number; tokens: HunkTokens } | { id: number; error: string }

// The renderer's TS config uses the DOM lib, not WebWorker; this is the slice of the worker scope we use.
interface WorkerScope {
  onmessage: ((e: MessageEvent<HighlightRequest>) => void) | null
  postMessage(message: HighlightResponse): void
}
const scope = self as unknown as WorkerScope
scope.onmessage = ({ data: { id, ...request } }) => {
  try {
    scope.postMessage({ id, tokens: tokensOf(request) })
  } catch (err) {
    scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) })
  }
}
