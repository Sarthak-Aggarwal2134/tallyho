// Stand-in for the `claude -p` runs that make a new issue in Jira, with a small Jira behind the connector. It makes the call that its
// prompt spells out, and does with it what Claude Code would: the hooks of its --plugin-dir first, then the rules (deny, ask, allow), then
// the tool. A test sets the rest with a JSON file, whose path is in FAKE_S; the Jira of the test is in it too.
//   has       the connector's tools, by their short names
//   status    of the connector, when it is not there: 'pending' | 'needs-auth'
//   others    tools of other connectors, by their full names
//   calls     calls to make instead of that of the prompt: a list of { tool, input }
//   hooks     'off': a setting of the organisation turns them off
//   allowAll  the user's own rules allow every tool
//   refuses   a model that it does not have: it says so and makes no call
//   types, fields, me   what the reading operations answer
//   answer    to a create: 'refused' | 'hang' (never made) | 'hang-after' (made) | 'error-after' | 'words' | 'sprint' (made, but its sprint failed)
//   hangs     'before': it does not come to the call that creates
//   long      what is read is too long for Claude Code, which leaves it in a file
//   made, issues   what was asked of the tool that creates, and what is in Jira then. What was run stands in files beside it.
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
const SERVER = 'mcp__claude_ai_Atlassian__'
const prompt = arg('-p') ?? ''
const settings = JSON.parse(arg('--settings') ?? '{}')
const matches = (rules, tool) => rules.some((r) => r === tool || (r.startsWith('mcp__*__') && tool.endsWith(r.slice('mcp__*'.length))))

// Several run at once, so each notes itself in a file of its own.
const s = state()
writeFileSync(`${process.env.FAKE_S}.run-${String(Date.now())}-${process.pid}`, JSON.stringify({ argv, prompt }))
// Every tool of the connector is named but those that a rule refuses; that a rule asks about one does not hide it.
const tools = s.status ? [] : [...s.has.map((t) => `${SERVER}${t}`), ...(s.others ?? [])].filter((t) => !matches(list('--disallowedTools'), t))
out({ type: 'system', subtype: 'init', tools, mcp_servers: [{ name: 'claude.ai Atlassian', status: s.status ?? 'connected' }], plugins: [{ name: 'tallyho-guard' }] })

async function mayRun(tool, input, id) {
  let isAllowed = false
  if (s.hooks !== 'off') {
    const { hooks } = JSON.parse(readFileSync(join(arg('--plugin-dir'), 'hooks', 'hooks.json'), 'utf8'))
    const [hook] = hooks.PreToolUse[0].hooks
    const res = await fetch(hook.url, { method: 'POST', headers: { authorization: `Bearer ${process.env.TD_TOKEN}` }, body: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, tool_use_id: id }) }).then((r) => r.json(), () => null)
    if (res === null || res.hookSpecificOutput?.permissionDecision === 'deny') return false
    isAllowed = res.hookSpecificOutput?.permissionDecision === 'allow'
  }
  if (!tools.includes(tool) || matches(settings.permissions?.ask ?? [], tool)) return false
  return isAllowed || list('--allowedTools').includes(tool) || s.allowAll === true
}

const text = (t, is_error = false) => ({ content: [{ type: 'text', text: typeof t === 'string' ? t : JSON.stringify(t) }], is_error })
const page = (list) => ({ data: { total: 12, startAt: 0, maxResults: 50, ...list } })
async function use(tool, input) {
  const name = tool.slice(tool.lastIndexOf('__') + 2)
  if (s.long && name === 'executeRead') return text('Error: result (61,234 characters) exceeds maximum allowed tokens. Output has been saved to /tmp/tool-results/x.txt.')
  if (name === 'atlassianUserInfo') return text(s.me ?? { account_id: '5b10ac8d82e05b22cc7d4ef5', name: 'Robin' })
  if (name === 'executeRead') return text(input.name === 'listJiraProjectIssueTypesMetadata' ? page({ issueTypes: s.types }) : page({ fields: s.fields }))
  if (name === 'searchJiraIssuesUsingJql') return text({ data: { issues: { nodes: s.issues ?? [] } } })
  const make = () =>
    change((x) => {
      x.made = [...(x.made ?? []), { tool, input }]
      x.issues = [...(x.issues ?? []), { key: `${input.projectKey}-12`, fields: { summary: input.summary, status: { name: 'To Do' }, created: new Date().toISOString() } }]
    })
  if (s.answer === 'hang') return forever()
  if (s.answer === 'refused') return text({ error: 'Field "components" is wrong.', repairHint: 'Use the id of a component.' }, true)
  make()
  if (s.answer === 'hang-after') return forever()
  if (s.answer === 'error-after') return text('Request timed out', true)
  if (s.answer === 'sprint') return text(`Created ${input.projectKey}-12, but the sprint could not be set. Do not create it again.`, true)
  if (s.answer === 'words') return text('All good.')
  // Invented: nobody has seen what the tool answers to one that was made.
  return text({ data: { id: '10012', key: `${input.projectKey}-12` } })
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
if (s.hangs === 'before' && spelled.some((c) => c.tool.endsWith('createJiraIssue'))) await forever()
for (const c of s.calls ?? spelled) await call(c)
out({ type: 'result', subtype: 'success', is_error: false, result: 'done', permission_denials: denials })
