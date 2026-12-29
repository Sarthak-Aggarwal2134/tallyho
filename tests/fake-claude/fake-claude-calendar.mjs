// Stand-in for the `claude -p` run that reads the user's calendar, with an invented calendar behind it. It asks the hook of its
// --plugin-dir before each call, as Claude Code does, and then its rules (deny; what no rule allows is denied, but for the "allow" of a
// hook). A test sets the rest with a JSON file, whose path is in FAKE_C:
//   tools     of the connector, by their short names
//   calls     calls to make instead of that of the prompt, `more` after it: a list of { tool, input }
//   hooks     'off': a setting of the organisation turns them off
//   answer    what the tool returns
//   runs, made   what was run, and which calls were really made: { tool, input }
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const argv = process.argv.slice(2)
const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined)
const list = (name) => (arg(name) ?? '').split(',').filter(Boolean)
const change = (fn) => {
  const s = JSON.parse(readFileSync(process.env.FAKE_C, 'utf8'))
  fn(s)
  writeFileSync(process.env.FAKE_C, JSON.stringify(s))
  return s
}
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
const SERVER = 'mcp__claude_ai_Google_Calendar__'
const prompt = arg('-p') ?? ''
const s = change((x) => (x.runs = [...(x.runs ?? []), { argv, prompt }]))
const tools = s.tools.map((t) => `${SERVER}${t}`).filter((t) => !list('--disallowedTools').includes(t))
out({ type: 'system', subtype: 'init', tools, mcp_servers: [{ name: 'claude.ai Google Calendar', status: 'connected' }], plugins: [{ name: 'tallyho-guard' }] })

async function mayRun(tool, input, id) {
  if (!tools.includes(tool)) return false
  if (s.hooks === 'off') return list('--allowedTools').includes(tool)
  const [hook] = JSON.parse(readFileSync(join(arg('--plugin-dir'), 'hooks', 'hooks.json'), 'utf8')).hooks.PreToolUse[0].hooks
  const res = await fetch(hook.url, { method: 'POST', headers: { authorization: `Bearer ${process.env.TD_TOKEN}` }, body: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, tool_use_id: id }) }).then((r) => r.json(), () => null)
  const decision = res?.hookSpecificOutput?.permissionDecision
  return decision === 'allow' || (decision === undefined && list('--allowedTools').includes(tool))
}

const spelled = [...prompt.matchAll(/^\d+\. (mcp__\S+) with (\{.*\})$/gm)].map((m) => ({ tool: m[1], input: JSON.parse(m[2]) }))
let n = 0
for (const { tool, input } of [...(s.calls ?? spelled), ...(s.more ?? [])]) {
  const id = `toolu_${++n}`
  out({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: tool, input }] } })
  const may = await mayRun(tool, input, id)
  if (may) change((x) => (x.made = [...(x.made ?? []), { tool, input }]))
  const text = may ? (typeof s.answer === 'string' ? s.answer : JSON.stringify(s.answer)) : 'Permission denied'
  out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: !may, content: [{ type: 'text', text }] }] } })
  // The app ends the run at the answer.
  await new Promise((r) => setTimeout(r, 100))
}
out({ type: 'result', subtype: 'success', is_error: false, result: 'done', permission_denials: [] })
