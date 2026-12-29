// Stand-in for `codex app-server`, written after its documents: JSON lines without "jsonrpc", nothing answered before `initialize`, and news
// that nobody asked for. FAKE_CODEX is a JSON file: `limits` or `error` is the answer to account/rateLimits/read, `hangs` gives none, `quits`
// ends at once, `refuses` SIGTERM. What it was asked, its arguments, its folder and its process ids are written beside it.
import { spawn } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const file = process.env.FAKE_CODEX
const s = JSON.parse(readFileSync(file, 'utf8'))
const log = (o) => appendFileSync(`${file}.log`, `${JSON.stringify(o)}\n`)
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
const child = spawn(process.execPath, ['-e', `${s.refuses ? "process.on('SIGTERM', () => undefined);" : ''}setTimeout(() => undefined, 60000)`], { stdio: 'ignore' })
if (s.refuses) process.on('SIGTERM', () => undefined)
log({ argv: process.argv.slice(2), cwd: process.cwd(), pids: [process.pid, child.pid] })
if (s.quits) process.exit(1)

let isInitialized = false
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line)
  log({ asked: m })
  if (m.method === 'initialize') {
    out({ id: m.id, result: { userAgent: 'codex/0.0.0', codexHome: '/invented', platformFamily: 'unix', platformOs: 'macos' } })
  } else if (m.method === 'initialized') {
    isInitialized = true
    out({ method: 'account/updated', params: { authMode: 'chatgpt', planType: 'plus' } })
    // A question of its own, with a number that the app has used too.
    out({ method: 'currentTime/read', id: 2, params: {} })
    process.stdout.write('no json\n')
  } else if (!isInitialized) out({ id: m.id, error: { code: -32600, message: 'Not initialized' } })
  else if (m.method === 'account/rateLimits/read' && !s.hangs) {
    // In two pieces, as a pipe may give them.
    const text = `${JSON.stringify({ id: m.id, ...(s.error ? { error: s.error } : { result: s.limits }) })}\n`
    process.stdout.write(text.slice(0, 20))
    setTimeout(() => process.stdout.write(text.slice(20)), 20)
  }
})
