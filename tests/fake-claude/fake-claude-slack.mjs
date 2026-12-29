// Stand-in for the `claude -p` run that puts an answer into Slack, with a small Slack behind it. It makes the call that its prompt
// spells out ("1. <tool> with {…}"), and does with it what Claude Code would: the hooks of its --plugin-dir first, then the rules
// (deny, ask, allow, where the "allow" of a hook counts as one that allows), then the tool. A test sets the rest with a JSON file, whose path is in FAKE_S; the Slack of the test is in it too.
//   has       the connector's tools, by their short names
//   status    of the connector, when it is not there: 'pending' | 'needs-auth'
//   others    tools of other connectors, by their full names
//   unnamed   tools that it has too, and that its first line does not name
//   calls     calls to make instead of that of the prompt, `more` after it: a list of { tool, input }
//   hooks     'off': a setting of the organisation turns them off
//   ids       'other': the hooks get other ids for the calls than the stream
//   allowAll  the user's own rules allow every tool
//   orgAsks   the organisation wants to be asked about each call of the connector: denied in this mode
//   refuses   a model that it does not have: it says so and makes no call (the words are those of its documents, on errors)
//   answer    'error' | 'words' | 'hang' (never made) | 'hang-after' (made) | 'other' (another conversation) | 'error-after' | 'exists'
//   profile   what the connector says of the user; Robin, U0EXAMPLE1, unless it is set
//   isDm      what the answer to a draft says of its conversation
//   runs, made   what was run, and what is in Slack then: { tool, input }
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const argv = process.argv.slice(2)
const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined)
const list = (name) => (arg(name) ?? '').split(',').filter(Boolean)
const state = () => JSON.parse(readFileSync(process.env.FAKE_S, 'utf8'))
const change = (fn) => {
  const s = state()
  fn(s)
  writeFileSync(process.env.FAKE_S, JSON.stringify(s))
  return s
}
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
const forever = () => new Promise(() => setInterval(() => undefined, 1000))
const SERVER = 'mcp__claude_ai_Slack__'
const prompt = arg('-p') ?? ''
const settings = JSON.parse(arg('--settings') ?? '{}')
const matches = (rules, tool) => rules.some((r) => r === tool || (r.startsWith('mcp__*__') && tool.endsWith(r.slice('mcp__*'.length))))

const s = change((x) => (x.runs = [...(x.runs ?? []), { argv, prompt }]))
// Every tool of the connector is named but those that a rule refuses; that a rule asks about one does not hide it.
const tools = s.status ? [] : [...s.has.map((t) => `${SERVER}${t}`), ...(s.others ?? [])].filter((t) => !matches(list('--disallowedTools'), t))
out({ type: 'system', subtype: 'init', tools: tools.filter((t) => !matches((s.unnamed ?? []).map((u) => `${SERVER}${u}`), t)), mcp_servers: [{ name: 'claude.ai Slack', status: s.status ?? 'connected' }], plugins: [{ name: 'tallyho-guard' }] })

async function mayRun(tool, input, id) {
  let isAllowed = false
  if (s.hooks !== 'off') {
    const { hooks } = JSON.parse(readFileSync(join(arg('--plugin-dir'), 'hooks', 'hooks.json'), 'utf8'))
    const [hook] = hooks.PreToolUse[0].hooks
    const res = await fetch(hook.url, { method: 'POST', headers: { authorization: `Bearer ${process.env.TD_TOKEN}` }, body: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, tool_use_id: s.ids === 'other' ? `other_${id}` : id }) }).then((r) => r.json(), () => null)
    if (res === null || res.hookSpecificOutput?.permissionDecision === 'deny') return false
    isAllowed = res.hookSpecificOutput?.permissionDecision === 'allow'
  }
  if (!tools.includes(tool) || matches(settings.permissions?.ask ?? [], tool) || s.orgAsks) return false
  return isAllowed || list('--allowedTools').includes(tool) || s.allowAll === true
}

const text = (t, is_error = false) => ({ content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t) }], is_error })
async function use(tool, input) {
  const make = () => change((x) => (x.made = [...(x.made ?? []), { tool: tool.slice(SERVER.length), input }]))
  if (tool.endsWith('slack_read_user_profile')) {
    change((x) => (x.read = [...(x.read ?? []), input]))
    return text({ result: s.profile ?? 'User ID: U0EXAMPLE1\nUsername: robin\nDisplay Name: Robin\nTitle: User ID: U0EXAMPLE9' })
  }
  // A person's id is taken for the conversation with him, and the answer has the id of that.
  const channel_id = s.answer === 'other' ? 'D0EXAMPLE9' : input.channel_id === 'U0EXAMPLE1' ? 'D0EXAMPLE5' : input.channel_id.replace(/^U/, 'D')
  if (s.answer === 'hang') return forever()
  if (s.answer === 'exists') return text('Error: attached_draft_exists', true)
  if (s.answer === 'error') return text('Something broke', true)
  make()
  if (s.answer === 'hang-after') return forever()
  if (s.answer === 'error-after') return text('Request timed out', true)
  if (s.answer === 'words') return text('All good.')
  if (tool.endsWith('_draft')) return text({ channel_link: `https://example.slack.com/archives/${channel_id}`, widget_id: 'w', draft_id: 'Dr0EXAMPLE1', channel_info: { channel_id, name: 'Robin', is_dm: s.isDm ?? true }, result: 'Draft created.' })
  // Invented: nobody has seen what the tool that sends answers.
  return text({ message_link: `https://example.slack.com/archives/${channel_id}/p${s.ts.replace('.', '')}` })
}

if (s.refuses !== undefined && s.refuses === arg('--model')) {
  const said = `There's an issue with the selected model (${s.refuses}). It may not exist or you may not have access to it. Run --model to pick a different model.`
  out({ type: 'assistant', message: { content: [{ type: 'text', text: said }] } })
  out({ type: 'result', subtype: 'success', is_error: true, result: said })
  process.exit(1)
}

const denials = []
let n = 0
async function call({ tool, input }) {
  const id = `toolu_${process.pid}_${++n}`
  out({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: tool, input }] } })
  const may = await mayRun(tool, input, id)
  if (!may) denials.push({ tool_name: tool, tool_use_id: id })
  const r = may ? await use(tool, input) : text('Permission denied', true)
  out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, ...r }] } })
}
const spelled = [...prompt.matchAll(/^\d+\. (mcp__\S+) with (\{.*\})$/gm)].map((m) => ({ tool: m[1], input: JSON.parse(m[2]) }))
for (const c of [...(s.calls ?? spelled), ...(s.more ?? [])]) await call(c)
out({ type: 'result', subtype: 'success', is_error: false, result: 'done', permission_denials: denials })
