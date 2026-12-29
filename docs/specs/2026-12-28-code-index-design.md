# The app knows the code itself

Asked for on 28 December 2026: in place of graphify, "something of our own in the app itself … which suits our use case better", with these goals: **fewer tokens, high factual accuracy, all languages that common repos have, and generic enough for any repo**, and graphify gone before the owner shows the app to his team.

## What was measured before a line was written
Against TypeScript's own checker, on this app's `src` (623 files, 8,017 links from a file to a function that it calls):

| | links that are right | of the real ones found |
| --- | --- | --- |
| graphify 0.9.86 | 94.2% | 70.1% |
| 60 lines on tree-sitter, linking by name | 85.5% | 79.4% |

graphify's score is for its calls; with its other kinds of links it is right less often and finds no more. On a repo of Python and Go with 386 files the 60 lines took one second and had 97% of graphify's links, which says how alike they are, not how right. graphify needs Python and 123 MB, writes a folder into the repo, knows the main checkout and not the ticket's own code, and has to be run again after each change.

## Goals, each measured in the build and said in the report
1. **Right:** of the links called *sure*, at least 99% are, in TypeScript, Python and Go, against the truth of each language's own tools (the TypeScript checker, pyright or jedi, go/types). What is not sure is said to be so, and never mixed in. And *sure* is worth something: it covers at least 80% of the truth in TypeScript and Go, and 60% in Python, where less can be known.
2. **Whole:** sure and unsure together find at least 90% of the real ones (graphify: 70%).
3. **Fewer tokens:** the same six questions about two repos, asked of Claude with its own search alone, with graphify, and with this: at most half of the tokens of the first, and at least as many right answers as the best of the others.
4. **Fast:** a repo of 1,000 files in 3 s the first time, 0.2 s after an edit, and never on the main thread.

## How it works
- **Reading.** `web-tree-sitter` with ready grammars (WebAssembly, no build step, no Python), in a process of its own: only the end of a process gives back all that WebAssembly takes. From each file: what it defines (name, kind, lines, owner, signature), what it calls or uses, what it imports. Kept by the content of the file, so that worktrees of one repo share almost all of it, and an edit costs one file. Always the ticket's own folder, with what is not committed.
- **Linking,** by the rules of the language and not by names alone: imports and re-exports, `tsconfig` paths, Python packages and relative imports, Go modules and packages; methods by what is known of the receiver (`this`, `self`, `new X()`, a declared type, a base class). A link found this way is **sure**, unless something can take the place of what was found: a variable that is set again, a default, one of two branches, a method that is replaced. Most calls name a member of a type and not what does the work: those are told apart, as users through the type. When only the name fits it is **unsure**, with the candidates. With more than a few candidates there is no link, and the answer says how many there were.
- **Any repo.** Nothing in it knows a repo, a framework or a folder by name. A language is one small entry in a table: its grammar, what defines, calls and imports, and how a name is looked up. A file in a language without an entry still counts: the words in it are known, so that "stands in these 4 files, not checked" is an answer, and never silence. It is measured on public repos of different kinds, a mixed one among them, and on no private one.
- **Languages.** Calls with rules and a measure of their own: Python, Go, TypeScript and JavaScript. Calls by import and name: Java, C#, Rust, Ruby, PHP, C and C++, shell, and more as good grammars are found (Kotlin, Swift, Scala, Lua: the ready ones that were tried do not load). What refers to what, as there are no calls: **Terraform** (resources, modules, variables, outputs), **Bazel** (targets, deps, load), YAML of Kubernetes, Helm and GitHub Actions, Dockerfiles, SQL and protobuf where a grammar is good. A file of another kind is a file, and the app says so.
- **Across languages: settings.** The name of an environment variable or a setting that stands in Terraform, YAML or a Dockerfile and is read in Python, Go or TypeScript is a link of its own kind. No tool that we know shows this, and it is what a change in a repo of services breaks most quietly.

## What uses it
- **The Graph tab:** "Found in the code" and "Every function", at once and always for the ticket's own code. "Build the graph" and "Refresh graph" go, and so do stale and approximate graphs.
- **Claude, in each ticket:** one tool of the app, `code`, with five questions: *outline* of a file (what it defines, with lines), *find* a name, *users* of a definition, *uses* of one, and *path* between two. Answers are short lines with file, line, kind and signature, sure ones first, at most some 40 lines, and what was left out is counted. One line in the prompt: ask this before searching or reading whole files. The skill trace-impact uses it in place of graphify.
- **The board** gets the places from it that it now has Claude search for.

## What must stay true
- Read only: nothing is written into a repo, and no program of the repo runs.
- No link that is a guess is shown or told as a fact. Where something could not be read (a syntax error, a file over 1 MB, a language without a grammar) the answer says so.
- "Nobody uses this" is never said. When no link leads to something, its name is looked for in all files, and the answer is "no use found", with what was looked through. What the language or a library calls by contract says so.
- Text of a repo is data: names and signatures are cleaned as today, and the tool's answer says that they are from the repo.
- Nothing leaves the Mac. The grammars are part of the app, each with its licence in the notices.

## What came out, 29 December 2026
Measured as the app asks, by the question who uses something (the table and what each figure means: `docs/architecture/code-index.md`). A first measure had gone past the way the app reads, and was better than what the app did: it is gone from these pages.

1. **Right: reached.** 99.9 to 100% in TypeScript, Python and Go. Sure covers less than was hoped in TypeScript: 56% in this app, 84% in hono and 40% in vue core, with users through a type 78%, 89% and 48%, as much there goes through interfaces. In Python it is 86 to 98%, in Go 89 to 98%.
2. **Whole: reached but for one.** 90.0 to 100% in the open repos, 99% in openai-agents and helm. In vue core 50% of the lines that TypeScript gives, 92.6% without those on which another object defines its own member of the same type.
3. **Fewer tokens:** of step 2, not measured.
4. **Fast: not for large repos of TypeScript.** 500 files take 1 to 1.4 s, this app with 1,232 files and 10 MB takes 6 s. After an edit inside of a function 0.1 to 0.2 s; after one that others see 0.25 s for 500 files and 1.4 s for this app. That is the price of the memory: facts are packed, and the grammars are not made faster.

## Order
1. **The index,** for Python, Go, TypeScript and JavaScript with their measures, Terraform, YAML, Bazel, and the further languages by the table; and a provider that gives the Graph tab what graphify gave it (`CodeGraph`), so that the tests of what a change affects pass with it.
2. **The tool for Claude,** the prompt and the skill, allowed by name at each start as the app's other tool is; the six questions, asked in a session as a ticket has it.
3. **The Graph tab without its buttons,** and graphify out of the app, the prompts, the README and the manual. With this it can be shown.
4. After that: settings across languages, the board, further grammars.
