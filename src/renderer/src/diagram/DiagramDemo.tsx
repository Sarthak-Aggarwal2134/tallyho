// Dev-only page (#/diagram-demo): a nested demo graph through the real pipeline
// (full graph → foldBusy / foldGroups → ELK worker → React Flow), drawn in both directions.
import { useMemo, useState, type JSX } from 'react'
import type { DiagramEdge, DiagramGraph, DiagramNode, Tone } from '@shared/diagram/types'
import { foldBusy, foldGroups } from '@shared/diagram/visible'
import { DiagramCanvas } from './DiagramCanvas'
import './diagramDemo.css'

type Row = [id: string, folder: string | undefined, tone: Tone, file: string]

// Three folders (client has a nested http/), 25 items, and a logger hub with 30 callers in legacy/.
const ROWS: Row[] = [
  ['routes.create_order', 'api', 'impacted', 'api/routes.py:42'],
  ['routes.refund', 'api', 'impacted', 'api/routes.py:88'],
  ['routes.get_order', 'api', 'neutral', 'api/routes.py:17'],
  ['handlers.checkout', 'api', 'impacted', 'api/handlers.py:120'],
  ['middleware.rate_limit', 'api', 'neutral', 'api/middleware.py:9'],
  ['auth.verify_token', 'api', 'neutral', 'api/auth.py:31'],
  ['serializers.OrderOut', 'api', 'neutral', 'api/serializers.py:12'],
  ['session.Session', 'client', 'impacted', 'client/session.py:20'],
  ['retry.with_retry', 'client', 'changed', 'client/retry.py:10'],
  ['retry.backoff', 'client', 'changed', 'client/retry.py:31'],
  ['cache.get', 'client', 'neutral', 'client/cache.py:8'],
  ['config.load', 'client', 'neutral', 'client/config.py:5'],
  ['http.request', 'client/http', 'impacted', 'client/http/request.py:14'],
  ['http.Transport', 'client/http', 'neutral', 'client/http/transport.py:7'],
  ['http.parse_headers', 'client/http', 'neutral', 'client/http/headers.py:3'],
  ['http.Pool', 'client/http', 'neutral', 'client/http/pool.py:11'],
  ['scheduler.tick', 'workers', 'neutral', 'workers/scheduler.py:40'],
  ['jobs.sync_inventory', 'workers', 'running', 'workers/jobs.py:12'],
  ['jobs.retry_failed', 'workers', 'running', 'workers/jobs.py:58'],
  ['jobs.send_receipts', 'workers', 'done', 'workers/jobs.py:77'],
  ['jobs.cleanup', 'workers', 'done', 'workers/jobs.py:96'],
  ['jobs.reindex', 'workers', 'queued', 'workers/jobs.py:110'],
  ['queue.enqueue', 'workers', 'impacted', 'workers/queue.py:22'],
  ['logger.log', undefined, 'neutral', 'shared/logger.py:5']
]

const CALLS: Array<[string, string, number?]> = [
  ['routes.create_order', 'handlers.checkout', 3],
  ['routes.refund', 'handlers.checkout'],
  ['routes.refund', 'auth.verify_token'],
  ['routes.get_order', 'serializers.OrderOut'],
  ['routes.create_order', 'middleware.rate_limit'],
  ['middleware.rate_limit', 'cache.get'],
  ['handlers.checkout', 'auth.verify_token'],
  ['handlers.checkout', 'session.Session'],
  ['session.Session', 'retry.with_retry'],
  ['session.Session', 'config.load'],
  ['cache.get', 'config.load'],
  ['retry.with_retry', 'retry.backoff'],
  ['retry.with_retry', 'http.request', 2],
  ['http.request', 'http.Transport'],
  ['http.request', 'http.parse_headers'],
  ['http.Transport', 'http.Pool'],
  ['scheduler.tick', 'jobs.sync_inventory'],
  ['scheduler.tick', 'jobs.reindex'],
  ['scheduler.tick', 'jobs.send_receipts'],
  ['scheduler.tick', 'jobs.cleanup'],
  ['jobs.sync_inventory', 'session.Session'],
  ['jobs.retry_failed', 'queue.enqueue'],
  ['jobs.send_receipts', 'queue.enqueue'],
  ['queue.enqueue', 'retry.with_retry'],
  ['handlers.checkout', 'logger.log'],
  ['http.request', 'logger.log'],
  ['jobs.sync_inventory', 'logger.log']
]

function fullGraph(extra: number): DiagramGraph {
  const nodes: DiagramNode[] = [
    { id: 'api', kind: 'group', label: 'api', tone: 'neutral' },
    { id: 'client', kind: 'group', label: 'client', tone: 'neutral' },
    { id: 'client/http', parentId: 'client', kind: 'group', label: 'http', tone: 'neutral' },
    { id: 'workers', kind: 'group', label: 'workers', tone: 'neutral' },
    { id: 'legacy', kind: 'group', label: 'legacy', tone: 'neutral' }
  ]
  for (const [id, folder, tone, file] of ROWS) nodes.push({ id, ...(folder ? { parentId: folder } : {}), kind: 'item', label: id, sublabel: file, tone })
  const edges: DiagramEdge[] = CALLS.map(([source, target, count]) => ({ id: `${source}->${target}`, source, target, relation: 'calls', ...(count ? { count } : {}) }))
  // The busy hub: 30 legacy callers fold into one "+30" bubble (and the emptied legacy folder disappears).
  for (let i = 0; i < 30; i++) {
    nodes.push({ id: `legacy.fn${i}`, parentId: 'legacy', kind: 'item', label: `fn${i}`, tone: 'neutral' })
    edges.push({ id: `legacy.fn${i}->logger.log`, source: `legacy.fn${i}`, target: 'logger.log', relation: 'calls' })
  }
  // "Add a caller" grows the structure, to watch the next layout glide into place.
  for (let i = 0; i < extra; i++) {
    nodes.push({ id: `api.new${i}`, parentId: 'api', kind: 'item', label: `routes.new_${i}`, sublabel: 'api/routes.py', tone: 'impacted' })
    edges.push({ id: `api.new${i}->handlers.checkout`, source: `api.new${i}`, target: 'handlers.checkout' })
  }
  return { nodes, edges }
}

const TONE_CYCLE: Tone[] = ['changed', 'impacted', 'running', 'done', 'queued', 'neutral']

export default function DiagramDemo(): JSX.Element {
  const [extra, setExtra] = useState(0)
  const [shift, setShift] = useState(0)
  const [clicked, setClicked] = useState<string | null>(null)
  const graph = useMemo(() => {
    const visible = foldBusy(fullGraph(extra), { maxDegree: 3, keep: new Set() })
    if (shift === 0) return visible
    // "Shuffle tones" changes only tones: the canvas must re-render in place, without a new layout.
    return {
      ...visible,
      nodes: visible.nodes.map((n, i) => (n.kind === 'item' ? { ...n, tone: TONE_CYCLE[(i + shift) % TONE_CYCLE.length] ?? n.tone } : n))
    }
  }, [extra, shift])
  // The top-down view folds client/ into one box: its edges merge and show "×N".
  const folded = useMemo(() => foldGroups(graph, new Set(['client'])), [graph])

  return (
    <div className="diagram-demo">
      <header className="diagram-demo-header">
        <h1 className="dash-title">Diagram kit</h1>
        <ul className="diagram-demo-legend" aria-label="Tones">
          {TONE_CYCLE.map((tone) => (
            <li key={tone} className={`diagram-demo-chip tone-${tone}`}>
              {tone}
            </li>
          ))}
        </ul>
        <span className="muted small" role="status">
          {clicked ?? 'Click a card or a +N bubble'}
        </span>
        <div className="header-actions">
          <button type="button" className="btn btn-small" onClick={() => setShift((s) => s + 1)}>
            Shuffle tones
          </button>
          <button type="button" className="btn btn-small" onClick={() => setExtra((n) => n + 1)}>
            Add a caller
          </button>
        </div>
      </header>
      <section className="diagram-demo-panel diagram-demo-wide">
        <h2 className="section-title">Left to right · Graph tab</h2>
        <div className="diagram-demo-canvas">
          <DiagramCanvas
            graph={graph}
            direction="RIGHT"
            onNodeClick={(id) => setClicked(`Clicked ${id}`)}
            onMoreClick={(id) => setClicked(`Clicked bubble ${id}`)}
          />
        </div>
      </section>
      <section className="diagram-demo-panel">
        <h2 className="section-title">Top down · Agents tab · client/ folded</h2>
        <div className="diagram-demo-canvas">
          <DiagramCanvas
            graph={folded}
            direction="DOWN"
            onNodeClick={(id) => setClicked(`Clicked ${id}`)}
            onMoreClick={(id) => setClicked(`Clicked bubble ${id}`)}
          />
        </div>
      </section>
    </div>
  )
}
