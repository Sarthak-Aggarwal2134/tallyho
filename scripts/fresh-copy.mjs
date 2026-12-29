// Makes the repo that goes out: a folder with exactly the tracked files of a commit, without .superpowers, and one first commit. None of
// the old history comes along. The look of check-public.mjs runs on it, and where it finds something no commit is made. It never pushes
// and sets no remote.
// Usage: node scripts/fresh-copy.mjs <new folder> --author "Name <address>" [--commit <commit>] [--words file]
// The author is named by the caller, so that no address of the caller's git settings goes out unseen.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { look, lookAt, option, parseWords, say } from './check-public.mjs'

export function freshCopy({ root, to, author, commit = 'HEAD', words = [] }) {
  const who = /^\s*([^<>]+?)\s*<([^<>\s]+@[^<>\s]+)>\s*$/.exec(author ?? '')
  if (!who) throw new Error('--author "Name <address>" is needed')
  const bad = look('author', Buffer.from(author), words).filter((h) => h.rule === 'word')
  if (bad.length > 0) throw new Error(`the author has one of your words: ${bad.map((h) => h.match).join(', ')}`)

  const target = resolve(to)
  const real = existsSync(target) ? realpathSync(target) : join(realpathSync(dirname(target)), basename(target))
  const within = relative(realpathSync(root), real)
  if (within === '' || (within !== '..' && !within.startsWith(`..${sep}`))) throw new Error(`${target} is inside the repo`)
  if (existsSync(target) && readdirSync(target).length > 0) throw new Error(`${target} is not empty`)

  const env = { ...process.env, GIT_AUTHOR_NAME: who[1], GIT_AUTHOR_EMAIL: who[2], GIT_COMMITTER_NAME: who[1], GIT_COMMITTER_EMAIL: who[2] }
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const scratch = mkdtempSync(join(tmpdir(), 'tallyho-fresh-'))
  try {
    const tar = join(scratch, 'tracked.tar')
    git(root, 'archive', '--format=tar', `--output=${tar}`, commit, '--', '.', ':(exclude).superpowers')
    mkdirSync(target, { recursive: true })
    execFileSync('tar', ['-xf', tar, '-C', target])
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  // No template, so that no hook of the caller's comes along.
  git(target, 'init', '-q', '-b', 'main', '--template=')
  // -f: a tracked file can be one that .gitignore names.
  git(target, '-c', 'core.autocrlf=false', 'add', '-A', '-f')

  // What is staged has to be what the commit has, to the byte and the mode.
  const listed = (text) => text.split('\0').filter(Boolean).sort()
  const wanted = listed(git(root, 'ls-tree', '-r', '-z', commit))
    .map((line) => line.replace(/^(\d+) \w+ (\w+)\t/, '$1 $2 '))
    .filter((line) => !/^\d+ \w+ \.superpowers\//.test(line))
    .sort()
  const staged = listed(git(target, 'ls-files', '-s', '-z'))
    .map((line) => line.replace(/^(\d+) (\w+) \d\t/, '$1 $2 '))
    .sort()
  const differ = [...wanted.filter((l) => !staged.includes(l)), ...staged.filter((l) => !wanted.includes(l))]
  if (differ.length > 0) throw new Error(`the copy is not the commit:\n${differ.slice(0, 5).join('\n')}`)

  const { files, hits } = lookAt(target, words)
  if (hits.length === 0) git(target, '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', `Tallyho ${version(target)}`)
  return { files, hits }
}

const version = (folder) => {
  const path = join(folder, 'package.json')
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).version : ''
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = process.argv.slice(2)
  try {
    const to = args[0]
    if (to === undefined || to.startsWith('--')) throw new Error('usage: node scripts/fresh-copy.mjs <new folder> --author "Name <address>" [--commit <commit>] [--words file]')
    const wordsFile = option(args, '--words')
    const { files, hits } = freshCopy({
      root: resolve(fileURLToPath(import.meta.url), '../..'),
      to,
      author: option(args, '--author'),
      commit: option(args, '--commit'),
      words: wordsFile === undefined ? [] : parseWords(readFileSync(wordsFile, 'utf8'))
    })
    if (hits.length > 0) {
      console.error(`Stopped, no commit made. The first of ${hits.length} hits:\n${say(hits[0])}\nAll of them: node scripts/check-public.mjs --words … --root ${to}`)
      process.exit(1)
    }
    console.log(`${files} files in ${resolve(to)}, one commit, no remote. Nothing was pushed.`)
  } catch (error) {
    console.error(error.message)
    process.exit(2)
  }
}
