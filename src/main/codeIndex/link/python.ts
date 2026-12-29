// How Python finds a name: packages and modules of the repo, `from x import *`, and what the language brings along.
import { folderOf, join, type Repo, upFrom } from './repo'
import { type Evaluator, type Found, type Known, type LinkedFile, NONE, OUTSIDE, PLAIN, type Rules, UNKNOWN, type Val, type Value } from './values'

const words = (text: string): ReadonlySet<string> => new Set(text.split(/\s+/))

/** Modules of Python itself. What comes back from most of them is nothing of the repo. */
const OWN_MODULES = words(
  `__future__ abc argparse array ast asyncio atexit base64 binascii bisect builtins bz2 calendar cgi cmath cmd code codecs collections colorsys compileall concurrent configparser contextlib contextvars copy copyreg cProfile csv ctypes curses dataclasses datetime dbm decimal difflib dis doctest email encodings ensurepip enum errno faulthandler fcntl filecmp fileinput fnmatch fractions ftplib functools gc getopt getpass gettext glob graphlib grp gzip hashlib heapq hmac html http imaplib importlib inspect io ipaddress itertools json keyword linecache locale logging lzma mailbox marshal math mimetypes mmap modulefinder multiprocessing netrc numbers operator optparse os pathlib pdb pickle pickletools pkgutil platform plistlib poplib posixpath pprint profile pstats pty pwd py_compile pyclbr pydoc queue quopri random re readline reprlib resource runpy sched secrets select selectors shelve shlex shutil signal site smtplib socket socketserver sqlite3 ssl stat statistics string stringprep struct subprocess symtable sys sysconfig syslog tarfile tempfile termios textwrap threading time timeit tkinter token tokenize tomllib trace traceback tracemalloc tty turtle types typing typing_extensions unicodedata unittest urllib uuid venv warnings wave weakref webbrowser winreg wsgiref xml xmlrpc zipapp zipfile zipimport zlib zoneinfo`
)
/** These give back what they were given. */
const PASSES_ON = words('asyncio builtins collections concurrent contextlib contextvars copy dataclasses functools importlib inspect itertools operator queue random types typing typing_extensions unittest weakref')
const BUILT_IN = words(
  'abs aiter all anext any ascii bin bool breakpoint bytearray bytes callable chr compile complex delattr dict dir divmod enumerate eval exec filter float format frozenset getattr globals hasattr hash help hex id input int isinstance issubclass iter len list locals map max memoryview min next object oct open ord pow print property range repr reversed round set setattr slice sorted staticmethod classmethod str sum super tuple type vars zip __import__ __name__ __file__ __doc__ NotImplemented Ellipsis self cls'
)

const listOf = (of: Value): Val => ({ v: 'list', of })

/** Functions of the language through which something of the repo passes. */
function builtIn(e: () => Evaluator, name: string): Value {
  const gives = (work: (args: Value[]) => Value): Val => ({ v: 'native', gives: work })
  if (['list', 'set', 'sorted', 'reversed', 'frozenset', 'iter'].includes(name)) return gives(([x]) => (x ? listOf(e().each(x)) : listOf(undefined)))
  if (name === 'tuple') return gives(([x]) => (x?.v === 'tuple' ? x : listOf(e().each(x))))
  if (name === 'next') return gives(([x]) => e().each(x))
  if (name === 'min' || name === 'max') return gives((args) => (args.length === 1 ? e().each(args[0]) : e().either(args)))
  if (name === 'enumerate') return gives(([x]) => listOf({ v: 'tuple', of: [PLAIN, e().each(x)] }))
  if (name === 'zip') return gives((args) => listOf({ v: 'tuple', of: args.map((x) => e().each(x)) }))
  if (name === 'map') return gives(([f, x]) => listOf(e().call(f, [e().each(x)])))
  if (name === 'filter') return gives(([, x]) => listOf(e().each(x)))
  if (name === 'dict') return gives(([x]) => (x?.v === 'map' ? x : { v: 'map', of: undefined, key: undefined }))
  if (name === 'type') return gives(([x]) => (x?.v === 'one' ? { v: 'def', d: x.d, env: x.env } : undefined))
  return ['getattr', 'eval', 'vars', 'object', 'super', 'property', '__import__', 'anext', 'self', 'cls'].includes(name) ? undefined : PLAIN
}

/** In the place of a folder, when two could be meant. */
const TWO = '\0'
/** Classes to build on that call nothing of the one below. */
const PLAIN_BASES = words('Generic Protocol ABC NamedTuple TypedDict Enum IntEnum StrEnum Flag IntFlag')
/** Where the tools that run tests look for them, by their names. */
const TESTS = /(?:^|\/)(?:test_[^/]*|[^/]*_test|conftest)\.pyi?$|(?:^|\/)tests?\/.*\.pyi?$/

const COPY = new Set(['copy', 'deepcopy', 'replace', 'wraps'])

function native(e: Evaluator, on: Val, name: string): Value {
  const gives = (value: Value): Val => ({ v: 'native', gives: value })
  if (on.v === 'map') {
    if (name === 'items') return gives(listOf({ v: 'tuple', of: [on.key, on.of] }))
    if (name === 'values') return gives(listOf(on.of))
    if (name === 'keys') return gives(listOf(on.key))
    if (['get', 'pop', 'setdefault'].includes(name)) return gives(on.of)
    return name === 'copy' ? gives(on) : PLAIN
  }
  if (on.v === 'list' || on.v === 'tuple') {
    if (['pop', 'popleft', '__next__', '__anext__', 'send'].includes(name)) return gives(e.each(on))
    return ['copy', 'union', 'difference', 'intersection', '__iter__'].includes(name) ? gives(on) : PLAIN
  }
  if (on.v === 'library') {
    if (COPY.has(name)) return { v: 'native', gives: ([x]) => x }
    if (name === 'gather') return { v: 'native', gives: (args) => ({ v: 'promise', of: { v: 'tuple', of: args.map((x) => e.awaited(x)) } }) }
    if (['create_task', 'wait_for', 'shield', 'ensure_future', 'run'].includes(name)) return { v: 'native', gives: ([x]) => (name === 'run' ? e.awaited(x) : x) }
    return undefined
  }
  return undefined
}

export function createPythonRules(repo: Repo, languages: ReadonlySet<string>): Rules {
  let evaluator: Evaluator | undefined
  /** Folders with a file of Python in them, or below them. */
  const folders = new Set<string>()
  const packages = new Set<string>()
  const projects = new Set<string>([''])
  for (const file of repo.ofLanguages(languages)) {
    for (const folder of upFrom(folderOf(file.path))) {
      if (folders.has(folder)) break
      folders.add(folder)
    }
    if (/(?:^|\/)__init__\.pyi?$/.test(file.path)) packages.add(folderOf(file.path))
  }
  for (const path of repo.paths) if (/(?:^|\/)(?:pyproject\.toml|setup\.py|setup\.cfg)$/.test(path)) projects.add(folderOf(path))

  const fileAt = (path: string): LinkedFile | undefined => {
    const file = repo.files.get(`${path}.py`) ?? repo.files.get(`${path}.pyi`) ?? repo.files.get(path === '' ? '__init__.py' : `${path}/__init__.py`) ?? repo.files.get(path === '' ? '__init__.pyi' : `${path}/__init__.pyi`)
    return file && languages.has(file.facts.language) ? file : undefined
  }
  const inFolder = (folder: string, path: string): string => (folder === '' ? path : path === '' ? folder : `${folder}/${path}`)
  const isThere = (path: string): boolean => fileAt(path) !== undefined || folders.has(path)

  const rootsOf = new Map<string, string[]>()
  /** The folders in which a name is looked for, from a file in this one: the project's own, and those that hold the package that it is in. */
  const roots = (folder: string): string[] => {
    const known = rootsOf.get(folder)
    if (known) return known
    const own: string[] = []
    const chain = [...upFrom(folder)]
    for (const at of chain) if (projects.has(at)) own.push(inFolder(at, 'src'), at)
    const holder = chain.find((at) => !packages.has(at))
    if (holder !== undefined) own.push(holder)
    // A script finds what lies beside it. In a package that is another thing: `import redis` in pkg/app.py is not pkg/redis.py.
    if (!packages.has(folder)) own.push(folder)
    const list = [...new Set(own)]
    rootsOf.set(folder, list)
    return list
  }

  /** Where the first part of a name is, seen from a folder. */
  const homes = new Map<string, string | undefined>()
  const homeOf = (folder: string, top: string): string | undefined => {
    const key = `${folder}\0${top}`
    if (homes.has(key)) return homes.get(key)
    const isOwn = OWN_MODULES.has(top)
    let home = (isOwn ? ['', 'src'] : roots(folder)).find((root) => isThere(inFolder(root, top)))
    // Beside a script and in the project too: which one is meant hangs on how it is started.
    if (!isOwn && home !== undefined && home !== folder && !packages.has(folder) && isThere(inFolder(folder, top))) home = TWO
    if (home === undefined && !isOwn) {
      // Another project in the same repo, when only one has it.
      const others = new Set([...projects].flatMap((p) => [inFolder(p, 'src'), p]).filter((root) => isThere(inFolder(root, top))))
      if (others.size === 1) [home] = others
    }
    homes.set(key, home)
    return home
  }

  const pathOf = (file: LinkedFile, from: string): string | undefined => {
    const folder = folderOf(file.path)
    const dots = /^\.*/.exec(from)![0].length
    const rest = from.slice(dots).replaceAll('.', '/')
    if (dots > 0) return join(folder, `${'../'.repeat(dots - 1)}${rest}`)
    const home = homeOf(folder, from.split('.')[0]!)
    return home === undefined || home === TWO ? undefined : inFolder(home, rest)
  }

  /** A folder without a file of its own still has modules in it. */
  const folderFiles = new Map<string, LinkedFile>()
  const folderAt = (path: string): LinkedFile => {
    let file = folderFiles.get(path)
    if (!file) folderFiles.set(path, (file = { path: `${path}/`, definitions: [], facts: { language: 'python', definitions: [], references: [], imports: [], locals: [], exports: {}, passesOn: [], errors: [] } }))
    return file
  }

  const exported = (e: Evaluator, files: readonly LinkedFile[], name: string, seen = new Set<LinkedFile>()): Found => {
    let isOutside = false
    for (const file of files) {
      if (seen.has(file)) continue
      seen.add(file)
      const { facts } = file
      const own = Object.hasOwn(facts.exports, name) ? facts.exports[name]!.value : undefined
      if (own) {
        // `from . import client` in the file of the package means the module beside it, and so does its own name.
        const found = e.find(own, file)
        if (found.state !== 'unknown' || found.value) return found
      }
      if (!own) {
        const found = fromStars(e, file, name, seen)
        if (found && found.defs.length + (found.value === undefined || found.value === OUTSIDE ? 0 : 1) > 0) return found
        if (found?.state === 'none') isOutside = true
      }
      const isPackage = /(?:^|\/)__init__\.pyi?$/.test(file.path) || file.path.endsWith('/')
      const inside = isPackage ? inFolder(folderOf(file.path), name) : undefined
      if (inside !== undefined && isThere(inside)) return { defs: [], value: { v: 'module', files: [fileAt(inside) ?? folderAt(inside)] }, state: 'none' }
    }
    return isOutside ? NONE : UNKNOWN
  }

  /** What `from x import *` brings under a name: of several the last one, and only what its `__all__` has, or without one what does not begin with `_`. */
  const fromStars = (e: Evaluator, file: LinkedFile, name: string, seen = new Set<LinkedFile>(), stars: readonly number[] = file.facts.passesOn): Found | undefined => {
    let isAway = false
    let isMaybe = false
    for (const at of stars.toReversed()) {
      const files = rules.filesOf(file, file.facts.imports[at]!)
      if (!files || typeof files === 'string') {
        isAway = true
        continue
      }
      const given = files[0]!.facts.all
      const isGiven = given ? given.names.includes(name) : !name.startsWith('_')
      if (!isGiven && !given?.isOpen) continue
      const found = exported(e, files, name, new Set(seen))
      if (found.state === 'unknown' || (found.defs.length === 0 && (found.value === undefined || found.value === OUTSIDE))) {
        if (found.state === 'none') isAway = true
        continue
      }
      // One below that nobody can look into could have it too.
      isMaybe ||= !isGiven || isAway
      return isMaybe && found.defs.length > 0 ? { ...found, state: 'partly' } : found
    }
    return isAway ? NONE : undefined
  }

  /** Classes that some class has as one of several bases, with all above them. */
  const shared = new Set<Known>()

  const rules: Rules = {
    filesOf(file, { from }) {
      const path = pathOf(file, from)
      const top = from.split('.')[0]!
      // Beside it in its package lies one of that name: only when the file is run as a script it is meant.
      if (path === undefined && !OWN_MODULES.has(top) && from[0] !== '.' && isThere(inFolder(folderOf(file.path), top))) return undefined
      if (path === undefined) return OWN_MODULES.has(top) && !PASSES_ON.has(top) ? 'plain' : 'outside'
      const found = fileAt(path)
      return found ? [found] : folders.has(path) ? [folderAt(path)] : undefined
    },
    free(file, name) {
      if (name === '') return UNKNOWN
      const given = evaluator && fromStars(evaluator, file, name)
      if (given && given !== NONE) return given
      if (BUILT_IN.has(name) || /(?:Error|Exception|Warning)$/.test(name)) return { defs: [], value: builtIn(() => evaluator!, name), state: 'none' }
      // It could be from a module that gives on all of its names, and that nobody knows.
      return file.facts.passesOn.length > 0 ? NONE : UNKNOWN
    },
    exported: (e, files, name) => exported(e, files, name),
    constructors: ['__init__', '__new__'],
    callMakes: true,
    isInLine: true,
    starred: (e, file, at, name) => fromStars(e, file, name, undefined, [at]),
    // `@dataclass`, and all that Python has itself, give the class back.
    isMadeBySelf(mark, file) {
      let at = mark
      while (at.is === 'member' || at.is === 'call') at = at.of
      return at.is === 'free' ? BUILT_IN.has(at.name) : at.is === 'import' && OWN_MODULES.has(file.facts.imports[at.at]!.from.split('.')[0]!)
    },
    hasEach: (name) => /^__\w+__$/.test(name),
    isShared: (d) => shared.has(d),
    prepare() {
      const e = evaluator!
      for (const file of repo.ofLanguages(languages)) {
        for (const d of file.definitions) {
          const bases = (d.raw.bases ?? []).filter((base) => !rules.isPlainBase!(base, file))
          if (bases.length < 2) continue
          const queue = bases.flatMap((base) => e.bounded(file, () => e.evaluate(base, file)) ?? [])
          for (let base = queue.pop(); base; base = queue.pop()) {
            if (base.v === 'either') queue.push(...base.of.filter((x) => x !== undefined))
            if (base.v !== 'one' || shared.has(base.d)) continue
            const { d: one } = base
            shared.add(one)
            for (const above of one.raw.bases ?? []) queue.push(...[e.bounded(one.file, () => e.evaluate(above, one.file))].filter((x) => x !== undefined))
          }
        }
      }
    },
    callsDown: true,
    isOwnModule: (from) => OWN_MODULES.has(from.split('.')[0]!),
    isPlainBase(base, file) {
      const of = base.is === 'one' ? base.of : base
      if (of.is === 'free') return BUILT_IN.has(of.name) || /(?:Error|Exception|Warning)$/.test(of.name)
      if (of.is === 'member') return PLAIN_BASES.has(of.name)
      return of.is === 'import' && PLAIN_BASES.has(file.facts.imports[of.at]!.name ?? '')
    },
    byContract({ raw, file }, owner) {
      if (/^__\w+__$/.test(raw.name) && raw.kind !== 'constructor') return 'language'
      return TESTS.test(file.path) && (/^[Tt]est/.test(raw.name) || raw.name.startsWith('pytest_')) && raw.kind !== 'field' && (!owner || /^Test|Tests?$/.test(owner.raw.name)) ? 'library' : undefined
    },
    special: { call: '__call__', enter: '__enter__', each: '__iter__', item: '__getitem__', get: '__get__' },
    typeNamed: (name, [first]) => (name === 'Awaitable' ? { v: 'promise', of: first } : undefined),
    // A loop over a map gets its keys.
    eachOf: (on) => (on.v === 'map' ? (on.key ?? PLAIN) : undefined),
    native,
    start: (e) => void (evaluator = e),
    outsideMember: (from, name) => (PASSES_ON.has(from.split('.')[0]!) ? native(evaluator!, { v: 'library', name: from }, name) : undefined)
  }
  return rules
}
