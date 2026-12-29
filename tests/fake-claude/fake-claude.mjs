// Stand-in for the real `claude` binary in tests. Plain JS, no dependencies, works on plain pipes.
// Reads --plugin-dir, --session-id / --resume from argv and TD_TOKEN from env.
// FAKE_CLAUDE_TRUST=1 prints a trust banner first and waits for one line of input before the prompt banner.
// FAKE_CLAUDE_TRUST=<path> turns on bracketed paste, then asks, and makes that file: from then on the question is in the pipe. With
// FAKE_CLAUDE_SCREEN=<n> it prints n characters before it asks, and makes the file before those: a terminal holds only a few of them.
// FAKE_CLAUDE_TRUST=late turns on bracketed paste and asks only once it was given something, which goes nowhere.
// FAKE_CLAUDE_LINE=<path> prints one more line soon after the prompt, makes that file, and is quiet from then on.
import { readFileSync, writeFileSync, writeSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const argv = process.argv.slice(2)
const arg = (name) => {
  const i = argv.indexOf(name)
  return i === -1 ? undefined : argv[i + 1]
}
const pluginDir = arg('--plugin-dir')
const sessionId = arg('--session-id') ?? arg('--resume')
const token = process.env.TD_TOKEN ?? ''

const here = dirname(fileURLToPath(import.meta.url))
const fixtures = readFileSync(join(here, '../fixtures/hooks/spike-2026-12-21.jsonl'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l))
  .filter((f) => !f.event.startsWith('mcp:'))

const banner = () => {
  process.stdout.write(`FAKE-CLAUDE ready session=${sessionId} cwd=${process.cwd()} args=${JSON.stringify(argv)}\n> `)
  // Input is ready: like Claude Code's prompt, turn on bracketed paste (FAKE_CLAUDE_NO_BRACKETED=1 never does).
  if (process.env.FAKE_CLAUDE_NO_BRACKETED !== '1') process.stdout.write('\x1b[?2004h')
  const line = process.env.FAKE_CLAUDE_LINE
  if (line) {
    setTimeout(() => {
      writeSync(1, '\r\nOne more line\r\n')
      writeFileSync(line, '')
    }, 20)
  }
}

async function replay() {
  const hooks = JSON.parse(readFileSync(join(pluginDir, 'hooks', 'hooks.json'), 'utf8')).hooks
  let sent = 0
  for (const f of fixtures) {
    const url = hooks[f.event]?.[0]?.hooks?.[0]?.url
    if (!url) continue
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...f.body, session_id: sessionId })
    })
    if (res.ok) sent++
  }
  process.stdout.write(`\nFAKE-CLAUDE posted ${sent} events\n> `)
}

// Like the real Claude Code, read keys one by one: under a real pty the default line mode would echo and turn \r into \n.
if (process.stdin.isTTY) process.stdin.setRawMode(true)

let trustPending = Boolean(process.env.FAKE_CLAUDE_TRUST)
let asksLate = process.env.FAKE_CLAUDE_TRUST === 'late'
const asked = ['1', 'late'].includes(process.env.FAKE_CLAUDE_TRUST) ? undefined : process.env.FAKE_CLAUDE_TRUST
let buffer = ''

if (asksLate) {
  process.stdout.write('\x1b[?2004h')
} else if (asked) {
  const screen = 'x'.repeat(Number(process.env.FAKE_CLAUDE_SCREEN ?? 0))
  const question = 'Do you trust this folder? Yes, proceed / No, exit\n'
  process.stdout.write('\x1b[?2004h')
  setTimeout(() => {
    if (screen === '') writeSync(1, question)
    writeFileSync(asked, '')
    if (screen !== '') process.stdout.write(`${screen}${question}`)
  }, 20)
} else if (trustPending) {
  process.stdout.write('Do you trust this folder? Yes, proceed / No, exit\n')
} else {
  banner()
}

process.stdin.on('data', (chunk) => {
  const text = chunk.toString('utf8')
  process.stdout.write(`GOT ${JSON.stringify(text)}\n`)
  if (asksLate) {
    asksLate = false
    process.stdout.write('Do you trust this folder? Yes, proceed / No, exit\n')
    return
  }
  buffer += text
  // Test hooks: input containing these markers makes the fake behave like a real session would.
  if (text.includes('MENTION-TRUST')) process.stdout.write('\nwe could ask whether to trust this folder\n')
  if (trustPending) {
    if (/[\r\n]/.test(buffer)) {
      trustPending = false
      buffer = ''
      banner()
    }
    return
  }
  let i
  while ((i = buffer.indexOf('\r')) !== -1) {
    const line = buffer.slice(0, i)
    buffer = buffer.slice(i + 1)
    // A prefilled paste sits in the input box, so "/exit" typed after it still ends the line with /exit.
    if (line.trim().endsWith('/exit')) process.exit(0)
    void replay().catch((e) => process.stdout.write(`FAKE-CLAUDE replay failed: ${e}\n`))
  }
})
process.stdin.on('end', () => process.exit(0))
