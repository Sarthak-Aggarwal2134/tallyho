import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const script = join(__dirname, '../scripts/check-notices.mjs')
// A synchronous spawn blocks the worker, so Vitest's own timeout could never fire: the spawn carries its own.
// Longer than the script's 30 s limit on `npm ls`, so the script reports a slow npm itself.
const SPAWN_TIMEOUT_MS = 45_000
const run = (args: string[], env: Record<string, string> = {}) =>
  spawnSync('node', [script, ...args], { cwd: join(__dirname, '..'), encoding: 'utf8', timeout: SPAWN_TIMEOUT_MS, env: { ...process.env, ...env } })

const writeJson = (path: string, value: unknown): void => writeFileSync(path, JSON.stringify(value))

describe('THIRD_PARTY_NOTICES.md', () => {
  it('names every production dependency and its licence', { timeout: 60_000 }, () => {
    const r = run([])
    expect(r.stderr + r.stdout).toContain('production packages')
    expect(r.status, r.stderr).toBe(0)
  })

  it('the check fails and names what is missing when a package is left out', { timeout: 60_000 }, () => {
    const file = join(mkdtempSync(join(tmpdir(), 'td-notices-')), 'N.md')
    writeFileSync(file, 'elkjs EPL-2.0\n')
    const r = run([file])
    expect(r.status).not.toBe(0)
    expect(r.stderr).toContain('react-compiler-runtime')
    expect(r.stderr).toContain('zod')
  })

  it('finds the licence of a package installed only under another package', { timeout: 60_000 }, () => {
    const root = mkdtempSync(join(tmpdir(), 'td-notices-root-'))
    writeJson(join(root, 'package.json'), { name: 'app', version: '1.0.0', dependencies: { outer: '1.0.0' } })
    mkdirSync(join(root, 'node_modules', 'outer', 'node_modules', 'inner'), { recursive: true })
    writeJson(join(root, 'node_modules', 'outer', 'package.json'), { name: 'outer', version: '1.0.0', license: 'MIT', dependencies: { inner: '2.0.0' } })
    writeJson(join(root, 'node_modules', 'outer', 'node_modules', 'inner', 'package.json'), { name: 'inner', version: '2.0.0', license: 'ISC' })
    const notices = join(root, 'N.md')
    writeFileSync(notices, 'outer MIT\ninner ISC\n')
    const r = run([notices], { CHECK_NOTICES_ROOT: root })
    expect(r.stdout).toContain('2 production packages, licences: ISC, MIT')
    expect(r.status, r.stderr).toBe(0)
  })

  it('the check fails and names a built-in theme whose palette has no notice', { timeout: 60_000 }, () => {
    const real = readFileSync(join(__dirname, '../THIRD_PARTY_NOTICES.md'), 'utf8')
    const file = join(mkdtempSync(join(tmpdir(), 'td-notices-')), 'N.md')
    writeFileSync(file, real.split('https://github.com/dracula/dracula-theme').join('(removed)'))
    const r = run([file])
    expect(r.status).not.toBe(0)
    expect(r.stderr).toContain('Dracula')
  })

  it('the check fails and names a grammar of the code index that has no notice', { timeout: 60_000 }, () => {
    const real = readFileSync(join(__dirname, '../THIRD_PARTY_NOTICES.md'), 'utf8')
    const file = join(mkdtempSync(join(tmpdir(), 'td-notices-')), 'N.md')
    writeFileSync(file, real.replace('`tree-sitter-rust.wasm`', '(removed)'))
    const r = run([file])
    expect(r.status).not.toBe(0)
    expect(r.stderr).toContain('tree-sitter-rust.wasm (MIT')
    expect(r.stderr).not.toContain('tree-sitter-go.wasm')
  })
})
