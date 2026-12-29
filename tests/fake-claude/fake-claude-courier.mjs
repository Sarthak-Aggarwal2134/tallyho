// Stand-in for the `claude -p` runs of a check that only fetches. What each run calls and is answered stands in a JSON file, whose path is
// in FAKE_C: { runs: [[{ tool, input, text, is_error }]], seen: [], refuses: 'a model', or '*' for each, noHooks }. It asks the hook of its --plugin-dir before each call, as Claude Code
// does, and stays for a while after the last one: `seen` says whether it was let to come to its own end.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const argv = process.argv.slice(2)
const arg = (name) => argv[argv.indexOf(name) + 1]
const state = () => JSON.parse(readFileSync(process.env.FAKE_C, 'utf8'))
const change = (fn) => {
  const s = state()
  fn(s)
  writeFileSync(process.env.FAKE_C, JSON.stringify(s))
  return s
}
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
const dir = arg('--plugin-dir')
const n = state().seen.length
const model = argv.includes('--model') ? arg('--model') : null
change((s) => s.seen.push({ prompt: arg('-p'), tools: arg('--allowedTools'), model, effort: process.env.CLAUDE_CODE_EFFORT_LEVEL ?? null, hasAppTools: existsSync(join(dir, '.mcp.json')), isAtEnd: false }))
out({ type: 'system', subtype: 'init', tools: arg('--allowedTools').split(','), mcp_servers: [{ name: 'claude.ai Slack', status: 'connected' }] })
if (model !== null && [model, '*'].includes(state().refuses)) {
  out({ type: 'result', subtype: 'success', is_error: true, result: `There's an issue with the selected model (${model}). It may not exist or you may not have access to it.` })
  process.exit(1)
}
// With an older Claude Code the app gives no hook.
const hooks = join(dir, 'hooks', 'hooks.json')
const [hook] = !existsSync(hooks) ? [] : JSON.parse(readFileSync(hooks, 'utf8')).hooks.PreToolUse[0].hooks
for (const [i, call] of (state().runs[n] ?? []).entries()) {
  const id = `toolu_${n}_${i}`
  out({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: call.tool, input: call.input }] } })
  const body = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: call.tool, tool_input: call.input, tool_use_id: id })
  // An organisation can turn hooks off.
  const said = state().noHooks ? {} : await fetch(hook.url, { method: 'POST', headers: { authorization: `Bearer ${process.env.TD_TOKEN}` }, body }).then((r) => r.json())
  const isRefused = said.hookSpecificOutput?.permissionDecision === 'deny'
  out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isRefused || call.is_error === true, content: [{ type: 'text', text: isRefused ? 'refused' : call.text }] }] } })
}
await new Promise((r) => setTimeout(r, 1500))
change((s) => (s.seen[n].isAtEnd = true))
out({ type: 'result', subtype: 'success', is_error: false, result: 'done' })
