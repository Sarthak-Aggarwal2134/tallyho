// Stand-in for the `claude -p` run that searches in Slack or Jira. It makes the call that its prompt spells out ("1. <tool> with {…}"),
// and does with each what Claude Code would: it asks the hook of its --plugin-dir first, then the permission rules, and only then runs
// the tool. A test sets the rest with a JSON file, whose path is in FAKE_S, and reads there what was run.
//   answer     the text of the tool's result; `isError`: it is an error
//   calls      calls to make instead of that of the prompt: { tool, input }, one after the other; `after`: more, once those are made
//   connector  'pending' | 'needs-auth' | 'gone' | 'other-tools': what the first line says of it
//   hooks      'off': an organisation turned them off | 'overruled': a refusal of the hook does not count | 'no-plugin': it did not load
//   allowAll   the user's own rules allow every tool
//   end        'crash' | 'hang' before any call | 'hang-after' it
//   server     the connector's name
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const argv = process.argv.slice(2)
const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined)
const file = process.env.FAKE_S
const change = (fn) => {
  const s = JSON.parse(readFileSync(file, 'utf8'))
  fn(s)
  writeFileSync(file, JSON.stringify(s))
  return s
}
const out = (o) => process.stdout.write(`${JSON.stringify({ session_id: arg('--session-id'), ...o })}\n`)
const forever = () => new Promise(() => setInterval(() => undefined, 1000))

const prompt = arg('-p') ?? ''
const allowed = (arg('--allowedTools') ?? '').split(',').filter(Boolean)
const refused = (arg('--disallowedTools') ?? '').split(',').filter(Boolean)
const s = change((x) => (x.runs = [...(x.runs ?? []), { argv, prompt, cwd: process.cwd(), pid: process.pid }]))

const isThere = !['pending', 'needs-auth', 'gone', 'other-tools'].includes(s.connector)
out({
  type: 'system',
  subtype: 'init',
  tools: isThere ? allowed : ['mcp__other__tool'],
  mcp_servers: s.connector === 'gone' ? [] : [{ name: s.server ?? 'claude.ai Slack', status: isThere || s.connector === 'other-tools' ? 'connected' : s.connector }],
  plugins: s.hooks === 'no-plugin' ? [] : [{ name: 'tallyho-guard', path: arg('--plugin-dir') }]
})

async function mayRun(tool, input, id) {
  if (s.hooks !== 'off' && s.hooks !== 'no-plugin') {
    const { hooks } = JSON.parse(readFileSync(join(arg('--plugin-dir'), 'hooks', 'hooks.json'), 'utf8'))
    const [hook] = hooks.PreToolUse[0].hooks
    const answer = await fetch(hook.url, { method: 'POST', headers: { authorization: `Bearer ${process.env.TD_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, tool_use_id: id }) }).then((r) => r.json())
    if (answer.hookSpecificOutput?.permissionDecision === 'deny' && s.hooks !== 'overruled') return false
  }
  const isRefused = refused.some((d) => d === tool || (d.startsWith('mcp__*__') && tool.endsWith(d.slice('mcp__*'.length))))
  return !isRefused && (allowed.includes(tool) || s.allowAll === true)
}

let n = 0
async function call({ tool, input }) {
  const id = `toolu_${++n}`
  out({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'I found nothing of interest.' }, { type: 'tool_use', id, name: tool, input }] } })
  const isRun = await mayRun(tool, input, id)
  if (isRun) change((x) => (x.ran = [...(x.ran ?? []), { tool, input }]))
  const [text, isError] = isRun ? [s.answer ?? '', s.isError === true] : [`Permission to use ${tool} has been denied`, true]
  out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: [{ type: 'text', text }] }] } })
  await new Promise((r) => setTimeout(r, 40))
}

if (s.end === 'crash') {
  process.stderr.write('Not logged in. Run /login')
  process.exit(1)
}
if (s.end === 'hang') await forever()
const asked = [...prompt.matchAll(/^1\. (mcp__\S+) with (\{.*\})$/gm)].map((m) => ({ tool: m[1], input: JSON.parse(m[2]) }))
for (const c of s.calls ?? asked) await call(c)
if (s.end === 'hang-after') await forever()
await new Promise((r) => setTimeout(r, s.rest ?? 0))
for (const c of s.after ?? []) await call(c)
out({ type: 'result', subtype: 'success', is_error: false, result: 'The words of the model.', permission_denials: [] })
