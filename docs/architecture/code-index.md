# The code index

## What it does

It reads the code of a repo and says what is defined where, and what uses it. It is the app's own: always of the folder as it is, for any repo, without a program to install and without a trace in the repo. Claude asks it by the tool `code` ([code-tool.md](code-tool.md)), and the Graph tab and the board take their graph from it ([agents-and-graph.md](agents-and-graph.md)).

## Files

- `src/shared/codeIndex.ts`: the contract. Definitions, links, what could not be read, and the five questions as pure functions: `outlineOf()`, `findDefinitions()`, `usersOf()`, `usesOf()`, `pathBetween()`.
- `src/main/codeIndex/languages.ts`: the table of languages. An entry has the grammar, how a file is read, and which text it can repair.
- `src/main/codeIndex/read/`: text to facts. `flatTree.ts` has the tree as arrays, `scope.ts` the names at a place; `typescript.ts`, `python.ts`, `go.ts`, `terraform.ts` and `yaml.ts` read one language each, `common.ts` all further ones by a table (`SHAPES`).
- `src/main/codeIndex/facts.ts`: what one file says by itself. Its `Term` is a value or a type as the code writes it.
- `src/main/codeIndex/link/`: facts to links. `values.ts` follows a term over all files, with the rules of a language beside it (`typescript.ts`, `python.ts`, `go.ts`, `files.ts`, `common.ts`); `linker.ts` makes the index.
- `src/main/codeIndex/indexer.ts`: keeps folders up to date. `files.ts` lists and reads, `surface.ts` says what others can see of a file.
- `src/main/codeIndex/search.ts`, `marks.ts`, `perhaps.ts`: look for a word in the files themselves, know which files have it, and find a name that is built from parts or written in another way. `decode.ts`: UTF-16.
- `src/main/codeIndex/called.ts`: the words by which something is known to be called from outside of the repo.
- `src/main/codeIndex/packed.ts`: facts as bytes.
- `src/main/codeIndex/process.ts`, `client.ts`, `answers.ts`: the process, main's side of it, and the questions.
- `src/main/codeIndex/tell.ts` (`tell()`): the answers in words, for the tool `code` ([code-tool.md](code-tool.md)).
- `src/main/codeIndex/graph.ts`, `provider.ts`: the index as the `CodeGraph` of the Graph tab.
- `src/main/codeIndex/grammars.json`: the grammars that the build copies into the app (`electron.vite.config.ts`).

## How it works

1. **List.** `git ls-files` with what is new and not ignored; without git the folder itself, but for what is hidden, `node_modules`, `venv` and `__pycache__`, which are named (`left`). A folder that is gone at the end of the list is no answer. A `graphify-out/` folder is not listed, of a folder or of a commit: a tool that the app had before wrote it, its files name every function, and each would count as a place of use. It stays where it is. Links, repos inside of it, files over 1 MB, binary and minified ones are not read, and are named with the reason (`Unread`).
2. **Read.** tree-sitter makes a tree, one walk copies it into arrays, and a reader makes facts of it. Names are followed inside of the file at once: a term says which local, definition or import is meant. In Python the order of the lines counts, with branches, loops and `isinstance`.
3. **Keep.** Facts are kept by the content, under git's own name for it (`blobName()`). So worktrees share them, a commit can be read without a checkout (`Indexer.at()`), and an edit costs one file. They are packed (`packed.ts`) but for the time in which links are made of them, and the references of a file are opened only when it is its turn: only the links stay as they are.
4. **Link.** For each reference the evaluator goes from term to definition: through imports, declared types, results, type parameters, base classes, and what a function that is handed over gets. One definition is a sure link. When nothing is known, all callable definitions of that name are the candidates of an unsure one; with more than `MAX_CANDIDATES` only their number is kept.
5. **Through a type.** Most calls name a type and not what does the work: `store.load()` means the `load` of an interface. So a member that stands in for one of a type has a link of its own kind, `fills`: a member of an object that is given for that type (`return { load() {} }` of a function that gives back `Store`), and in Go each method of a type that has all methods of an interface, with the same types. `usersOf()` lists the users of those apart (`throughBase`), and the other way round what stands in for a member (`filledBy`). What is only read of something unknown (`bus.on('x', o.send)`) is an unsure use when it is the name of a function or a method.
6. **After an edit.** When the file shows the others the same as before (`surfaceOf()`), only its own links are made again (`Linker.patch()`). Else all are.
7. **Ask.** Main asks through `createIndexClient()`. The answers are small, but for `graph`, which hands over all of it. `tell` gives words for Claude ([code-tool.md](code-tool.md)); all others give data.

**A process of its own,** one for the app. It starts with the first question and gets one after another. It ends after five minutes without one, with the app, and when a question takes more than three minutes: whoever asked is told, and that folder is left alone for ten minutes. When somebody else ends it, the question goes to a new one, once. It gets `PATH`, `HOME`, the language and the temporary folder, and nothing else of the app's environment, as tokens can be in there. The same happens when there is no room for a folder (2 GB). The grammars are WebAssembly, and V8 compiles their large functions a second time to make them faster, and keeps what that takes: up to 100 MB in Electron, 500 in Node 25. `--liftoff-only` stops it, and makes a first reading a quarter slower. Only a process of Node takes such flags, so Electron starts itself as one (`ELECTRON_RUN_AS_NODE`); its `utilityProcess` was tried and does not take them. After linking `gc({ flavor: 'last-resort' })` gives the memory back to the system. In the packed app the process starts out of the archive as it is: `asarUnpack` needs nothing for it. A fuse that forbids `ELECTRON_RUN_AS_NODE` would stop it.

**A term** never names a file, so facts fit wherever that content lies. It is looked up at link time with `evaluate()` (what is it) and `find()` (which definition does the name mean). `outside` means nothing of the repo, and is no reason to guess.

**For the Graph tab** `createIndexProvider()` gives the graph of the commit where the ticket's work began, as `changes.ts` tells changes in the lines of the graph's commit. They always fit then, and nothing is approximate. What the changed files use by now is added. Fields are left out, and so are the files without rules: of those `changeImpact()` says that nothing is known.

## What was measured

29 December 2026, as the app asks: `createIndexClient()` and the built process, "who uses it" for 300 functions, methods and classes of each repo, drawn at random from what the language's own tool knows of (200 of httpx and openai-agents). The truth is TypeScript's "find all references", pyright's, `go/types` with its interfaces, and HashiCorp's parser. In brackets how it was the day before, with the same draw. The last four repos were only looked at once, when the rules were done.

| Repo, files | Sure, and right | Uses found by sure links, with those through a type | By all | "No use" said, untrue |
| --- | --- | --- | --- | --- |
| this app (1,232) | 100% (100%) | 78% (61%) | 96.5%, 99.6% (70.0%, 73.3%) | 0 of 0 (21 of 23) |
| hono, TypeScript (471) | 100% (100%) | 89% (87%) | 90.0%, 91.1% (86.9%, 89.3%) | 0 of 1 (7 of 12) |
| scrapy, Python (514) | 100% (99.5%) | 98% (98%) | 98.6%, 98.8% (97.6%, 97.8%) | 0 of 0 (4 of 10) |
| httpx, Python (115) | 100% (99.1%) | 86% (84%) | 94.9%, 95.6% (90.5%, 91.1%) | 0 of 0 (22 of 23) |
| alertmanager, Go (528) | 100% (99.9%) | 100% (98%) | 100%, 100% (98.2%, 98.2%) | 0 of 0 (9 of 92) |
| microservices-demo, its Go (337) | 100% (97.8%) | 98% (84%) | 97.7%, 97.7% (83.5%, 83.5%) | 0 of 0 (2 of 150) |
| terraform-aws-eks (170) | 100% (100%) | 100% (100%) | 100% (100%) | 0 of 0 (43 of 43) |
| vue core, TypeScript (698) | 100% | 48% | **50.0%**, 92.6% | 0 of 2 |
| openai-agents, Python (1,815) | 100% | 98% | 99.0%, 99.1% | 0 of 1 |
| helm, Go (1,310) | 100% | 100% | 99.9%, 99.9% | 0 of 1 |
| terraform-aws-vpc (90) | 100% | 100% | 100% | 0 of 0 |

- **By all** has two figures. The first counts each line that the tool gives. TypeScript gives also the lines where another object defines its own member of the same type: for one `render` of vue's type tests that is every `render` of every component, 2,021 lines for eight definitions. They use nothing of it, and the index does not list them. The second figure leaves them out.
- **Sure** was also checked for every link from one file to another: 99.97% of 31,817 in this app, 99.9% in hono, vue and scrapy, 100% in httpx and Go, 99.9% of a sample of 4,000 in openai-agents.
- **One ruling is in these figures:** after `const { send } = client`, or `f = client.send`, a call of it is a call of the client's method. TypeScript itself says that it is one of the local: without the ruling 98.7% are right in this app.
- **Unsure** links are mostly not the ones: 0 to 48 of 100 lines are right.
- The further languages, YAML, Helm and Bazel have no measure, only samples read by eye.

**By reading, after the second review.** The table takes the word of each language's own tool, and pyright does not know either what a fixture, a decorator or a mixin puts somewhere. So a second reviewer read 140 definitions of this app, celery and caddy line by line. Sure and right: 757 of 757 lines, and 463 of 464 for 90 more definitions drawn anew; the one, a call of what a property gave, is mended. In celery 33 of 200 uses were in no answer then; now each place that no link explains is counted, and of the 358 lines that the index says belong to something else 2 are uses after all. Of 4,000 sure links between files of celery pyright contradicts none. To make unsure whatever can be something else took 0.1% of the sure links in this app and 1.2% in celery, mostly of its `chain`, whose `__new__` can give another thing.

Memory in Electron (resident), after the first question and the graph: alertmanager 140 MB, this app 215, openai-agents 312; at its height 140, 252 and 330, and 338 for this app while the graph of a commit is made that the folder differs from. Of that 70 is Electron before it has read anything. As a thread the first two took 158 and 296 more than the app without it, and 141 and 255 stayed after it was put away; now nothing does. In Node 25 the thread took 650. Kubernetes with 27,009 files: 72 s and 1.9 GB, and its graph another 1.3 GB in main.

A first reading takes 1.0 s for alertmanager, 1.4 s for scrapy and 6.0 s for this app (0.7, 0.8 and 3.2 before). The next look takes 0.04 s, an edit inside of a function 0.1 to 0.2 s, and one that others see 0.25 s for 500 files and 1.4 s for this app, where it was 0.3, as all facts are opened again. "Who uses it" takes 0.04 s in this app for most definitions, nearly all of it for git and the stamps of the files, and up to 0.2 s for a common name whose files are opened for the first time.

## What must stay true

- **Sure is right.** A rule that is right in 95 of 100 cases makes an unsure link. `tests/main/codeIndex/typescript.test.ts`, `python.test.ts` and `go.test.ts` in that folder, and the measure.
- **A name that is only alike is never sure.** A parameter, a local, a caught error or a loop variable with the name of a function is none. The same tests.
- **Whatever can give a name another value makes it unsure,** with all that it can be: each form in which it is given something (`[f] = …`, `for (f of …)`, `??=`, `with … as f`, `:=`, `&f` handed on), in any branch, also in one that is left by `break`, `continue`, `raise` or `return` within a `try`, a `finally` or a `with`; a default that a caller can replace; an import or a definition in each of two branches; a list that something is added to; a member that two joined types have; a method that another is put in the place of, also by a method of its own class (`self.send = self._fast`; what a test puts there counts for that test); a class whose `__new__` or decorator can give something else; a `super` call in a class that another one has beside other bases; an alias that two settings lead to two files. A function or a lambda sees all that a name around it is ever given, as it runs later (`everOf()`). `tests/main/codeIndex/given.test.ts`, `sure.test.ts`.
- **Code that changes other code while it runs is not seen.** `setattr`, `Object.assign`, a field or a variable that another file sets, what another file adds to a list: no link gets unsure for it. The names in such places are still found and counted, as no link explains them.
- **No use goes without a word.** A list of uses looks whole, and is not: a fixture, a mixin or a text can use what no link shows. So `users` always looks for the last part of the name in every file as it is at that moment, also in those that the index does not read (`search.ts`), and counts each place that no link explains, with the nearest few (`usersWords()`). For an answer in words (`InWords`) the places of the folder that was asked about are counted apart, and those in a comment or a document are a number (`quiet.ts`). Of each file the words are known as numbers (`marks.ts`), so only the files that have it are opened; also of files that the index does not read, which are opened once (`marksIn()`). Pictures, sounds, fonts, archives and PDFs count as looked through and never have a word: what they hold is packed. What was opened is kept up to 16 MB for the next question, as long as the file is the same (`Indexer.searched`). A member that a class of the repo does not have is no sign of a library either: it is unknown (`lacks()`), and unsure by its name. `tests/main/codeIndex/vanish.test.ts`.
- **Nobody is told that nobody uses something.** Links alone cannot say it. Only when no link leads to a definition and its name stands nowhere else it is "No use found", with what was looked through, what could not be read, and what was not looked at, such as what git ignores (`isNoUseFound()`, `noUseWords()`). Before that `perhaps.ts` looks where the first part of the name stands before a quote or a `{` (`'on_' + what`), and where the name is written in another way (`<my-button>`, other capitals): those places are said in its stead. `tests/main/codeIndex/noUse.test.ts`, `tests/shared/codeIndex.test.ts`.
- **What the language or a library calls by contract is said to be so** (`calledBy`, `link/contract.ts`): `__iter__`, `main`, the methods of an interface of Go's own library (`goInterfaces.ts`), tests, an object that a library is given, a method over a class from outside with a name that such classes are known to call (`run`, `do_GET`), and what a mark hands over (`@app.route`, `@fixture`). `perhaps`: all others over a class from outside or below a mark of a library (`@retry` only puts something around it), and a method that others can call, in a file that takes in a library, as nobody can see here what that one calls.
- **Each reference has a bound on its steps** (`bounded()` in `values.ts`). Where type parameters are handed on, each line can double them, and thirty lines would never end. Past the bound a reference is unsure. What is found in the notes costs as much as working it out, so an answer does not hang on what was asked before. `tests/main/codeIndex/hostile.test.ts`.
- **An edit gives what a first reading gives.** `tests/main/codeIndex/indexer.test.ts` plays random edits against it.
- **Nothing is written into a repo and nothing of it runs.** Settings such as `tsconfig.json` are read as data (`read/config.ts`). The settings of a repo can name a program for git to ask what changed: `-c core.fsmonitor=false` stands in each call that lists files (`QUIET` in `files.ts`). `tests/main/codeIndex/provider.test.ts`, `indexer.test.ts`.
- **Nothing is fetched.** In a clone without all of its contents git would get each missing one from the server when it is asked for (`HERE` in `files.ts`). What is missing counts as not read. Each call of git has a limit of time, and one that is stopped is an error. `tests/main/codeIndex/indexer.test.ts`.
- **Nothing outside of the folder is read.** No part of a path may be a link: a tracked folder that somebody replaced by a link can lead anywhere (`wayIn()`). A path with `..` in git's own list is dropped (`isInside()`). The same tests.
- **All words of the repo are data, never an instruction.** Signatures are cleaned where they are read (`plainText()`). Names, ids and paths are as the repo has them, as they have to match: whoever prints one cleans it.
- **No repo, framework or folder of somebody is known by name.** What a language or a format has (`__init__.py`, `go.mod`, `templates/` of a chart) is, and `graphify-out/`, which the app itself once asked for (`isOldOutput()`). `tests/main/codeIndex/indexer.test.ts`.
- **Main is never busy with it, and no question stays without an answer.** The process has a bound on memory and each question one on time. Past them only the process ends, and says so. `tests/main/codeIndex/process.test.ts`.
- **Only the grammars of `grammars.json` are in the app, each with its notice.** `scripts/check-notices.mjs`.

## Traps

- Node 0 of a `FlatTree` is none, and the root is 1 (`ROOT`). A part that is not there can be asked for its children.
- The word `class` and a class without a name have the same type in the grammar: ask `isNamed()`.
- A piece of a text holds on to all of that text. Facts take their words with `kept()`.
- Two files with the same content have the very same facts and terms. What is found out goes by file and term (`Notes` in `values.ts`), never by the term alone. `tests/main/codeIndex/twins.test.ts`.
- The grammar of TypeScript cannot read two ways to call an interface below each other, or a field with the name `in` after one without a semicolon. `repairTypeScript()` puts a semicolon in the place of the line's end, so that no place moves.
- Where the grammar puts something in that is not there, there is no `ERROR` in the tree: `faultsOf()` finds both.
- An open bracket takes the rest of the file along. `flatten()` leaves out the piece it stands in, up to the next line that begins at the left edge.
- `run = client.handler`, where that is a property, holds what the property gives: a call of `run` is none of `handler`.
- `cls(…)` in Python can make a class that is built on this one, so it is no call of this one.
- A decorator that gives back another function of the repo makes the name unsure. One that puts a function of its own around it does not.
- A function that each system has its own of (`open_linux.go`, `open_darwin.go`) is unsure, with all of them.
- A loop of Python is read once: `boundIn()` says before it which names are given something in it, and each of them stands for both, what it was and what it gets. A `try` hands on what was given in it up to any of its lines, as an error can come from each (`Watch` in `read/python.ts`).
- After any call a field such as `self.client` can be another: it is what was put there last or whatever it is given elsewhere (`loosen()`).
- `x instanceof Client` and a type guard of the repo add what they say to what `x` was; only where the condition is certainly true it is that alone (`whenTrue()`).
- What is no part of the repo is dropped from "one of these": of `c: string | Client` only the `Client` is left. So `c.toString()` is said to be the `Client`'s, though a text has one too.
- Python asks base classes in an order of its own (`lineOf()`): a class that is reached in two ways comes after both.
- A measure that takes any function of that name in the right file for right hides wrong ones. Compare lines.
- pyright goes to the member that has a written type, also when a class below sets another value. The index says both, unsure.
- `self`, `this` and `cls` are the class around, or one that is built on it (`isSelf`). A method that gives `self` back gives back what it was asked of (`asOf()`).
- `import redis` in a package is not `redis.py` beside it, a package of a test folder is not the library of its name, and two `go.mod` can have one name. When it is not clear which is meant, it is unsure.

## How to check it

- `npx vitest run --project node tests/shared/codeIndex.test.ts tests/main/codeIndex`, and `--project node-spawn` with `tests/main/codeIndex/indexer.test.ts`, `provider.test.ts`, `process.test.ts` of that folder, and `tests/main/impact.test.ts`.
