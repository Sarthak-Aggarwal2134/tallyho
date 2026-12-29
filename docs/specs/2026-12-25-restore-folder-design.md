# Restore the folder and resume: design

Status: **approved on 25 Dec 2026**. The git behaviour was tried with git 2.54 in throwaway repos. What is said about Claude Code comes from its documents, not from a run.

## What you get

A ticket's folder can vanish: deleted by hand, by "Remove worktree", or by a clean-up of the disk. Today Resume then says "The working folder is gone" and offers only a new conversation. With this, one click makes the folder again in the same place, on the same branch, runs the setup command, and carries on the same conversation. Before the click you read what comes back and what does not.

## What comes back

| | Git still lists the folder (deleted by hand or by a clean-up) | Git has forgotten it ("Remove worktree", or a prune) |
|---|---|---|
| Commits | yes | yes, while the branch or its last commit is there |
| Stashed work | yes, it is kept in the repo | yes |
| Staged files (`git add`), a rebase or merge half done | yes, except what was not staged | no |
| Changes never staged, new files never added | **no** | **no** |
| Files that git ignores (`.env`, `node_modules`) | **no**, only what the setup command makes | **no**, the same |

The app cannot know whether there were changes of the last two kinds, so it always says that they do not come back.

## What you see and click

Resume on such a ticket shows this in the terminal area. It is read from git, and nothing is changed yet:

> **This ticket's folder is gone:** `.claude/worktrees/ABC-12`
> - **Comes back:** the branch `abc-12-search` with its last commit (a1b2c3d, 21 Dec), 2 staged files, and this conversation.
> - **Does not come back:** changes that were never committed or staged, and files that git ignores, such as .env. The app cannot tell whether there were any.
> - If the folder is in the Trash, put it back instead: then nothing is lost.
> - The setup command runs again: `npm ci`. Claude is told with your next message that the folder was made again.
>
> **[Restore and resume]** [Start again] [Dismiss]

The words change with the case (next table). If the conversation was last used more than 30 days ago, one more line: "Claude Code may have deleted this conversation: it keeps them for 30 days unless you changed that." The dialog of "Remove worktree" gets one more sentence: "You can bring the folder back later with Resume on its ticket." After it the ticket shows Resume, no longer Start.

## The cases

| What the app finds | What happens | What it says |
|---|---|---|
| 1. Git still lists the folder, also when it is locked | The folder is connected again, on the branch (or the commit without a branch) that git has for it | as above |
| 2. Git has forgotten it, the branch is there | A new worktree on that branch, as it is now | without "staged files". If the branch has moved: "The app last saw it at a1b2c3d. It is now at d4e5f6a." |
| 3. The branch is only on origin | A new local branch from it. If the last commit the app noted is still in the repo and origin's branch does not have it: a new local branch at that commit instead. *(Changed on 25 Dec 2026, after a review: such a commit was never pushed, and the note of the next turn would write over the only pointer to it.)* | "The branch is only on origin. It comes back as it was at your last fetch." Or both commits by name, and that origin's stays as it is |
| 4. The branch is gone, the last commit the app noted is still in the repo | The branch is made again at that commit | "The branch was deleted. It is made again at the last commit the app saw (a1b2c3d, 21 Dec). Later commits are not in it." |
| 5. The branch is gone, and no commit is known or left | Nothing | "The branch `abc-12-search` is gone, and the app knows no commit of it that is still in this repo. If it is on a server, fetch it, then try again." [Try again] [Start again] |
| 6. The branch is open in another folder | Nothing | "The branch `abc-12-search` is open in `<folder>` (ABC-9). Switch that folder to another branch, then try again." [Try again] |
| 7. Something else is at the path: a file, a link, or a folder with anything in it | Nothing. An empty folder counts as gone | "Something else is at `<path>`. It is not this ticket's worktree, so nothing was changed. Move it away, then try again." [Try again] |
| 8. The repo itself is not there | Nothing | "The repo is not at `<path>`. If you moved it, move it back. If it is on a drive, connect it. Then try again." [Try again] |
| 9. The folder was outside `.claude/worktrees/` (adopted) | Nothing: it may be on a drive that is not connected | the words a start has today: connect the drive, or run the git command it names |
| 10. The setup command fails | The folder stays | "Couldn't resume. Setup command failed:" and its output. [Try again] runs it again, then resumes |
| 11. Claude Code no longer has the conversation | The folder stays | as today: "No conversation found", [Try again] [Start again] |

While git lists a folder, it refuses to delete its branch and to open it elsewhere. So 3 to 6 come after "Remove worktree" or a prune.

## What the app knows today

- **Saved with the ticket:** repo, folder, branch name, start mode, session id. **Not saved:** the last commit, the base branch, and a branch that was renamed or changed in the folder later.
- **"Remove worktree" deletes folder, branch, start mode and session id from the ticket.** So nothing can be restored after it.
- **Resume checks only that a folder is there,** not that it is a worktree. In a plain folder at that path git means the main checkout, and Claude would commit there. That is a fault today, and is worth fixing even without this feature.
- **Resume never runs a setup command,** also when the ticket says that one is still due.

## Ways to build it

- **A. Connect again, and make anew only if git has forgotten the folder. My pick.** For case 1: make the empty folder, `git worktree repair`, then `git checkout-index -a`, which writes no file over another. For 2 to 4: `git worktree add`, as Start does. Then setup and `--resume`. It is the only way that keeps staged files and a half-done rebase, it needs no `--force`, and it deletes nothing in git.
- **B. Start again, but with the old session id.** The least code: `prepareWorkspace()` does most of it. But it first clears git's entry for the folder, and what was staged goes with it. It also takes another folder that has the branch open without asking.
- **C. Leave it to Claude Code** (`claude --worktree <name> --resume <id>`). It uses branches of its own (`worktree-<name>`), and its documents say that it overwrites such a branch without checking for unmerged commits. No.
- **Not proposed: a hidden copy of uncommitted work after each turn.** It would be the only way to bring that back too. But it would write into your repo, secrets included.

## How it works

1. **Look.** A new call reads the case, branch, last commit, number of staged files and setup command. It changes nothing.
2. **Click.** Main looks again. If anything differs from what you were shown, it stops and shows the new facts.
3. **One step holds the ticket's place** from the click until Claude Code runs. It notes that setup is due, makes the folder, checks that it is its own worktree on the expected branch and commit, runs the setup, and launches. Mark done or a quit ends it as they end a start.
4. **Same path, same conversation.** The app does not look for conversations itself: it starts `claude --resume <id>` in the folder. Claude Code files them by the folder's path, so the same path finds it first. From another path it is found by its id, by the documents, since 2.1.223; the app needs 2.1.259.
5. **Telling Claude.** A resumed conversation keeps its first system prompt, so a new line there would not be read. The app answers your next prompt's hook with one note: made again, from which branch and commit, uncommitted changes are gone, read files again. Nothing is typed into the terminal, where a question of Claude Code may be waiting.
6. **Ports and trust.** The app's port and token are new at each launch already. A server that the old folder left running keeps its port, and the app does not stop it. By the documents trust belongs to the main checkout, so no new question is expected. If one comes, it waits for you as today.
7. **From now on** "Remove worktree" leaves folder, branch, start mode and session id with the ticket. After each turn, and at "Remove worktree", the ticket also notes its branch and last commit. Git may clean up a commit without a branch once it is about two weeks old, so case 4 has a time limit.

**Size:** middle. New `src/main/git/restore.ts`. Changed: `sessionManager.ts`, `worktrees.ts`, `eventServer.ts`, `ipc.ts` (main, shared, preload), `ticket.ts`, `StartProblemView.tsx`, `startTicket.ts`, `WorktreesView.tsx`, the preview, `docs/architecture/sessions.md`. In three steps: the check in Resume; the restore; the note of the last commit. The list of tickets that can adopt a worktree leaves out those that have a folder saved, so it has to look at whether the folder is there.

## What must never happen

- **Work lost without a word.** No `--force`, no prune, no clearing of a listed folder. If git fails, only an empty folder that the app itself made is taken away.
- **A branch moved.** A branch is made only where that name is free (`-b`, never `-B`). There is no reset and no fetch.
- **A folder of yours overwritten,** or Claude started in a folder that is not the ticket's worktree.
- **Text of others at work.** Branch names, paths and what git prints are cleaned and cut to one line, in the panel and in the note for Claude.
- **Two sessions on one conversation.** The app allows one for each ticket, also during a restore. It cannot see a Claude that you resumed yourself in another terminal: that is so today, and Claude Code's documents warn that messages can then be missing.

## How it is proven

- Tests with real git in temporary folders, one for each case, with checksums of branches, index and other folders before and after. Also: git fails halfway, a hook of the repo switches the branch, a quit during setup, two clicks, facts that change between look and click.
- Tests with the scripted Claude: same id, same folder, setup before launch, the note given once, nothing typed.
- The preview shows each text, in every theme and by keyboard. Then the real tries below, in a throwaway repo.

## What is not in it

Uncommitted work, a repo that moved, adopted folders outside `.claude/worktrees/`, a restore for many tickets at once, and tickets whose worktree was removed before this version: their branch is no longer known.

## Open questions

For you:
1. After "Remove worktree", Resume instead of Start? **Yes:** you asked for it, and "Start again" stays one click away.
2. May the app note branch and last commit after each turn? **Yes:** two quick reads of git, and without it case 4 is not possible.
3. If the branch is open in another folder: refuse, or work there? **Refuse:** that folder may hold your own work.
4. If the work was merged and the branch deleted: carry on the conversation on a new branch from main? **Later:** Claude would remember code that is not there in that form.

For a real try, with your consent, in a throwaway repo:
1. Same path: talk, quit, delete the folder, make it again, `claude --resume <id>`. Is the conversation there, and does it ask for trust? **Expected: yes, and no.**
2. Another path: the same with a folder of another name. Write one message, quit, resume from both paths. **Expected: found each time. Not needed for this version.**
3. The note: after 1, ask Claude what it was told about the folder. **If nothing arrives, the panel gives you the sentence to copy.**
4. `/rewind` after 1: does it bring back an edit that Claude made and nobody committed? **Promise nothing until seen.**
5. Does Claude Code's own clean-up delete the app's clean worktrees? Its documents exempt only those made by hand outside `.claude/worktrees/`. Try with `CLAUDE_CONFIG_DIR` set to an empty folder and `cleanupPeriodDays` 1, never with your own data. **Assume it can.**
