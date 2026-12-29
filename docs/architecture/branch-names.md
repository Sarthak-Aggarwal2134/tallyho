# Branch names

## What it does

The app finds out from the names themselves how a repo's team names branches, and suggests a ticket's new branch in that form, with the ticket's own key. It says so below the field in the Start window and below "Branch template" in Settings. For a ticket without a Jira key it says beside "Create a Jira ticket first" that branches there begin with one ([new-tickets.md](new-tickets.md)). It also tells Claude how commit messages begin there. No model, no tokens, no network.

## Files

- `src/shared/branchForm.ts`: learning a form, filling it, and the words that are shown of it. Pure.
- `src/main/git/branchNames.ts`: reads the names and the commits, and keeps what came of it (`branch-forms.json`). `src/main/git/branchIpc.ts` gives it to the window.
- `src/renderer/src/tickets/useBranchForms.ts`: what the window knows of it. `src/renderer/src/tickets/StartDialog.tsx` and `src/renderer/src/settings/SettingsSections.tsx` show it.

## How it works

**The form.** `learnBranches()` counts where the key stands (in front, at the end, only its number, nowhere), the folders in front (the kind of work, a person's name, a fixed word), capitals, `-` or `_`, and whether the words of the title follow. A word is a project only when the user's Jira tickets have it, or when the branches of several people have it with three numbers or more. A form needs at least 10 branches of others, and more than half of them. A person's name is taken from the user's own earlier branches. The kind of work is the repo's most frequent word, as the app does not keep the type of a Jira issue.

**The name.** `branchNameFor()` fills the form with the key of the ticket, never one of the branches, in at most 60 characters; the words of the title are cut, never the key. A project of another tracker (no ticket of the app has its keys) leaves the place of the key empty for a ticket of the user's own.

**What is read.** The newest 500 branches that git knows of `origin`, those of others of the last 90 days, without the default branch, robots, releases, reverts and the branches that the app's own tickets have; no fetch, 5 seconds at most. When a repo is added, and at most once a day for one that is shown or started in. A repo with fewer than 10 branches of others gets the form of the other repos, where they all agree, and says so.

**Commits.** The same count over the last 300 commits of the default branch without merges. When more than half begin one way (`[KEY] words`, `KEY words`, `KEY: words`, `type(KEY): words`), the system prompt of a ticket with a key of its own says it in one line.

## What must stay true

- **The user's own template goes before all.** The stored `{key}-{title}` counts as not chosen unless `ownTemplate` says so.
- **A Slack ticket is named as without a form,** so nothing of a message is in a branch name. Only after "Use KEY" in the Start window it takes the form, with that key and the day for the title (`branchNameWithKey()`).
- **The names are written by others.** Only folder words that pass a pattern go into a name, the file is checked the same way when it is read, and the line for Claude is made of the app's words and the ticket's key alone.
- **Nobody waits for git.** The window and a start take what is known; a form that comes later never writes over what the user typed.
- **A file that cannot be read is not replaced,** and a failed look keeps what was known.
- A branch that exists keeps its name; Resume and Restore do not look at the form.

## Traps

- A Mac does not tell `SHOP-1-a` from `shop-1-a`. `branchLookup()` ignores capitals there, so a new name can land on an older branch of that spelling.

## How to check it

- `tests/shared/branchForm.test.ts`: each form and whole invented companies.
- `tests/main/branchNames.test.ts`: the reading with real git, and the file.
- The preview with `?branches=1`.
