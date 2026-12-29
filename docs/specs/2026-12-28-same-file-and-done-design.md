# Two tickets in one file, and what "done" stands on

Status: agreed on 21 December 2026 ("same-file warning", "claim check"), go-ahead for this group on 28 December. What is decided below is the builder's side of it and can be corrected.

## Part 1: two tickets change the same file

**What the user sees.** A line under the ticket's header: "SHOP-198 also changes `src/cart/total.ts`, on the same lines." with "Open it beside" and, with several, "and 2 more files", which opens the list. In the tab Changes the file has a sign with the same words. In the sidebar both tickets have one small sign. The line can be put away; it comes back only for another file, another ticket, or when "different lines" becomes "the same lines".

**What counts.** Two tickets of one repo (the same shared git folder), neither done, each in a worktree of its own, that both differ from where their branch began in the same file. Asked of git and not of the log: a command, a formatter or the user's own editor changes files too, and `editsIn()` hears only of Claude's edit tools.

**Same lines or not.** `git merge-tree --write-tree` of the two states says whether they would clash. The states are snapshots as `fingerprint.ts` makes them, with what is not committed, in a folder of objects of their own: nothing is written into the user's repo, no lock is taken, no hook or filter runs. When that cannot be told, or takes over two seconds, the line says only that both change the file.

**When it looks:** at the end of a turn, when the ticket is opened, and when a ticket is started or done; for the pairs of that ticket alone, one after another, and nothing when no other ticket of the repo has a worktree. Never by a clock.

**Never:** a word to Claude by itself, a merge, a change of any file.

## Part 2: what "done" stands on

The early wish was to compare what Claude claims with what is true. Judging Claude's prose by its words would be guessing: "the tests should pass", "all tests passed before I started". So it is not done.

**What the user sees.** When a turn of Claude is over and the ticket has a change, one quiet line at the top of Why / Impact and in the tab Testing, "What the app saw":

> Tests passed on this code · 3 files not committed · 2 commits not pushed

Each part is a fact with its sign: the state of the tests as the tab Testing judges it, files that are not committed, commits that are not on the server, and the pull request if one is known. Nothing green but what the app saw itself.

**Claude's own word beside it.** `update_summary` gets one more field that may stay out: `claims`, with `tests` ("passed", "failed", "not run"), `committed` and `pushed` (yes or no). Its text is in the tool, so a conversation that is taken up again reads it too. Where Claude's word and the fact differ, that part stands out: "Claude says the tests passed. The app saw none on this code." Where they agree, nothing more is said. Without the field there are the facts alone.

**What must be true**

- The app never says that Claude is wrong, only what it saw and what it did not see. Without a fact there is no comparison.
- A fact has the age of its look, and a claim the code it was made on: when the code has changed since, the claim is old and compared with nothing.
- "Pushed" means what this Mac knows of the server since the last fetch, and says so. The app fetches nothing.
- No run of Claude Code for it, and no question to the user.
- Reading does not write: `git status` without its optional lock, as everywhere.
- The status of the ticket, its alerts and "Mark done" do not depend on it.

## Not now

A warning before "Mark done", the same for a colleague's branch, asking Claude to put both changes together.
