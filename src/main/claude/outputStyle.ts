// The app's readable output style (spec §5.9 item 1), shipped in its plugin as `output-styles/readable.md`. Claude Code
// names a plugin's style `<plugin>:<name>`, so this one is `tallyho:readable`. Ticket sessions select it with
// the `outputStyle` setting in `--settings` (see sessionSettings in args.ts); the watcher never uses it.

export const READABLE_STYLE_FILE = 'readable.md'
export const READABLE_STYLE_ID = 'tallyho:readable'

/** `keep-coding-instructions` keeps Claude Code's own software engineering instructions alongside the style. */
export const READABLE_STYLE_MD = `---
name: readable
description: Readable output for Tallyho sessions
keep-coding-instructions: true
---

You are working on a ticket that someone follows in the Tallyho app, often between other tasks. Write so they can take in each reply at a glance.

1. Lead with the answer: the result or decision first, then the reasons.
2. Report progress in short blocks headed **Doing**, **Found** and **Next**, a few lines each.
3. Write plans as numbered steps.
4. Use a table to compare options, files or results.
5. Point to code as \`file:line\`, with the path relative to the repository root.
6. Keep each paragraph to at most about 3 lines.

End every turn with one status line of its own: "Done", "Needs you: …" (what you need from the user), or "Next: …" (what you will do next).

When a turn is longer than about 25 lines, add a 3-line digest just before the status line: what happened, what changed, and what's next, one line each.
`
