// Stand-in for the run that draws the board: `claude -p --json-schema … --output-format stream-json`, with what it is to draw on its
// input. FAKE_BOARD_DOES decides what it does; without it, it reads one file and answers.
//   silent        its first line, and then nothing
//   child         the same, with a process of its own (pid in FAKE_BOARD_DIR/child)
//   leaves one    answers, and leaves a process that holds its pipes (the same)
//   deaf          reads nothing of its input and answers
//   server        its first line has an MCP server
//   huge          an answer of 5 MB
//   edits         changes a file in the folder while it draws (edited.txt), and answers
//   dies          half a line, and exit 3
//   no form       no valid answer after several tries, as Claude Code says it
//   signed out    as Claude Code says that nobody is signed in
// The answer is FAKE_BOARD_ANSWER, as JSON. It writes each start (argv, cwd, names of the environment, pid, input) to FAKE_BOARD_DIR/starts.jsonl.
import { spawn } from 'node:child_process'
import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const env = process.env
const does = env.FAKE_BOARD_DOES
const out = (o) => new Promise((r) => process.stdout.write(`${JSON.stringify(o)}\n`, r))
const note = (input) => appendFileSync(join(env.FAKE_BOARD_DIR, 'starts.jsonl'), `${JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), env: Object.keys(env), pid: process.pid, input })}\n`)
const startsOne = () => writeFileSync(join(env.FAKE_BOARD_DIR, 'child'), String(spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' }).pid))
const forever = () => new Promise(() => void setInterval(() => undefined, 1000))

let input = ''
if (does !== 'deaf') for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk
note(input)

// Claude Code adds the last tool itself for an answer in a fixed form (Agent SDK, structured outputs).
await out({ type: 'system', subtype: 'init', tools: ['Read', 'Grep', 'Glob', 'StructuredOutput'], mcp_servers: does === 'server' ? [{ name: 'notes', status: 'connected' }] : [] })
if (does === 'child') startsOne()
if (does === 'silent' || does === 'child') await forever()
if (does === 'dies') {
  process.stdout.write('{"type":"resu')
  process.stderr.write('out of memory\n')
  await new Promise((r) => setTimeout(r, 50))
  process.exit(3)
}
if (does === 'signed out') {
  const text = 'Not logged in · Please run /login'
  await out({ type: 'assistant', error: 'authentication_failed', message: { model: '<synthetic>', content: [{ type: 'text', text }] } })
  await out({ type: 'result', subtype: 'success', is_error: true, result: text })
  process.exit(1)
}
if (does === 'no form') {
  await out({ type: 'result', subtype: 'error_max_structured_output_retries', is_error: true, errors: ['Failed to provide valid structured output'] })
  process.exit(1)
}
if (does === 'edits') writeFileSync('edited.txt', 'x')

const answer = does === 'huge' ? { headline: 'h'.repeat(1e6), services: Array.from({ length: 4e4 }, () => ({ name: 'n'.repeat(80) })) } : JSON.parse(env.FAKE_BOARD_ANSWER ?? '{"services":[],"why":"Only a comment changed."}')
await out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: join(process.cwd(), 'src/export.ts') } }] } })
await out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x' }] } })
await out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'StructuredOutput', input: answer }] } })
await out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: 'Structured output provided successfully' }] } })
await out({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: answer, total_cost_usd: 0.05, modelUsage: { fake: { inputTokens: 10 } } })
if (does === 'leaves one') startsOne()
process.exit(0)
