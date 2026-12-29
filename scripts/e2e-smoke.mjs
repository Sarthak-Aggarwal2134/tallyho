// Dev-only end-to-end check: builds the app and runs the real start flow against the fake claude.
// Usage: npm run e2e:smoke   (prints the app's TD_E2E line; exits non-zero on failure)
//        node scripts/e2e-smoke.mjs --matrix   the v1.1 screenshot matrix into out/e2e/v1.1/ (16 shots, see MATRIX)
//        node scripts/e2e-smoke.mjs --matrix --list   print the matrix's file names and stop
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const run = (cmd, args, cwd) => {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit' })
  if (r.status !== 0) process.exit(r.status ?? 1)
}

/**
 * The v1.1 screenshot matrix: 4 themes x 3 layouts at 1440x900, 2 phone shots at 390x844 and 2 tour steps. Each shot is
 * one launch of the built app in a screenshot run (throwaway data folder, watcher held off; never your real profile).
 */
const THEMES = ['light', 'dark', 'thread', 'dracula']
const LAYOUTS = ['dashboard-first', 'side-by-side', 'flip']
const DESKTOP = '1440x900'
const PHONE = '390x844'
const MATRIX = [
  ...THEMES.flatMap((theme) => LAYOUTS.map((layout) => ({ name: `${theme}-${layout}.png`, env: { TD_SCREENSHOT_THEME_ID: theme, TD_SCREENSHOT_LAYOUT: layout, TD_SCREENSHOT_SIZE: DESKTOP } }))),
  ...['light', 'dark'].map((theme) => ({ name: `phone-${theme}.png`, env: { TD_SCREENSHOT_THEME_ID: theme, TD_SCREENSHOT_SIZE: PHONE } })),
  ...[1, 6].map((step) => ({ name: `tour-${step}.png`, env: { TD_SCREENSHOT_THEME_ID: 'thread', TD_SCREENSHOT_SIZE: DESKTOP, TD_SCREENSHOT_TOUR: String(step) } }))
]

if (process.argv.includes('--matrix')) {
  if (process.argv.includes('--list')) {
    console.log(MATRIX.map((m) => m.name).join('\n'))
    process.exit(0)
  }
  runMatrix()
} else {
  runSmoke()
}

function runMatrix() {
  run('npx', ['electron-vite', 'build'], root)
  const dir = join(root, 'out', 'e2e', 'v1.1')
  mkdirSync(dir, { recursive: true })
  const env = { ...process.env }
  // A matrix run is a screenshot run, never a plain launch: no watcher, and a throwaway data folder.
  for (const k of Object.keys(env)) if (k.startsWith('TD_')) delete env[k]
  for (const m of MATRIX) {
    const r = spawnSync(join(root, 'node_modules/.bin/electron'), ['.'], {
      cwd: root,
      env: { ...env, TD_SCREENSHOT: join(dir, m.name), ...m.env },
      stdio: 'inherit',
      timeout: 90_000
    })
    if (r.status !== 0) {
      console.error(`matrix shot ${m.name} failed`)
      process.exit(r.status ?? 1)
    }
  }
  console.log(`matrix: ${MATRIX.length} shots in ${dir}`)
}

function runSmoke() {
  run('npx', ['electron-vite', 'build'], root)

  const tmp = mkdtempSync(join(tmpdir(), 'td-e2e-'))
  const repo = join(tmp, 'repo')
  run('git', ['init', '-q', '-b', 'main', repo], root)
  writeFileSync(join(repo, 'a.txt'), 'a')
  run('git', ['-C', repo, 'add', '.'], root)
  run('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'init'], root)

  // The app runs `claude --version` first, so the wrapper answers it and otherwise becomes the fake.
  const wrapper = join(tmp, 'claude')
  writeFileSync(
    wrapper,
    `#!/usr/bin/env node
  if (process.argv[2] === '--version') {
    console.log('2.1.352 (Claude Code)')
  } else {
    await import(${JSON.stringify(join(root, 'tests/fake-claude/fake-claude.mjs'))})
}
  `
  )
  chmodSync(wrapper, 0o755)
  // Wrapper must be ESM for top-level await.
  writeFileSync(join(tmp, 'package.json'), '{"type":"module"}')

  // Build output (M14): a smoke run must never overwrite the tracked screenshots under docs.
  const shots = join(root, 'out', 'e2e')
  const shot = join(shots, 'task-9-e2e.png')
  const agentsShot = join(shots, 'task-11-agents.png')
  const child = spawn(join(root, 'node_modules/.bin/electron'), ['.'], {
    cwd: root,
    env: { ...process.env, TD_E2E: '1', TD_E2E_CLAUDE: wrapper, TD_E2E_REPO: repo, TD_E2E_SHOT: shot, TD_E2E_SHOT_AGENTS: agentsShot },
    stdio: ['ignore', 'pipe', 'inherit']
  })
  let out = ''
  child.stdout.on('data', (d) => {
    out += d
    process.stdout.write(d)
  })
  const timer = setTimeout(() => child.kill('SIGKILL'), 90_000)
  child.on('exit', (code) => {
    clearTimeout(timer)
    process.exit(code === 0 && /^TD_E2E ok /m.test(out) ? 0 : 1)
  })
}
