// Stand-in for a side conversation: `claude -p --resume … --input-format stream-json` that stays open and answers one message after the
// other, until its stdin ends. What a message says decides what it does; the message is the last line.
//   bytes            the answer in pieces of one byte
//   die              half an answer, then the process is gone (exit 3, with words on stderr)
//   gone             no answer: the conversation is not there (as Claude Code says it), exit 1
//   silent           never answers
//   endless          a word every 20 ms, without end
//   child            starts a process of its own, writes its pid to FAKE_SIDE_DIR/child, and never answers
//   leaves one       starts a process in a session of its own that holds its pipes (pid in FAKE_SIDE_DIR/child), and exits
//   deaf             never answers, and goes on when its stdin ends
//   server           its first line has an MCP server
//   goes on          an answer, and then a turn that nobody asked for
//   something else first   such a turn before the answer
//   call home        tries what a session of the app may do, with the token that it has: a hook and the app's tools on FAKE_SIDE_PORT. With a
//                    file for --mcp-config that is the token in it, and it asks the code index too
// The first line of an answer and its last name the question, by the uuid that came with it. A turn that nobody asked for names none.
// It writes each start (argv, cwd, names of the environment, pid) to FAKE_SIDE_DIR/starts.jsonl and each message to messages.jsonl.
import { spawn } from 'node:child_process'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const env = process.env
const note = (file, o) => appendFileSync(join(env.FAKE_SIDE_DIR, file), `${JSON.stringify(o)}\n`)
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const PANEL = '<panel>{"next":["Why three?"],"forMain":"Set it to three."}</panel>'

note('starts.jsonl', { argv: process.argv.slice(2), cwd: process.cwd(), env: Object.keys(env), pid: process.pid })

const event = (e) => ({ type: 'stream_event', parent_tool_use_id: null, event: e })
let n = 0
let isDeaf = false
/** Of the question that is answered. */
let uuid
const named = (o) => (uuid === undefined ? o : { ...o, user_message_uuid: uuid, user_message_uuids: [uuid] })
/** The server that it was started with, as Claude Code would name it and its one tool. */
const at = process.argv.indexOf('--mcp-config')
const lent = at < 0 ? undefined : Object.entries(JSON.parse(readFileSync(process.argv[at + 1], 'utf8')).mcpServers)[0]
const OWN = lent ? [{ name: lent[0], status: 'connected' }] : []
const INIT = { type: 'system', subtype: 'init', tools: ['Read', 'Grep', 'Glob', ...(lent ? [`mcp__${lent[0]}__code`] : [])], mcp_servers: OWN }

async function answer(words) {
  const id = `msg_${n}`
  out(named(event({ type: 'message_start', message: { id } })))
  for (const piece of words.match(/[\s\S]{1,7}/g)) out(event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } }))
  out({ type: 'assistant', parent_tool_use_id: null, message: { id, content: [{ type: 'text', text: words }] } })
  out(named({ type: 'result', subtype: 'success', is_error: false, result: words, total_cost_usd: 9, modelUsage: { fake: { costUSD: 0.01 * n, inputTokens: 10 * n } } }))
}

async function ofItsOwn() {
  const its = uuid
  uuid = undefined
  out(INIT)
  await answer('The build has ended.')
  uuid = its
}

async function callHome() {
  const headers = { Authorization: lent ? lent[1].headers.Authorization : `Bearer ${env.TD_TOKEN ?? ''}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
  const post = async (path, body) => (await fetch(`http://127.0.0.1:${env.FAKE_SIDE_PORT}${path}`, { method: 'POST', headers, body: JSON.stringify(body) })).status
  const hook = await post('/hook/Stop', { hook_event_name: 'Stop', session_id: '11111111-1111-4111-8111-111111111111' })
  const tool = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'update_summary', arguments: { what: { short: 'x' } } } })
  if (!lent) return `hook ${hook}, tool ${tool}`
  const called = async (name, args) => {
    const res = await fetch(lent[1].url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
    const said = /^data: (.+)$/m.exec(await res.text().then((t) => (t.startsWith('{') ? `data: ${t}` : t)))
    const { result, error } = JSON.parse(said[1])
    return `${res.status}: ${error || result.isError ? 'no such tool' : result.content[0].text}`
  }
  return `hook ${hook}, tool ${await called('update_summary', { what: { short: 'x' } })}, code ${await called('code', { ask: 'find', name: 'load' })}`
}

async function take(line) {
  const { message, uuid: id } = JSON.parse(line)
  uuid = id
  note('messages.jsonl', message.content)
  n++
  const word = message.content.split('\n').at(-1)
  if (word === 'something else first') await ofItsOwn()
  out({ ...INIT, mcp_servers: word === 'server' ? [{ name: 'notes', status: 'connected' }] : OWN })
  if (word === 'silent') return
  if (word === 'deaf') {
    isDeaf = true
    return void setInterval(() => undefined, 1000)
  }
  if (word === 'child') {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    return writeFileSync(join(env.FAKE_SIDE_DIR, 'child'), String(child.pid))
  }
  if (word === 'leaves one') {
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'inherit', detached: true })
    writeFileSync(join(env.FAKE_SIDE_DIR, 'child'), String(child.pid))
    process.exit(0)
  }
  if (word === 'gone') {
    process.stderr.write('No conversation found with session ID: x\n')
    process.exit(1)
  }
  if (word === 'die') {
    out(named(event({ type: 'message_start', message: { id: 'half' } })))
    process.stdout.write(`${JSON.stringify(event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Half of' } }))}\n{"type":"stream_ev`)
    process.stderr.write('out of memory\n')
    await sleep(50)
    process.exit(3)
  }
  if (word === 'endless') {
    out(named(event({ type: 'message_start', message: { id: 'endless' } })))
    for (let i = 0; ; i++) {
      out(event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: `${i} ` } }))
      await sleep(20)
    }
  }
  if (word === 'call home') return answer(await callHome())
  if (word === 'bytes') {
    const real = process.stdout.write.bind(process.stdout)
    const all = []
    process.stdout.write = (s) => all.push(s)
    await answer(`Größe: drei 👍\n${PANEL}`)
    process.stdout.write = real
    for (const byte of Buffer.from(all.join(''))) {
      real(Buffer.from([byte]))
      await new Promise((r) => setImmediate(r))
    }
    return
  }
  await answer(`Answer ${n} to: ${word}`)
  if (word === 'goes on') {
    // Later than the end of the answer, as a scheduled task would be.
    await sleep(100)
    await ofItsOwn()
  }
}

const lines = createInterface({ input: process.stdin })
let chain = Promise.resolve()
lines.on('line', (line) => void (chain = chain.then(() => take(line))))
lines.on('close', () => isDeaf || process.exit(0))
