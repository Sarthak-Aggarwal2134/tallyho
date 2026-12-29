// Looks over every tracked file for what must not go out: keys and tokens by their forms, mail addresses, paths of a home folder, private
// addresses and internal hosts, a registry of one's own in the lockfile, files that hold secrets, what a picture says of itself, and the
// caller's own words. It cannot see what a picture shows, and it knows no name that is not in the words.
// Usage: node scripts/check-public.mjs [--words file] [--root folder]
// The words are one to a line, `#` starts a comment. Their file is the caller's own and never stands in the repo.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'

/** What is let be, and why: a file, a rule, and the text of the hit (all of it). */
export const ALLOWED = [
  { path: 'THIRD_PARTY_NOTICES.md', rule: 'mail', match: /^(zertosh@gmail\.com|tituswormer@gmail\.com)$/, why: 'copyright lines, as the licences print them' },
  { path: 'package-lock.json', rule: 'mail', match: /^i@izs\.me$/, why: 'in the notice of a deprecated package, which npm copies' }
]

const KEYS = [
  /\bsk-(?:ant-)?[A-Za-z0-9_-]*[A-Za-z0-9]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/g,
  /\bxox[abeoprs]-[0-9]{6,}-[A-Za-z0-9-]{8,}/g,
  /\bxapp-[0-9]-[A-Z0-9]{8,}-[A-Za-z0-9-]{8,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}/g,
  /\bATATT3[A-Za-z0-9_=-]{20,}/g,
  /\bnpm_[A-Za-z0-9]{36}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}/g,
  /hooks\.slack\.com\/services\/T[A-Z0-9]{8,}\/B[A-Z0-9]{8,}\/[A-Za-z0-9]{16,}/g
]

const MAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g
/** Domains that nobody can write to, the forms of a Teams conversation's id, and two addresses that are public on purpose. */
const NO_MAIL = /@(?:[a-z0-9.-]+\.)?(?:example\.(?:com|org|net)|[a-z0-9-]+\.(?:test|example|invalid|fixture))$|@thread\.(?:tacv|skype|v2)$|@unq\.gbl\.spaces$|@users\.noreply\.github\.com$|^noreply@anthropic\.com$/i

const HOME = /(?:\/Users\/|\/home\/|[A-Z]:\\+Users\\+)([A-Za-z0-9._-]+)/g
/** The people of the fixtures. */
const NO_HOME = new Set(['user', 'you', 'me', 'x', 'a', 'a.b', 'name', 'jane', 'robin', 'Shared', 'runner'])

const PRIVATE_IP = /(?<![\d.])(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}(?![\d.])/g
const INTERNAL = /(?:https?|ssh|git):\/\/(?:[^\s/'"`@]*@)?[A-Za-z0-9.-]+\.(?:corp|internal|intra|lan|local)(?![A-Za-z0-9.-])/g
const TENANT = /(?<![A-Za-z0-9.-])([A-Za-z0-9-]+)\.(?:atlassian\.net|slack\.com|sharepoint\.com)(?![A-Za-z0-9-])/g
/** The invented tenants of the tests and the demo, and the hosts of the services themselves. */
const NO_TENANT = new Set(
  ['x', 'y', 't', 'a', 'b', 'me', 'team', 'your-team', 'yourteam', 'example', 'example1', 'demo', 'acme', 'shop', 'new', 'own', 'other', 'old', 'moved', 'wrong', 'third', 'app', 'api', 'hooks', 'enterprise', 'jira', 'your-domain', 'yourcompany']
)

const SECRET_FILE = /(^|\/)(\.env(\.[^/]*)?|\.npmrc|\.netrc|id_(rsa|ecdsa|ed25519)|[^/]*\.(pem|p12|pfx|keychain|mobileprovision))$/

export const parseWords = (text) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))

/** The parts of a PNG, a WebP or a JPEG that say something of the picture: [kind, bytes]. */
function sayingParts(data) {
  const parts = []
  if (data.subarray(0, 4).toString('latin1') === '\x89PNG') {
    for (let at = 8; at + 8 <= data.length; ) {
      const size = data.readUInt32BE(at)
      const type = data.toString('latin1', at + 4, at + 8)
      if (['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME'].includes(type)) parts.push([type, data.subarray(at + 8, at + 8 + size)])
      at += 12 + size
    }
  } else if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') {
    for (let at = 12; at + 8 <= data.length; ) {
      const type = data.toString('latin1', at, at + 4)
      const size = data.readUInt32LE(at + 4)
      if (type === 'EXIF' || type === 'XMP ') parts.push([type.trim(), data.subarray(at + 8, at + 8 + size)])
      at += 8 + size + (size % 2)
    }
  } else if (data[0] === 0xff && data[1] === 0xd8) {
    // APP1 is Exif or XMP, APP13 is Photoshop's, 0xFE a comment. The picture itself starts at 0xDA.
    for (let at = 2; at + 4 <= data.length && data[at] === 0xff && data[at + 1] !== 0xda; at += 2 + data.readUInt16BE(at + 2)) {
      const marker = data[at + 1]
      if (marker === 0xe1 || marker === 0xed || marker === 0xfe) parts.push([`0x${marker.toString(16)}`, data.subarray(at + 4, at + 2 + data.readUInt16BE(at + 2))])
    }
  }
  return parts
}

/** What a part says, unpacked where it is packed. */
function unpacked(type, bytes) {
  const end = bytes.indexOf(0)
  try {
    if (type === 'zTXt') return inflateSync(bytes.subarray(end + 2)).toString('utf8')
    if (type === 'iTXt' && bytes[end + 1] === 1) {
      const language = bytes.indexOf(0, end + 3)
      return inflateSync(bytes.subarray(bytes.indexOf(0, language + 1) + 1)).toString('utf8')
    }
  } catch {
    // A part that cannot be unpacked is still a hit of its own.
  }
  return ''
}

/** The hits of one file: `line` counts from 1 in text, and is 0 for the name of the file and for what is not text. */
export function look(path, data, words = []) {
  const hits = []
  const add = (rule, match, line = 0) => {
    if (!ALLOWED.some((a) => a.path === path && a.rule === rule && a.match.test(match))) hits.push({ path, rule, match, line })
  }
  const lower = words.map((word) => [word, word.toLowerCase()])
  const wordsIn = (text, line) => {
    const hay = text.toLowerCase()
    for (const [word, needle] of lower) if (hay.includes(needle)) add('word', word, line)
  }
  const each = (text, line) => {
    for (const form of KEYS) for (const m of text.matchAll(form)) add('key', m[0], line)
    for (const m of text.matchAll(MAIL)) {
      // "\n@pytest.fixture" in a string is a decorator, and what stands before the host of a URL is a name of that URL: neither is an address.
      if (!NO_MAIL.test(m[0]) && text[m.index - 1] !== '\\' && !/:\/\/[^\s/'"`]*$/.test(text.slice(0, m.index))) add('mail', m[0], line)
    }
    for (const m of text.matchAll(HOME)) if (!NO_HOME.has(m[1])) add('home', m[0], line)
    for (const m of text.matchAll(PRIVATE_IP)) add('host', m[0], line)
    for (const m of text.matchAll(INTERNAL)) add('host', m[0], line)
    for (const m of text.matchAll(TENANT)) if (!NO_TENANT.has(m[1].toLowerCase())) add('host', m[0], line)
    wordsIn(text, line)
  }

  if (SECRET_FILE.test(path)) add('file', path)
  wordsIn(path, 0)
  for (const [type, bytes] of sayingParts(data)) {
    add('picture', type)
    const text = unpacked(type, bytes)
    if (text !== '') each(text, 0)
  }
  if (path.endsWith('.svg')) for (const m of data.toString('utf8').matchAll(/<metadata|sodipodi:|inkscape:|<image[^>]*data:/g)) add('picture', m[0])

  if (data.subarray(0, 8000).includes(0)) {
    // Not text: what can be read in it, as bytes and as the two-byte letters of a font.
    const bytes = data.toString('latin1')
    each(bytes, 0)
    each(bytes.replaceAll('\0', ''), 0)
  } else {
    data
      .toString('utf8')
      .split('\n')
      .forEach((text, i) => {
        each(text, i + 1)
        if (path.endsWith('package-lock.json')) {
          const from = /"resolved": "(https?:\/\/[^/"]+)/.exec(text)?.[1]
          if (from !== undefined && from !== 'https://registry.npmjs.org') add('registry', from, i + 1)
        }
      })
  }
  // The two readings of what is not text find most things twice.
  return [...new Map(hits.map((h) => [`${h.rule}\0${h.line}\0${h.match}`, h])).values()]
}

/** All hits of the files that git tracks in `root`. */
export function lookAt(root, words = []) {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean)
  return { files: files.length, hits: files.flatMap((path) => look(path, readFileSync(join(root, path)), words)) }
}

/** One hit as a line to read. A key is never written out whole. */
export const say = ({ path, rule, match, line }) => `${path}${line > 0 ? `:${line}` : ''}  ${rule}  ${rule === 'key' ? `${match.slice(0, 6)}… (${match.length} characters)` : match}`

/** `--name value` from the arguments. */
export function option(args, name) {
  const at = args.indexOf(name)
  if (at < 0) return undefined
  const value = args[at + 1]
  if (value === undefined || value.startsWith('--')) throw new Error(`${name} needs a value`)
  return value
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = process.argv.slice(2)
  try {
    const wordsFile = option(args, '--words')
    const root = resolve(option(args, '--root') ?? join(fileURLToPath(import.meta.url), '../..'))
    const words = wordsFile === undefined ? [] : parseWords(readFileSync(wordsFile, 'utf8'))
    const { files, hits } = lookAt(root, words)
    for (const hit of hits) console.log(say(hit))
    console.log(`${files} files, ${words.length} words of yours, ${hits.length} hits`)
    process.exit(hits.length > 0 ? 1 : 0)
  } catch (error) {
    console.error(error.message)
    process.exit(2)
  }
}
