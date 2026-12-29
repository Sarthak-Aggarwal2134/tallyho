// A stand-in for GitHub's `gh`: it reaches no network. It writes down what it was started with, and answers from `answers.json` in its
// folder: the first entry whose `args` its arguments begin with. An entry with `once` is used one time.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [dir, ...args] = process.argv.slice(2)
const input = readFileSync(0, 'utf8')
appendFileSync(join(dir, 'calls.jsonl'), `${JSON.stringify({ args, input, cwd: process.cwd(), prompts: process.env.GH_PROMPT_DISABLED, repo: process.env.GH_REPO })}\n`)
const file = join(dir, 'answers.json')
const answers = JSON.parse(readFileSync(file, 'utf8'))
const at = answers.findIndex((a) => a.args.every((x, i) => args[i] === x) && (a.json === undefined || args.includes(a.json)))
const answer = answers[at]
if (answer?.once) writeFileSync(file, JSON.stringify(answers.filter((_, i) => i !== at)))
if (!answer) {
  process.stderr.write('the stand-in has no answer to this')
  process.exit(3)
}
// Not for ever: nobody ends it when the test is over first.
if (answer.hangs) setTimeout(() => undefined, 15_000)
else {
  process.stdout.write(answer.stdout ?? '')
  process.stderr.write(answer.stderr ?? '')
  process.exitCode = answer.code ?? 0
}
