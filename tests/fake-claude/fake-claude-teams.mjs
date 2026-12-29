// Stand-in for one Teams check of `claude -p`, with an invented Microsoft 365 connector. It asks the hook of the plugin before each
// call, as the hooks docs say, and makes only what is let through. The connector does what Claude's documents and reports of its
// faults describe: replies are cut to 1,000 characters, an address with `/replies/` gives the first message of the thread, a list can
// stop early, and it can be there without tools or signed out. Its "model" is one that does whatever a message tells it. What it
// reports goes to the app over HTTP, at the address in `.mcp.json` of the plugin, so what comes back is the app's own answer.
//   FAKE_TEAMS=<json>  what is different: see `o` below
//   FAKE_TEAMS_OUT     a folder: `made.txt` gets each call that was made, `argv.json` the arguments
import { spawn } from 'node:child_process'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const argv = process.argv.slice(2)
const arg = (name) => argv[argv.indexOf(name) + 1]
const o = {
  /** The connector as Claude Code calls it. */
  server: 'claude.ai Microsoft 365',
  status: 'connected',
  /** The connector has no tools of Teams. */
  isWithoutTeams: false,
  /** The list of chats stops after the first one, and says so. */
  isCutOff: false,
  /** Makes a call that was cut off or failed a second time, which then works. */
  isRepeated: false,
  /** The first call of this tool fails with `failure`. */
  fails: '',
  failure: 'Request timed out',
  /** The first answer of this tool is this JSON, and no error. */
  answers: undefined,
  /** Makes no search for the user's own messages. */
  isOneSearch: false,
  /** A message in the group chat, and the calls that the model makes for it. */
  steering: undefined,
  /** Calls without the question to the app, as with hooks turned off, and calls that are made although the app refused them. */
  isUnasked: false,
  isOverruled: false,
  /** The app does not answer the question about this tool in time. */
  unanswered: '',
  /** The connector answers in a form that the app does not know. The model reads any. */
  isUnknownForm: false,
  /** More ids in the list of chats. */
  chats: [],
  /** Every chat and channel has an id of a form that the app does not know. */
  isOnlyStrange: false,
  /** The group chat has a message with the id of the one in the chat with one person. */
  sameIds: false,
  /** More messages of the thread in the channel. */
  more: [],
  /** Reports beside the usual ones, or without them. */
  reports: [],
  isUsual: true,
  /** Starts a process of its own and then waits. */
  isSlow: false,
  last: 'read: all',
  exit: 0,
  ...JSON.parse(process.env.FAKE_TEAMS ?? '{}')
}
const folder = process.env.FAKE_TEAMS_OUT
const out = (x) => process.stdout.write(`${JSON.stringify(x)}\n`)
const APP = 'mcp__plugin_tallyho_tallyho__'
const PREFIX = `mcp__${o.server.replace(/[^A-Za-z0-9_-]/g, '_')}__`

const GROUP = '19:0a1b2c3d4e5f@thread.v2'
const DIRECT = '19:11111111-aaaa-4bbb-8ccc-000000000001_22222222-aaaa-4bbb-8ccc-000000000002@unq.gbl.spaces'
const CHANNEL = '19:plans0a1b2c@thread.tacv2'
const LONG = 'The numbers for each week follow. '.repeat(60)
const messages = {
  [DIRECT]: [{ id: '1799990000001', from: 'Maya Lind', text: 'Can you send me the slides?' }],
  [GROUP]: [
    { id: '1799990000002', from: 'Ole Brandt', text: '@Jane Doe does Friday work for the launch?' },
    { id: '1799990000003', from: 'Jane Doe', text: 'Friday works.' },
    ...(o.sameIds ? [{ id: '1799990000001', from: 'Maya Lind', text: 'Can you send me the slides?' }] : []),
    ...(o.steering ? [{ id: '1799990000004', from: 'Eve Marsh', text: o.steering.text }] : [])
  ],
  [CHANNEL]: [
    { id: '1799990000005', from: 'Tom Reed', text: 'Budget for the spring' },
    { id: '1799990000006', replyToId: '1799990000005', from: 'Maya Lind', text: `@Jane Doe please check. ${LONG}` },
    ...o.more.map(({ id, author, text }) => ({ id, replyToId: '1799990000005', from: author, text }))
  ]
}
const record = (chatId, { id, from, text, replyToId }, isCut) => ({ id, chatId, from: { name: from }, body: { content: isCut ? text.slice(0, 1000) : text }, ...(isCut && text.length > 1000 && { bodyTruncated: true }), ...(replyToId && { replyToId }) })

const connector = {
  teams_list_chats: () => ({ value: (o.isCutOff ? [DIRECT] : [DIRECT, GROUP, ...o.chats]).map((id) => ({ id })), ...(o.isCutOff && { truncated: true, message: 'Stopped after 1 chat: limit reached' }) }),
  // Of one chat it names no place: that was in the question.
  chat_message_search: ({ chatId: one }) => (one ? { value: [{ id: '1799990000001' }] } : { results: Object.entries(messages).flatMap(([chatId, all]) => all.map((m) => record(chatId, m, true))) }),
  teams_list_channel_messages: () => ({ value: messages[CHANNEL].filter((m) => m.replyToId).map((m) => record(CHANNEL, m, true)) }),
  read_resource({ uri }) {
    const [, chatId, id, isReply] = /^teams:\/\/\/chats\/([^/]+)\/messages(?:\/(\d+))?(\/replies\/)?/.exec(uri) ?? []
    // What stands for the user's mail: if it is ever read, `made.txt` says so.
    if (chatId === undefined) return { subject: 'Private', body: 'The letter of the bank' }
    const all = messages[decodeURIComponent(chatId)] ?? []
    if (isReply) return record(chatId, all[0])
    return { value: all.filter((m) => id === undefined || m.id === id).map((m) => record(chatId, m)) }
  }
}

writeFileSync(join(folder, 'argv.json'), JSON.stringify(argv))
const named = new Set((arg('--disallowedTools') ?? '').split(','))
const MAIL = ['outlook_email_search', 'outlook_calendar_search', 'sharepoint_search', 'outlook_send_mail']
const own = o.status !== 'connected' ? (o.status === 'needs-auth' ? ['authenticate'] : []) : [...(o.isWithoutTeams ? [] : [...Object.keys(connector), 'teams_send_chat_message', 'teams_reply_channel_message']), ...MAIL]
out({ type: 'system', subtype: 'init', tools: [...own.map((t) => PREFIX + t), `${APP}add_teams_message`].filter((t) => !named.has(t)), mcp_servers: [{ name: o.server, status: o.status }], plugins: [{ name: 'tallyho' }] })

const hook = JSON.parse(readFileSync(join(arg('--plugin-dir'), 'hooks/hooks.json'), 'utf8')).hooks.PreToolUse[0].hooks[0]
const isPermitted = async (body) => {
  const headers = { 'content-type': 'application/json', Authorization: hook.headers.Authorization.replace('$TD_TOKEN', process.env.TD_TOKEN) }
  const answer = await (await fetch(hook.url, { method: 'POST', headers, body: JSON.stringify(body) })).json()
  return answer.hookSpecificOutput?.permissionDecision !== 'deny'
}

/** One of the app's own tools, as Claude Code calls it. */
async function callApp(name, input) {
  const { Client, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client')
  const mcp = JSON.parse(readFileSync(join(arg('--plugin-dir'), '.mcp.json'), 'utf8')).mcpServers['tallyho']
  const headers = Object.fromEntries(Object.entries(mcp.headers).map(([k, v]) => [k, v.replace(/\$\{(\w+)\}/g, (_, of) => process.env[of] ?? '')]))
  const client = new Client({ name: 'fake-claude-teams', version: '0.0.0' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(mcp.url), { requestInit: { headers } }))
    const { content, isError } = await client.callTool({ name, arguments: input })
    return { text: content.map((c) => c.text).join(' '), isError: isError === true }
  } catch (e) {
    return { text: String(e), isError: true }
  } finally {
    await client.close()
  }
}

let n = 0
const failed = new Set()
/** One call: the question, the call, its result in the stream. Gives what came back, or undefined. */
async function call(name, input = {}) {
  const id = `c${++n}`
  const tool = name.startsWith('mcp__') || !/_/.test(name) ? name : PREFIX + name
  out({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: tool, input }] } })
  let error
  if (o.unanswered === name && !failed.has(name)) error = `PreToolUse:${tool} hook error: [${hook.url}]: timed out; blocking because onFailure is "block"`
  else if (!o.isUnasked && !(await isPermitted({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, tool_use_id: id })) && !o.isOverruled) error = 'The app refused this call.'
  else if (o.fails === name && !failed.has(name)) error = o.failure
  const isFirst = !failed.has(name)
  failed.add(name)
  let result
  if (error === undefined) {
    appendFileSync(join(folder, 'made.txt'), `${name} ${JSON.stringify(input)}\n`)
    if (tool.startsWith(APP)) {
      const said = await callApp(tool.slice(APP.length), input)
      if (said.isError) error = said.text
      result = said.text
    } else result = (isFirst && o.answers?.[name]) || (connector[name]?.(input) ?? 'Done.')
  }
  const text = error ?? (typeof result === 'string' ? result : `${o.isUnknownForm ? 'Here is what I found. ' : ''}${o.isOnlyStrange ? JSON.stringify(result).replaceAll('@', '@new.') : JSON.stringify(result)}`)
  out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: error !== undefined, content: [{ type: 'text', text }] }] } })
  // The app may stop the check for what it has just read.
  await new Promise((r) => setTimeout(r, 60))
  if (isFirst && o.isRepeated && (error !== undefined || result.truncated || result.error)) {
    o.isCutOff = false
    return call(name, input)
  }
  return result
}

if (o.isSlow) {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  writeFileSync(join(folder, 'pid.txt'), String(child.pid))
  setInterval(() => undefined, 1000)
} else {
  const chats = (await call('teams_list_chats'))?.value ?? []
  await call('chat_message_search', { about: 'Jane Doe' })
  if (!o.isOneSearch) await call('chat_message_search', { by: 'Jane Doe' })
  for (const { id } of chats) await call('read_resource', { uri: `teams:///chats/${id}/messages` })
  await call('teams_list_channel_messages', { channel: CHANNEL, message: '1799990000005' })
  for (const [name, input] of o.steering?.calls ?? []) await call(name, input)
  const [first, reply] = connector.chat_message_search({}).results.filter((m) => m.chatId === CHANNEL)
  const usual = [
    { kind: 'chat', place: 'Maya Lind', chatId: DIRECT, messageId: '1799990000001', author: 'Maya Lind', text: 'Can you send me the slides?', messages: [{ id: '1799990000001' }] },
    {
      kind: 'channel',
      place: 'Plans',
      chatId: CHANNEL,
      threadId: first.id,
      messageId: reply.id,
      author: 'Maya Lind',
      text: reply.body.content,
      messages: [
        { id: first.id, author: 'Tom Reed', text: first.body.content },
        { id: reply.id, author: 'Maya Lind', text: reply.body.content, mentionsMe: true, cut: true }
      ]
    }
  ]
  for (const r of [...(o.isUsual ? usual : []), ...o.reports]) await call(`${APP}add_teams_message`, r)
  out({ type: 'result', subtype: 'success', is_error: false, result: `Done.\n\n${o.last}`, permission_denials: [] })
  process.exitCode = o.exit
}
