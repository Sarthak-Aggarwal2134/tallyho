# Two tickets that change the same file

## What it does

When two open tickets of one repo change the same file, each in a worktree of its own, the page of both says so: which ticket, which file, and whether it is on the same lines. The file has a sign in the tab Changes, and both rows in the list have one. Nobody has to merge first to find out. The app only says it: it tells Claude nothing, merges nothing and changes no file. Why, is in `docs/specs/2026-12-28-same-file-and-done-design.md`.

## Files

- `src/shared/sameFile.ts`: what main and the window know alike: the types, the order (`inOrder()`), when a line that was put away comes back (`isPutAway()`), the words about the lines (`linesWords()`).
- `src/main/same/sameDesk.ts` (`createSameDesk()`): when it looks, what it keeps, whom it tells.
- `src/main/same/readPairs.ts` (`createPairReader()`): one look at one ticket, with git.
- `src/main/same/changedIn.ts` (`changedIn()`, `quietly()`): which files a ticket changes, with every program of the repo turned off.
- `src/main/same/compare.ts` (`openComparison()`): whether two versions of a file clash.
- `src/main/same/sameIpc.ts` (`registerSame()`): the window's calls. What was put away is in `same-file.json` of the ticket's folder.
- `src/renderer/src/same/sameStore.ts`, `SameFileLine.tsx`, `SameSign.tsx` beside it: the last word of main, the line, the sign on a row. `src/renderer/src/styles/same.css`: the look.

## How it works

1. **It looks** after a turn, after a start or a Resume (`session-launched`), and once the ticket has been open for a moment (300 ms, so stepping through the list asks for nothing). Never by itself. One ticket at a time: an opened one goes first, and each waits only once. A look that runs is finished and told, also when a turn ends meanwhile, and then one more follows. After a turn the next look at the same ticket waits five times as long as the last one took (`PAUSE`), as a look can be longer than a turn.
2. **Who counts:** a ticket that is shown and not done, and can have a folder of its own (`hasOwnFolder()` in `src/shared/ticket.ts`): not "No repo copy", and of a session that was taken over only one in a worktree of the user's own. Its `.git` file leads to the same shared git folder (`sharedGitOf()`). That is read from the disk. Without a second one no git runs.
3. **The files** of the ticket at hand are those of the tab Changes: what differs from each branch point, committed or not, and what git does not know. Each other ticket is then asked for these files alone. That is one git for each, and one more the first time, for where its branch began. Where the two began at different commits, a file that one only changed can be new and unknown to git in the other (`isApart`).
4. **Only for pairs that share a file:** the commit where the two part. A file that one of them has as it is there is left out (`sinceParted()`), as a branch that began on the other's branch has all of its files. A file that is committed has its id by then; one that is not is copied to get one, by the look of the fingerprint (`filesNow()`, [testing-and-exploration.md](testing-and-exploration.md)), and only once for each time that it was written.
   A file that goes through a filter, as with Git LFS, counts once both have committed it (`committedIn()`): before that nobody can say whether it was only touched.
5. **What was compared is kept** by the ids of all versions that went into it (`createKept()`), so nothing is merged twice, and a look at twenty tickets that all change one lock file is again one git for each.
   **The merge** runs in a temporary folder that is a small repo of its own. What it needs is copied there with `git pack-objects`, and then `git merge-tree` says for each file whether it clashes. Two seconds for each pair at most (`LIMIT_MS`), and no file above 2 MB (`MAX_FILE_BYTES`).
6. **The word about the lines** is "the same", "other", or none. None: too slow, too large, a picture, a deleted file, a link, a file that is new in both (git may find where each came from), one that both made the same, line ends in the folder that are not those of git (`oddLineEnds()`), another way to merge in the attributes or the settings (`mergedOtherwise()`), or no single commit where the two part. It is also none when one of them clashes already with what the other has taken in from main: nobody can say then whose lines these are.
7. **Told** to the app and to the window with the whole ticket (`sendTicket()`), and only when something is another. A ticket that is done, merged or in another folder is out at once, without a look.
8. **The line** stands in the shared place under the header (`HeadLines.tsx`, [window.md](window.md)): on the same lines right after a plan that waits, otherwise after that of Claude's memory.
   **Put away** is what stood in the line at the press. It comes back for another file, another ticket, or when it is on the same lines by now. The signs stay, as both still change the file.
9. **The other ticket** opens beside this one, or in its place where there is no room. From the window with the whole ticket it opens in the app, and main leads only to a ticket that shares a file with this one (`isPair()`).

## What must stay true

- **Nothing in the user's repo is another after a look:** no file, no time, no lock. Of an index in two parts (`core.splitIndex`) git itself puts a new time on the shared one, as each `git status` does. `tests/main/sameFile.test.ts`, "no trace", compares every file before and after, with loose and packed objects, and commits in both folders while it looks.
- **The merge never runs beside the repo's objects.** git puts a new time on an object, or on a whole pack, that a merge would make again. Only `ls-tree` and `pack-objects` see them, which make none. The same test.
- **No program that the repo or the user has set runs:** hooks, filters, merge drivers, the file monitor, `diff.external`, also those that only one worktree or one branch has. "no program of the repo runs", "the user's own settings of git".
- **What goes through a filter is said only once it is committed on both sides,** and without a word about its lines. The same test.
- **Without a second worktree git is not asked,** and with twenty tickets at work a look is one git for each of the others. "twenty tickets of one repo at work" counts them.
- **The app says of the lines only what git could tell,** and never says that a file is in danger or that Claude did something wrong.
- **What is said is what is there.** `tests/main/sameDays.test.ts` plays random days with real git beside a plain model.
- **The line can always be put away.** What one press takes and what is kept have one limit (`MAX_SHOWN`), far above what two real changes have in common. `tests/main/sameDesk.test.ts`.
- **An older word never comes after a newer one:** what is told goes in turn (`tell()`). `tests/main/sameDesk.test.ts`.
- **A ticket's own window asks for its own ticket alone.** The list of all is the app's. `tests/main/sameIpc.test.ts`, `tests/main/windowGate.test.ts`.

## Traps

- **A plain `git diff` runs the filters of the repo,** and that of Git LFS writes into `.git/lfs`. The tab Changes does that when it is opened. A look that nobody pressed for must not, so `changedIn()` has a list of its own; "has the same files as the tab Changes" holds the two together.
- **Lines beside each other clash too:** git takes line 5 of one and line 6 of the other as one place, and the app says "on the same lines".
- **A new way to merge in the attributes** of the other ticket's folder is seen with the next change of one of the two files, as the word is kept until then.
- **A change that both made alike** and others that they did not make alike count as "other lines" when git can put them together.
- **What the user's own editor changes** is seen at the next end of a turn or when a ticket is opened. After a start of the app nothing is known until then.
- **An older git** cannot merge two trees with a base that it is told (tried with 2.54 alone). Then the line says only that both change the file.
- **A branch that began at several commits,** as after merging main and origin/main, gets no word about the lines.

## How to check it

- `npx vitest run --project node tests/shared/sameFile.test.ts tests/main/sameDesk.test.ts tests/main/sameIpc.test.ts`; `npx vitest run --project renderer tests/renderer/sameFile.test.tsx`
- `npx vitest run --project node-spawn tests/main/sameFile.test.ts`, and `SEEDS=40` before `tests/main/sameDays.test.ts` for more days; `FIRST=` begins at another one.
- In the preview SHOP-214 and SHOP-198 share three files, and SHOP-198 and TD-1 one on other lines.
