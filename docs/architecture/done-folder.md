# The folder of a ticket that is marked done

## What it does

After the user's own "Mark done" the ticket's worktree is removed, when nothing at all is lost by it. It waits ten seconds, says what it did in one line at the ticket, and Undo brings the folder back. The branch, the conversation, the ticket and its files stay, always. Why, is in `docs/specs/2026-12-28-done-cleanup-design.md`.

## Files

- `src/shared/doneFolder.ts`: the setting (`DONE_FOLDER`), and what is known of one folder (`DoneFolder`).
- `src/main/git/doneDesk.ts` (`createDoneDesk()`): the ten seconds, the question, one removal after the other, Undo, the quit.
- `src/main/git/removeFolder.ts`: `mayGo()`, `removeOf()`, and `folderOfDone()`, which says whose folder is meant. The way itself is that of "Remove" ([ports.md](ports.md)).
- `src/main/git/onlyHere.ts` (`onlyHere()`): what is in a folder that nobody else has, with the list of folders that are made again (`MADE_AGAIN`).
- `src/main/git/stamps.ts`: whether a file is still the one that was read.
- `src/main/git/filtered.ts` (`lostByFilter()`): files that go through a filter of git, such as Git LFS.
- `src/main/git/reposInside.ts`: a clone inside a folder that is made again (`repoBelow()`), and a repo of its own around files that this one has too (`repoAround()`).
- `src/main/sessions/whoIsIn.ts` (`createWhoIsIn()`): programs and sessions of Claude Code that work in it.
- `src/main/git/roomOf.ts`: the room that a folder takes, for the button in Worktrees.
- `src/main/sessions/sessionManager.ts` (`makeAgain()`): makes the folder again, and starts nothing.

## How it works

1. **Marked.** The handler of `tickets.markDone` saves the ticket, answers, and only then tells the desk (`marked()`), of tickets that are joined ([joined.md](joined.md)) of each by itself. A ticket that a check, a Jira sync or "Leave out messages from" marks done never gets there.
2. **A first look** (`mayGo()`): a folder that stays is said at once, with the reason. Who works in it is not asked yet, as its own session is still ending then. With "Ask me" the line asks, and only when the folder could go. Where the repo has a clean-up command it always asks, and names the command (`runs`).
3. **What Undo does not bring back** is said before, and as long as Undo is there: "Undo brings it back without .env and node_modules" (`without`). Named are ignored files that the main folder has too, and what somebody would have to make again. No caches, and nothing that a package manager put there when the repo has a setup command, which the next Resume runs.
4. **Ten seconds** in main. Whatever opens the ticket takes the removal back: Undo, "Reopen", which goes to the desk like Undo, a Resume, and news. The first two call it off at the press, before they wait for their turn to write. So does a join with another ticket (`keep()`), though the ticket stays done: its row is that of both.
5. **Then** the setting and the ticket are read again, and `removeOf()` goes the way of "Remove", with more in front of it. Once before the clean-up command, and once more right before git removes the folder, it asks: sessions of Claude Code that the app has not started, what only this folder has, and whether the removal is still wanted. Programs are asked for after the command, as it may be there to end them. The very last look (`isAsItWas()`) comes after `whyItStays()`: git's list of files once more, and size and times of change of each file that was compared, on both sides. Any difference keeps the folder.
6. **Undo** opens the ticket first. What git is at comes to its end, also when it was begun by the button in Worktrees or the ticket was opened by news. A folder that is gone is made again after that, on its branch; the setup command and the conversation wait for the next Resume, which tells Claude.
7. **Worktrees** marks the folders of done tickets (`ofDone`) and measures them one after the other, only while the page is open. Its button names the clean-up commands beside it, and sends one ticket after the other through the same `removeOf()`.

| In the folder | What the app does | Where |
| --- | --- | --- |
| Changed, staged or new files | stays | `onlyHere()`, then git itself |
| A tracked file with a `filter`, when git would not write the same bytes again, or the filter fails or takes over 10 s | stays | `lostByFilter()` |
| One of Git LFS, unless its sha256 is that of the pointer and the store of the repo has the object | stays | `lostByFilter()` |
| Edits that git was told to hide | stays | `whyItStays()` |
| Commits that are not pushed | stays | `whyItStays()` |
| The same on a branch whose upstream is gone from the server, as after a squash merge | goes, as the branch keeps them; for "Remove" in Worktrees too | `whyItStays()` |
| A commit on no branch that only this folder's log knows: made here, or left here by a checkout, a reset or a rebase | stays | `onlyHere()` |
| A rebase, merge, cherry-pick, revert or bisect that is half done | stays | `halfDoneAt()`, `onlyHere()` |
| A folder that is made again (`MADE_AGAIN`), where git ignores that very folder by its name | goes | `onlyHere()` |
| `.pytest_cache`, `.mypy_cache` or `.ruff_cache` that only its own `.gitignore` hides, with the tag of a cache in it (`CACHEDIR.TAG`) and no file of git's | goes; without the tag, or as a link, it stays | `madeAgainOf()` |
| One with such a name deeper in another ignored folder, as `data/target` in a `data/` | is looked at like any other | `onlyHere()` |
| A `.git` anywhere in such a folder, or a bare repo; more folders than can be read in 10 s | stays, and the line says where | `repoBelow()` |
| A `.git` in a folder with files of this repo, or in one above it | stays, and the line says where | `repoAround()` |
| Ignored files that the main checkout has too, byte for byte | go | `onlyHere()` |
| Any other ignored file ("only this folder has local.env, which git ignores"), or too many to look at in 5 s | stays | `onlyHere()` |
| Submodules, a lock, git settings or marks of its own | stays | `onlyHere()` |
| Another worktree inside it | stays | `whyItStays()` |
| A session of the app, or of Claude Code elsewhere, or a program | stays | `busyIn()`, `createWhoIsIn()` |
| Another ticket that is open and has the same folder | stays | `folderOf()` |
| A folder of the user's own, the main checkout | is never looked at | `folderOf()` |
| A folder outside `.claude/worktrees` | stays: the app could not make it again | `folderOf()` |
| Nothing: it is gone, or empty | left as it is, as git may have staged files of it | `folderOf()` |

## What must stay true

- **Nothing that git does not have is ever gone.** `tests/main/doneFolderDays.test.ts` plays random days, with a clone inside, a filter, a rebase on no branch and a Reopen in the middle, and compares with books of its own; a new check is taken out once, to see the days fail. `tests/main/onlyHere.test.ts` and `tests/main/doneFolder.test.ts` have one test for each row above.
- **What cannot be read or decided keeps the folder,** and says so: an error, a warning of git (`isWhole`: of a folder without the right to read it says no more than that, and ends well), a time limit, a ticket or settings that cannot be read, a list of Claude Code in a form that is not known. `onlyHere()` never turns a failure into "nothing there".
- **The clean-up command never runs by itself:** `docker compose down -v` deletes a database that is not in the folder. `removeOf()` gets the command that the user was told of (`told`) and runs no other one: after a change in Settings the line asks once more, and the button in Worktrees says to look again. `tests/main/doneFolder.test.ts`, `tests/main/doneDesk.test.ts`.
- **A damaged word in the settings means "leave",** and so does a `settings.json` that was set aside. Only a missing one is the default. `tests/shared/settings.test.ts`, `tests/main/ticketStore.test.ts`.
- **"Mark done" never waits and never fails because of the folder.** `tests/main/ipc.test.ts`, "the folder after "Mark done"".
- **A quit keeps the folder.** The desk is stopped first of all, each step asks once more, and the quit waits a moment for a git that is at it. `tests/main/doneDesk.test.ts`, "a quit".
- **A name in `MADE_AGAIN` counts only in a line of git's own** (`status --ignored`), by a pattern that names it: with `data/*` a `data/build` has such a line too. The three caches of Python tools are the only exception, and have to have their tag. Never while git has a file in that folder, and never for a file or a link of that name. A name that people use for results too, such as `out`, does not belong there.
- **Only Worktrees looks at a folder for the user.** "Remove" there tells of ignored files and asks none of this.

## Traps

- **A gap is left before git deletes.** Measured on 28 December 2026: an ignored file, written after the last look, was still lost 0.04 s later in a repo of 5 files, and up to 0.25 s later in one of 3,000. The last look itself took 0.03 s and up to 0.24 s. A file that git does not ignore is safe there too, as git asks for those itself. What is written there while git deletes can be lost as well, and that takes as long as the folder is big: 8 s with a made-up `node_modules` of 60,000 files. A clone that begins in a folder that is made again, after the walk through it, is not seen either: that is the time of `whyItStays()` more.
- **The result of a rebase or a pull on no branch** has no word of its own in git's log. What a "checkout: moving from <id>" leaves has to be on a branch, on one of a server, or have a tag.
- **"Clean" is git's word for what is left after the filter.** nbstripout takes the outputs out of a notebook before a commit, and `git status` says nothing of them. So the bytes on the disk are compared: first with the blob, then with `git cat-file --filters`. When the words for a filter are taken away, git does not look at the files again, so where the repo has a filter beside LFS every tracked file is compared: 3,000 files in 0.5 s.
- **Git LFS is never run,** as it would fetch what its store does not have. The store is in the git folder that all worktrees share.
- **`git init` in a folder of the repo changes nothing in `git status`** while both have the same files: git never names a `.git`. The commits in it go with the folder.
- **A clone in `node_modules`, `.venv/src` or `build/_deps` can have commits of the user's,** and git names none of it. So all folders in there are read, and no file. A made-up `node_modules` of 60,000 files in 8,700 folders took 0.8 s, and 1.5 s the first time, on an M4 Pro on 28 December 2026. One that the disk has not read since the Mac was started was not measured; the limit is 10 s.
- **git has no line for a cache that only its own `.gitignore` hides,** but one for each thing in it. pytest 9.2, mypy 2.5 and ruff 0.17 write a `.gitignore` with `*` and a `CACHEDIR.TAG` with the standard first line (looked at on 28 December 2026; ruff ends it without a line break). So these three count by the tag (`TAGGED`). The tag under any other name frees nothing: anybody can write one.
- **git goes on when it cannot delete a file,** such as one in a folder without the right to write (measured with git 2.54): then its entry is gone, what is left of the folder stays, and the line says "git could not delete it, or not all of it". git's own words stand only in Worktrees after "Remove". Nothing is lost, as all of it was looked at before, but Resume wants that rest moved away first.
- **A main checkout can lead back.** Its `.env` can be a link into the very folder that goes: the same bytes, once. So its real path is compared, too.
- **git removes the entry of a folder that is gone without a word,** and what was staged goes with it (measured with git 2.54).
- **`git worktree remove` lets a bisect go,** and commits that were made on no branch. git itself warns of neither.
- **Submodules and a lock are refused by git alone,** which is asked last: by then the clean-up command would have run.
- **`lsof` writes letters outside of ASCII in its own way** without a language in its environment, and an app that was started from the Finder has none.
- **Claude Code keeps "don't ask again" in the main checkout's `.claude/settings.local.json`,** also from a worktree, so that file is no obstacle (its page on worktrees).

## How to check it

- `npx vitest run --project node tests/main/doneDesk.test.ts tests/shared/settings.test.ts`
- `npx vitest run --project node-spawn tests/main/onlyHere.test.ts`, and the same with `tests/main/whoIsIn.test.ts`, `tests/main/doneFolder.test.ts` and `tests/main/doneFolderDays.test.ts` (`SEEDS=100` plays more, `FIRST=101` begins at another one).
- `npx vitest run --project renderer tests/renderer/doneFolder.test.tsx tests/renderer/WorktreesView.test.tsx`
- In the preview: mark SHOP-198 done. Its repo has a clean-up command, so the line asks: press Remove, then Undo or Reopen.
