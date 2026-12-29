// Fails when THIRD_PARTY_NOTICES.md leaves out a production dependency or one of their licences, a grammar that is built into the app
// (src/main/codeIndex/grammars.json), or the source of a built-in theme palette (a `source: 'https://…'` in src/shared/themes/builtins.ts).
// Usage: node scripts/check-notices.mjs [path-to-notices-file]
// CHECK_NOTICES_ROOT=<dir> checks another project (the tests use it).
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(process.env.CHECK_NOTICES_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..'))
const noticesPath = process.argv[2] ?? join(root, 'THIRD_PARTY_NOTICES.md')
const notices = readFileSync(noticesPath, 'utf8')
/** A synchronous spawn cannot be interrupted from outside, so it carries its own limit. */
const NPM_TIMEOUT_MS = 30_000

// npm exits non-zero for extraneous or missing packages but still prints the tree.
const ls = spawnSync('npm', ['ls', '--omit=dev', '--all', '--json'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: NPM_TIMEOUT_MS })
if (ls.error) {
  console.error(`\`npm ls\` did not finish: ${ls.error.code === 'ETIMEDOUT' ? `no answer within ${NPM_TIMEOUT_MS / 1000} s` : ls.error.message}`)
  process.exit(2)
}
let tree
try {
  tree = JSON.parse(ls.stdout)
} catch {
  console.error('Could not read the dependency tree from `npm ls`.')
  process.exit(2)
}

/** Where `name` is installed as seen from `fromDir`: Node's own lookup, else node_modules folders walking up (a package may not export its package.json). */
function packageJsonOf(name, fromDir) {
  try {
    return createRequire(join(fromDir, 'noop.js')).resolve(`${name}/package.json`)
  } catch {
    for (let dir = fromDir; ; dir = dirname(dir)) {
      const candidate = join(dir, 'node_modules', name, 'package.json')
      if (existsSync(candidate)) return candidate
      if (dirname(dir) === dir) return null
    }
  }
}

/** name -> { version, licence }, for every installed production package. @types/* are type-only and never ship; extraneous ones are not dependencies. */
const packages = new Map()
const unresolved = []
function walk(node, fromDir) {
  for (const [name, dep] of Object.entries(node.dependencies ?? {})) {
    if (dep.extraneous || !dep.version || name.startsWith('@types/')) continue
    const pkgJson = packageJsonOf(name, fromDir)
    if (pkgJson === null) {
      unresolved.push(`${name}@${dep.version}`)
      continue
    }
    if (!packages.has(name)) {
      const json = JSON.parse(readFileSync(pkgJson, 'utf8'))
      const licence = typeof json.license === 'string' ? json.license : JSON.stringify(json.licenses ?? json.license ?? 'UNKNOWN')
      packages.set(name, { version: dep.version, licence })
    }
    walk(dep, dirname(pkgJson))
  }
}
walk(tree, root)
if (unresolved.length > 0) {
  console.error(`Could not find the installed package.json of: ${[...new Set(unresolved)].join(', ')}. Run npm ci and try again.`)
  process.exit(2)
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
/** The name stands alone: not part of a longer package name or word. */
const named = (name) => new RegExp(`(^|[^\\w@/.-])${escape(name)}(?![\\w/-])`, 'm').test(notices)

const missingPackages = []
const licences = new Map()
for (const name of [...packages.keys()].sort()) {
  const { version, licence } = packages.get(name)
  licences.set(licence, [...(licences.get(licence) ?? []), name])
  if (!named(name)) missingPackages.push(`${name}@${version} (${licence})`)
}
// "EPL-2.0 OR GPL-3.0-or-later": each identifier must appear somewhere in the notices.
const missingLicences = [...licences.keys()].flatMap((l) => l.split(/\s+(?:OR|AND)\s+|[()]/).map((x) => x.trim()).filter(Boolean)).filter((id, i, all) => all.indexOf(id) === i && !notices.includes(id))

// Built-in themes with a third-party `source` URL need a notice naming that URL. Our own themes carry no URL.
const themesFile = join(root, 'src/shared/themes/builtins.ts')
const missingThemes = []
if (existsSync(themesFile)) {
  for (const block of readFileSync(themesFile, 'utf8').split(/^const \w+: Theme = \{/m).slice(1)) {
    const name = /^\s*name: '([^']+)'/m.exec(block)?.[1]
    const source = /^\s*source: '(https?:\/\/[^']+)'/m.exec(block)?.[1]
    if (name && source && !notices.includes(source)) missingThemes.push(`${name} (${source})`)
  }
}

// The grammars come from a package that is only needed for the build, so `npm ls` does not have them.
const grammarsFile = join(root, 'src/main/codeIndex/grammars.json')
const missingGrammars = []
if (existsSync(grammarsFile)) {
  for (const { name, source, licence } of JSON.parse(readFileSync(grammarsFile, 'utf8'))) {
    const row = notices.split('\n').find((line) => line.includes(`\`tree-sitter-${name}.wasm\``) && line.includes(source))
    if (!row?.includes(`| ${licence} |`)) missingGrammars.push(`tree-sitter-${name}.wasm (${licence}, ${source})`)
  }
}

console.log(`${packages.size} production packages, licences: ${[...licences.keys()].sort().join(', ')}`)
if (missingPackages.length > 0) console.error(`Not named in ${noticesPath}:\n  ${missingPackages.join('\n  ')}`)
if (missingGrammars.length > 0) console.error(`Grammars with no notice in ${noticesPath}:\n  ${missingGrammars.join('\n  ')}`)
if (missingThemes.length > 0) console.error(`Built-in themes with no notice in ${noticesPath}:\n  ${missingThemes.join('\n  ')}`)
if (missingLicences.length > 0) console.error(`Licences not mentioned in ${noticesPath}: ${missingLicences.join(', ')}`)
process.exit(missingPackages.length + missingLicences.length + missingThemes.length + missingGrammars.length > 0 ? 1 : 0)
