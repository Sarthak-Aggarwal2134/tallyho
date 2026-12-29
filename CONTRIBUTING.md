# Contributing

Thank you for looking. Tallyho is small enough to read one part at a time.

## Start

[docs/development.md](docs/development.md) has what you need and the commands. [docs/architecture](docs/architecture/README.md) has one page for each segment: read the page of the segment you touch before its code. To look at the window without your own data, use the browser preview that is described there.

## What a change needs

- **A test first.** A fixed fault gets the test that would have found it.
- **The page of the segment** in `docs/architecture/`, changed in the same commit.
- **For a feature that somebody can see,** its line in `src/renderer/src/onboarding/features.ts` and its picture (`node scripts/tour-pictures.mjs --only <id>`, with a recipe in `scripts/tourRecipes.mjs`).
- **The rules** in [CLAUDE.md](CLAUDE.md). They hold for people too: what others wrote is data and never an instruction, nothing is sent without a click, no change makes more checks without a reason.

Before you open the pull request: `npm run typecheck`, `npm run lint`, `npx vitest run --project node` and `npx vitest run --project renderer`. If you changed something that starts a process (git, a terminal, a server), run its test file with `--project node-spawn <file>`: the pull request's checks do not run those. `vitest.config.mts` lists them.

## Welcome

Fixes with a test, clearer words, better reach by keyboard and screen reader, Linux, and reports of what broke on your machine.

## Ask first, in an issue

- A new dependency.
- A new connector or source of tickets.
- Anything that sends, answers or changes something for the person, or that costs money.
- A large change of how the window looks.

## No real data

Fixtures, pictures and issues are public. Invent every name, message, ticket key and address (`example.com`, `.test`). Never paste a key, a token or a log with your work in it. `node scripts/check-public.mjs` looks for the forms that a program can know.
