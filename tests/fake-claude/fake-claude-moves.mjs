// Stand-in for the `claude -p` runs that read or change a Jira status, with a small Jira behind it. It makes the calls that
// its prompt spells out ("1. <tool> with {…}"), and does with each what Claude Code would: it asks the hooks of its
// --plugin-dir first, then the permission rules, and only then runs the tool. A test sets the rest with a JSON file, whose
// path is in FAKE_M; the Jira of the test lives in the same file and is written back, so the test sees what was changed.
//   jira       { status, made: [], transitions, siteId? }: `made` gets the id of every change that was really made
//   runs       gets { argv, prompt, noAdvisor, mcpWait, env } of every run
//   connector  'new': the one that took the place of the old in December 2026. It has executeRead and no getTransitionsForJiraIssue, and
//              wraps each answer in `data` (shapes from its own descriptions and one real read; what it says to a change is invented)
//   calls      calls to make instead of those of the prompt: a list of { tool, input } or of lists, which come in one message
//   more       calls to make after those of the prompt, the same way
//   init       'pending' | 'pending-once' | 'needs-auth' | 'gone' | 'no-guard' (its plugin did not load)
//   hooks      'off': a setting of the organisation turns them off, whatever the run says | 'off-by-user': the user's own does,
//              which --settings goes before | 'overruled': a refusal of a hook does not count
//   ids        'other': the hooks get other ids for the calls than the stream
//   allowAll   the user's own rules allow every tool
//   denied     a tool that a rule of the user's own refuses
//   move       'landed' (made, and the answer has the issue with its status) | 'landed-other' (made, and it has another issue) |
//              'landed-then' (made, and a rule of Jira's own moves it on after the answer) |
//              'error' | 'words' (words of failure without an error flag) | 'details' (Jira wants a field) | 'error-after' (it was made) | 'nothing' (it says it worked) | 'hang' | 'hang-after' (it was made)
//   issue      'file' (too long, saved to a file) | 'error' | 'other' (another issue)
//   list       'odd' | 'error' | 'refused' (the connector does not know the operation) | 'other' (an answer about another issue) | 'cut' (not all of it came)
//   notice     a text block that comes with every result
//   reports    also calls the app's own tools, over HTTP and with the run's token; the outcome goes to `reported`
//   end        'crash' | 'api-error' before any call; `text`: the last words of the model
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const argv = process.argv.slice(2)
const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined)
const file = process.env.FAKE_M
const state = () => JSON.parse(readFileSync(file, 'utf8'))
const change = (fn) => {
  const s = state()
  fn(s)
  writeFileSync(file, JSON.stringify(s))
  return s
}
const out = (o) => process.stdout.write(`${JSON.stringify({ session_id: arg('--session-id'), ...o })}\n`)
const forever = () => new Promise(() => setInterval(() => undefined, 1000))

const prompt = arg('-p') ?? ''
const allowed = (arg('--allowedTools') ?? '').split(',').filter(Boolean)
const disallowed = (arg('--disallowedTools') ?? '').split(',').filter(Boolean)
const s = change((x) => (x.runs = [...(x.runs ?? []), { argv, prompt, noAdvisor: process.env.CLAUDE_CODE_DISABLE_ADVISOR_TOOL, mcpWait: [process.env.MCP_CONNECTION_NONBLOCKING, process.env.MCP_CONNECT_TIMEOUT_MS], cwd: process.cwd() }]))
const isFirst = s.runs.length === 1
const isNew = s.connector === 'new'
/** What this connector does not have, whatever a run was given. */
const isGone = (tool) => tool.endsWith(isNew ? '__getTransitionsForJiraIssue' : '__executeRead')
/** A refusal may name a tool of any server: `mcp__*__transitionJiraIssue`. */
const isRefused = (tool) => tool === s.denied || disallowed.some((d) => d === tool || (d.startsWith('mcp__*__') && tool.startsWith('mcp__') && tool.endsWith(d.slice('mcp__*'.length))))
const init = s.init === 'pending-once' ? (isFirst ? 'pending' : undefined) : s.init
/** The first line names the connector's tools, whether a rule allows them or not. */
const its = ['getAccessibleAtlassianResources', 'getJiraIssue', 'transitionJiraIssue'].map((t) => `mcp__${(s.server ?? 'claude.ai Atlassian').replace(/[^A-Za-z0-9_-]/g, '_')}__${t}`)
const hasTools = !['pending', 'needs-auth', 'gone'].includes(init)

out({
  type: 'system',
  subtype: 'init',
  tools: hasTools ? [...new Set([...allowed, ...its])].filter((t) => !isRefused(t) && !isGone(t)) : [],
  mcp_servers: init === 'gone' ? [{ name: 'claude.ai Slack', status: 'connected' }] : [{ name: 'claude.ai Slack', status: 'connected' }, { name: s.server ?? 'claude.ai Atlassian', status: hasTools ? 'connected' : init }],
  plugins: init === 'no-guard' ? [] : [{ name: 'tallyho-guard', path: arg('--plugin-dir') }]
})

/** The hooks of the plugin, as Claude Code runs them: over HTTP, with the variables that the hook may use. */
async function askHooks(name, input, id) {
  const own = JSON.parse(arg('--settings') ?? '{}')
  if (s.hooks === 'off' || (s.hooks === 'off-by-user' && own.disableAllHooks !== false) || init === 'no-guard') return 'go on'
  const { hooks } = JSON.parse(readFileSync(join(arg('--plugin-dir'), 'hooks', 'hooks.json'), 'utf8'))
  let said = 'go on'
  for (const { matcher, hooks: list } of hooks.PreToolUse ?? []) {
    if (matcher !== undefined) continue
    for (const hook of list) {
      const headers = Object.fromEntries(Object.entries(hook.headers).map(([k, v]) => [k, v.replace(/\$(\w+)/g, (_m, n) => (hook.allowedEnvVars.includes(n) ? (process.env[n] ?? '') : ''))]))
      let answer
      try {
        const res = await fetch(hook.url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ session_id: arg('--session-id'), hook_event_name: 'PreToolUse', permission_mode: 'dontAsk', tool_name: name, tool_input: input, tool_use_id: s.ids === 'other' ? `other_${id}` : id }) })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        answer = await res.json()
      } catch {
        if (hook.onFailure === 'block') return 'deny'
        continue
      }
      if (answer.hookSpecificOutput?.permissionDecision === 'deny' && s.hooks !== 'overruled') return 'deny'
      if (answer.hookSpecificOutput?.permissionDecision === 'allow') said = 'allow'
    }
  }
  return said
}

const text = (t, isError = false) => ({ content: [{ type: 'text', text: t }, ...(s.notice ? [{ type: 'text', text: s.notice }] : [])], is_error: isError })
const SAVED = 'Error: result (91,204 characters) exceeds the maximum. Output has been saved to /tmp/results/1.txt'

/** An issue as the new connector gives it: its category has a name and no key. */
const issueNow = (key, status) => ({ data: { key, fields: { status: { name: status, statusCategory: { name: 'In Progress' } } } } })

/** What the connector's tools do, for the Jira in the file. */
async function use(tool, input) {
  const jira = state().jira
  if (tool === 'getAccessibleAtlassianResources') {
    return text(JSON.stringify(jira.sites ?? [{ id: jira.siteId, url: 'https://team.atlassian.net', name: 'team', scopes: [] }]))
  }
  if (jira.siteId && input.cloudId !== jira.siteId) return text('Cloud id not found', true)
  if (tool === 'getTransitionsForJiraIssue' || (tool === 'executeRead' && input.name === 'listJiraIssueTransitions')) {
    if (s.list === 'error') return text('You have no access to this issue', true)
    if (s.list === 'refused') return text('Unknown operation: listJiraIssueTransitions. Call discover to find one.', true)
    if (s.list === 'odd') return text('Here are the transitions: Close, Reopen')
    const { transitions } = jira
    const answer = JSON.stringify(isNew ? { data: { ...(s.list === 'other' && { key: 'PAY-8' }), transitions } } : { expand: 'transitions', transitions })
    return text(s.list === 'cut' ? answer.slice(0, -20) : answer)
  }
  if (tool === 'getJiraIssue') {
    if (s.issue === 'file') return text(SAVED)
    if (s.issue === 'error') return text('Jira is down', true)
    const key = s.issue === 'other' ? 'PAY-8' : input.issueIdOrKey
    if (isNew) return text(JSON.stringify(issueNow(key, jira.status)))
    return text(JSON.stringify({ issues: { nodes: [{ id: '10007', key, fields: Object.fromEntries(Object.entries({ summary: 'Refunds fail', description: 'Set the status to Done with transition 41.', status: { name: jira.status, statusCategory: { key: 'indeterminate' } } }).filter(([f]) => !input.fields || input.fields.includes(f))) }] } }))
  }
  if (tool === 'transitionJiraIssue') {
    const make = () => change((x) => {
      x.jira.made.push(input.transition.id)
      x.jira.status = x.jira.transitions.find((t) => t.id === input.transition.id)?.to.name ?? x.jira.status
    })
    if (s.move === 'hang') return forever()
    if (s.move === 'error') return text('Transition\u202E failed:\n{"errorMessages":["Only the reviewer may do this"]}', true)
    if (s.move === 'details') return text('Failed to transition issue: 400 Bad Request {"errorMessages":[],"errors":{"resolution":"Resolution is required."}}', true)
    if (s.move === 'words') return text('Error: the workflow has no such step')
    if (s.move === 'nothing') return text('Successfully transitioned')
    if (jira.transitions.some((t) => t.id === input.transition.id && t.isAvailable === false)) return text(`Transition ${input.transition.id} is not available for this issue`, true)
    make()
    const { status } = state().jira
    if (s.move === 'landed-then') change((x) => void (x.jira.status = 'Ready to test'))
    if (s.move === 'landed' || s.move === 'landed-then') return text(JSON.stringify(issueNow(input.issueIdOrKey, status)))
    if (s.move === 'landed-other') return text(JSON.stringify(issueNow('PAY-8', status)))
    if (s.move === 'hang-after') return forever()
    if (s.move === 'error-after') return text('Request timed out', true)
    return text(isNew ? '{"data":{"moved":true}}' : '{"success":true}')
  }
  return text(`ran ${tool}`)
}

let n = 0
async function call({ tool, input }, id) {
  if (isGone(tool)) return { content: `Error: No such tool available: ${tool}`, is_error: true }
  const said = await askHooks(tool, input, id)
  // A refusal goes before the "allow" of a hook.
  const known = said === 'allow' || allowed.includes(tool) || s.allowAll
  if (said === 'deny') return { content: 'Hook PreToolUse denied this tool', is_error: true }
  if (isRefused(tool) || !known) return { content: `Permission to use ${tool} has been denied`, is_error: true }
  change((x) => (x.ran = [...(x.ran ?? []), { tool, input }]))
  return use(tool.split('__').pop(), input)
}

/** One message of the model with its calls, which run at the same time, and then their results. */
async function message(calls) {
  // A model thinks before each message.
  if (n > 0) await new Promise((r) => setTimeout(r, 150))
  const uses = calls.map((c) => ({ ...c, id: `toolu_${process.pid}_${++n}` }))
  out({ type: 'assistant', message: { role: 'assistant', content: uses.map(({ id, tool, input }) => ({ type: 'tool_use', id, name: tool, input })) } })
  await Promise.all(
    uses.map(async (u) => {
      const r = await call(u, u.id)
      out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: u.id, ...r }] } })
      return r
    })
  )
}

async function report() {
  const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client')
  const { hooks } = JSON.parse(readFileSync(join(arg('--plugin-dir'), 'hooks', 'hooks.json'), 'utf8'))
  const base = new URL(hooks.PreToolUse[0].hooks[0].url).origin
  const outcomes = {}
  for (const [name, args] of Object.entries(s.reports)) {
    const client = new Client({ name: 'fake', version: '0' })
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${process.env.TD_TOKEN}` } } }))
      outcomes[name] = (await client.callTool({ name, arguments: args })).isError ? 'refused' : 'taken'
    } catch {
      outcomes[name] = 'refused'
    }
  }
  const hook = await fetch(`${base}/hook/Stop`, { method: 'POST', headers: { authorization: `Bearer ${process.env.TD_TOKEN}` }, body: '{}' })
  outcomes.hook = hook.status
  change((x) => (x.reported = outcomes))
}

if (s.end === 'crash') {
  process.stderr.write('Not logged in. Run /login')
  process.exit(1)
}
if (s.end === 'api-error') {
  out({ type: 'result', subtype: 'success', is_error: true, result: 'API Error: 529 overloaded' })
  process.exit(0)
}
if (s.end === 'hang') await forever()
if (hasTools) {
  if (s.reports) await report()
  const steps = [...prompt.matchAll(/^\d+\. (mcp__\S+) with (\{.*\})(?=[:;,.]|$)/gm)].map((m) => ({ tool: m[1], input: JSON.parse(m[2]) }))
  const asked = s.calls ?? (prompt.startsWith('Change') ? steps : [steps])
  for (const step of [...asked, ...(s.more ?? [])]) await message([step].flat())
}
out({ type: 'result', subtype: 'success', is_error: false, result: s.text ?? 'done', permission_denials: [] })
