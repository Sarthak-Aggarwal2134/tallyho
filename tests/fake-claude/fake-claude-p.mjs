// Stand-in for `claude -p ... --output-format stream-json --verbose` in tests: one check, then exit.
// Prints a stream-json init line, optionally calls the app's MCP tool over HTTP with TD_TOKEN (the URL and
// headers come from <--plugin-dir>/.mcp.json, as Claude Code would read them), prints a result line and exits.
// Behaviour comes from env:
//   FAKE_P_CALL=inbox|jira|both     which app tools to call (default: none)
//   FAKE_P_NO_SEARCH=1              do not search Slack first
//   FAKE_P_REPORTS=<json>           a list of add_to_inbox inputs to report one after the other, instead of FAKE_P_CALL
//   FAKE_P_RESULT=success|is_error|error_during_execution|none   the result line (default: success)
//   FAKE_P_EXIT=<code>              exit code (default: 0)
//   FAKE_P_STDERR=<text>            written to stderr before exiting
//   FAKE_P_DENY=<a,b>               the result line lists these tools in permission_denials
//   FAKE_P_INIT_TOOLS=<a,b>         the init line's tools list (default: the --allowedTools list); empty for none
//   FAKE_P_TOOL_ERROR=1             the app tools' results come back as errors
//   FAKE_P_SLOW=1                   start a grandchild, write its pid to FAKE_P_PIDFILE, then hang (for timeouts)
//   FAKE_P_ARGV_FILE=<path>         write { argv, cwd, hasToken, stdinIsTTY, noAdvisor, mcpWait } there first
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const argv = process.argv.slice(2)
const arg = (name) => {
  const i = argv.indexOf(name)
  return i === -1 ? undefined : argv[i + 1]
}
const env = process.env
const sessionId = arg('--session-id') ?? 'no-session-id'
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
const APP = 'mcp__plugin_tallyho_tallyho__'

if (env.FAKE_P_ARGV_FILE) {
  const mcpWait = [env.MCP_CONNECTION_NONBLOCKING, env.MCP_CONNECT_TIMEOUT_MS]
  const noAdvisor = env.CLAUDE_CODE_DISABLE_ADVISOR_TOOL
  writeFileSync(env.FAKE_P_ARGV_FILE, JSON.stringify({ argv, cwd: process.cwd(), hasToken: Boolean(env.TD_TOKEN), stdinIsTTY: Boolean(process.stdin.isTTY), noAdvisor, mcpWait }))
}

out({
  type: 'system',
  subtype: 'init',
  session_id: sessionId,
  cwd: process.cwd(),
  permissionMode: arg('--permission-mode') ?? 'default',
  tools: (env.FAKE_P_INIT_TOOLS ?? arg('--allowedTools') ?? '').split(',').filter(Boolean)
})

if (env.FAKE_P_SLOW === '1') {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  if (env.FAKE_P_PIDFILE) writeFileSync(env.FAKE_P_PIDFILE, String(child.pid))
  setInterval(() => undefined, 1000)
} else {
  await main()
}

async function callApp(tool, args) {
  // Loaded only when needed, so the slow mode starts its grandchild quickly.
  const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client')
  const mcp = JSON.parse(readFileSync(join(arg('--plugin-dir'), '.mcp.json'), 'utf8')).mcpServers['tallyho']
  const headers = Object.fromEntries(
    Object.entries(mcp.headers).map(([k, v]) => [k, v.replace(/\$\{(\w+)\}/g, (_m, name) => env[name] ?? '')])
  )
  const client = new Client({ name: 'fake-claude-p', version: '0.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(mcp.url), { requestInit: { headers } }))
  try {
    return await client.callTool({ name: tool, arguments: args })
  } finally {
    await client.close()
  }
}

async function useTool(n, tool, args) {
  const id = `toolu_${n}`
  out({ type: 'assistant', session_id: sessionId, message: { role: 'assistant', content: [{ type: 'text', text: 'Reporting.' }, { type: 'tool_use', id, name: APP + tool, input: args }] } })
  const result = await callApp(tool, args)
  out({ type: 'user', session_id: sessionId, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: result.content, is_error: Boolean(result.isError) || env.FAKE_P_TOOL_ERROR === '1' }] } })
  return result.content.map((c) => c.text ?? '').join(' ')
}

async function main() {
  const call = env.FAKE_P_CALL ?? ''
  const said = []
  // The three searches of a check, whose window starts at 1700000000.
  const searches = env.FAKE_P_NO_SEARCH === '1' ? [] : [{ keywords: ['<@U0123ABCD>'] }, { filters: 'to:me', channel_types: 'im' }, { filters: 'from:me' }]
  const content = searches.map((input, i) => ({ type: 'tool_use', id: `toolu_s${i}`, name: 'mcp__claude_ai_Slack__slack_search_public_and_private', input: { after: '1700000000', ...input } }))
  out({ type: 'assistant', session_id: sessionId, message: { role: 'assistant', content } })
  out({ type: 'user', session_id: sessionId, message: { role: 'user', content: content.map(({ id }) => ({ type: 'tool_result', tool_use_id: id, content: 'one message' })) } })
  const refunds = { channel: 'payments', author: 'maya', permalink: 'https://example.slack.com/archives/C0123ABCD/p1700000000000100', threadTs: '1700000000.000100', text: '<@U0123ABCD|jane.doe> refunds fail' }
  const reports = env.FAKE_P_REPORTS ? JSON.parse(env.FAKE_P_REPORTS) : call === 'inbox' || call === 'both' ? [refunds] : []
  for (const [i, report] of reports.entries()) said.push(await useTool(10 + i, 'add_to_inbox', report))
  if (call === 'jira' || call === 'both') {
    said.push(
      await useTool(2, 'sync_jira', {
        tickets: [
          { key: 'SHOP-1', title: 'One', status: 'To Do', url: 'https://example.atlassian.net/browse/SHOP-1', updated: 'now' },
          { key: 'SHOP-2', title: 'Two', status: 'To Do', url: 'https://example.atlassian.net/browse/SHOP-2', updated: 'now' }
        ],
        complete: true
      })
    )
  }
  const kind = env.FAKE_P_RESULT ?? 'success'
  const text = said.length > 0 ? `Done. ${said.join(' ')}` : 'Nothing new.'
  // Shape from the SDK docs: { tool_name, tool_use_id, tool_input }.
  const permission_denials = (env.FAKE_P_DENY ?? '')
    .split(',')
    .filter(Boolean)
    .map((tool_name, i) => ({ tool_name, tool_use_id: `toolu_d${i}`, tool_input: {} }))
  if (kind === 'success') out({ type: 'result', subtype: 'success', is_error: false, result: text, duration_ms: 5, num_turns: 2, session_id: sessionId, permission_denials })
  if (kind === 'is_error') out({ type: 'result', subtype: 'success', is_error: true, result: 'API Error: 529 overloaded', duration_ms: 5, session_id: sessionId })
  if (kind === 'error_during_execution') out({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['tool crashed'], duration_ms: 5, session_id: sessionId })
  if (env.FAKE_P_STDERR) process.stderr.write(env.FAKE_P_STDERR)
  process.exitCode = Number(env.FAKE_P_EXIT ?? 0)
}
