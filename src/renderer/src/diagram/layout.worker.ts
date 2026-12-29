// Layout worker: `{ id, graph, direction, preset? }` in, `{ id, boxes }` or `{ id, error }` out.
import ELK from 'elkjs/lib/elk.bundled.js'
import { layoutGraph, type LayoutRequest, type LayoutResponse } from './elkGraph'

// The renderer's TS config uses the DOM lib, not WebWorker; this is the slice of the worker scope we use.
interface WorkerScope {
  onmessage: ((e: MessageEvent<LayoutRequest>) => void) | null
  postMessage(message: LayoutResponse): void
}
const scope = self as unknown as WorkerScope
const elk = new ELK()

// Loading elk.bundled.js inside a worker installs ELK's own `self.onmessage`; assigning replaces it,
// so ELK's dispatcher never sees our messages.
scope.onmessage = (e) => {
  const { id, graph, direction, preset } = e.data
  layoutGraph(elk, graph, direction, preset).then(
    (boxes) => scope.postMessage({ id, boxes }),
    (err: unknown) => scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) })
  )
}
