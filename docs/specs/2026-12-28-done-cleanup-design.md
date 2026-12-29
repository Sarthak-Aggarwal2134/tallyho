# When a ticket is done, its folder goes

Asked for on 28 December 2026: "add cleanup of worktree on the task is mark done". His own five worktrees held 1.3 GB on that day.

## What happens
- **After the user's own "Mark done"** (in the header, on a row, in To do, in a small window) the ticket's worktree is removed, when nothing can be lost by it. Never after a "done" that came from Jira or Slack by itself.
- It is the "Remove" that Worktrees has (`createRemover()`), with every check of it and the repo's clean-up command: a folder with changes that are not committed, with commits that are not pushed, with something half done, with edits that git hides, with another worktree in it, with a session of another ticket, or one that is the user's own, stays.
- **One check more, as nobody looks at the folder now:** files that git ignores go with a folder without a trace. Those that are made again (what a build, a package manager or a cache writes: `node_modules`, `.venv`, `dist`, `build`, `target`, `__pycache__` and the like) do not count. Any other one, such as `.env.local`, keeps the folder, unless the same file with the same content is in the main checkout.
- **It says what it did, in one line at the ticket:** "Done. Its folder is removed, the branch stays. Undo", or "Done. Its folder stays: 2 files are not committed. Look". Undo makes the folder again and opens the ticket again; it is the way back that Resume has already (`restore.ts`), so later a "Reopen" and a Resume do the same.
- The removal waits ten seconds, in which "Undo" costs nothing at all, and goes on while the user is elsewhere. A quit in between lets the folder stay.
- "Mark done" itself never waits and never fails because of the folder.
- **Several tickets marked at once:** one after the other, and one line for all.
- **Worktrees** gets a button over the list, when there are any: "Remove 4 folders of done tickets (1.3 GB)", with the same checks and one line for each that stays, for what is there from before.

## The setting
Settings, General: "When a ticket is marked done": **"Remove its folder if nothing is lost"** (the default), "Ask me", "Leave its folder". It saves at once.

## What must stay true
The branch, the conversation, the ticket and its files in the app's own folder stay, always. Nothing is removed by force. What the app cannot read or decide keeps the folder.
