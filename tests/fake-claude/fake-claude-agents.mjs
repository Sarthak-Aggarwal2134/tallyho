// Stand-in for `claude agents --json`, Claude Code's own list of its sessions for scripts. What it does says the JSON file in FAKE_AGENTS:
//   list      what it prints: a list is printed as JSON, a text as it is
//   old       a version without that option: it ends with an error, and prints what a private name could stand in
//   slow      it says nothing for so many ms
//   runs      what it was started with: { argv, cwd, env }, the names of the environment alone
import { readFileSync, writeFileSync } from 'node:fs'

const file = process.env.FAKE_AGENTS
const s = JSON.parse(readFileSync(file, 'utf8'))
s.runs = [...(s.runs ?? []), { argv: process.argv.slice(2), cwd: process.cwd(), env: Object.keys(process.env) }]
writeFileSync(file, JSON.stringify(s))
if (s.old) {
  process.stderr.write("error: unknown option '--json' in /Users/robin/secret-project\n")
  process.exit(1)
}
setTimeout(() => process.stdout.write(typeof s.list === 'string' ? s.list : JSON.stringify(s.list)), s.slow ?? 0)
