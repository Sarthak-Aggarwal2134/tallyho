# The Changes tab: the lines of a change

## What it does

The fifth tab of a ticket. Above the lines stands "What people get", with a page of its own ([people.md](people.md)). The tab shows the lines that the ticket changed since its branch began, committed or not: the files on the left, the lines of the open one on the right, in two columns or one. Each file can be ticked as viewed. A press on a line's number, or a drag over several, writes a comment there, and all open comments go into Claude's terminal as one draft. In the place of the ticket's own lines it can show those of a pull request on GitHub, read with the user's own `gh`, and his comments on those can go to GitHub as one review.

## Files

- `src/shared/diff.ts`: what main and the window know alike: the parts of a file (`DiffHunk`), git's words to parts (`parsePatch()`), and the bounds (`boundedBody()`).
- `src/main/diff/diffDesk.ts` (`createDiffDesk()`): what the window may ask for, and the last list of each ticket.
- `src/main/diff/ticketLines.ts` (`ticketBody()`): one file of a ticket, from git and the folder.
- `src/main/diff/diffIpc.ts` (`registerDiff()`): the window's calls. From a ticket's own window a pull request counts only when that ticket was given it last (`shownBy`), as main has those of all tickets in one place. `src/main/diff/reviewFile.ts`: `review.json` in the ticket's folder, with the ticks and the comments.
- `src/shared/review.ts`: a comment, where its lines are now (`placeOf()`), and the draft for Claude (`draftOf()`). `src/main/diff/reviewDesk.ts` (`createReviewDesk()`): saving. `src/main/diff/typist.ts` (`createTypist()`): the way of a draft into the terminal.
- `src/renderer/src/dashboard/changes/Comments.tsx`: a comment under its lines. `reviewStore.ts` beside it: what is being written.
- `src/shared/pulls.ts`: which address is a pull request (`parsePull()`), and which ones a ticket names (`pullsIn()`). `src/main/diff/gh.ts` (`createGh()`): starts `gh`, and says in plain words why it could not (`problemOf()`). `src/main/diff/ghHosts.ts` (`createGhHosts()`): whether `gh` is signed in to a host. `src/main/diff/pullReader.ts` (`createPullReader()`): reads one.
- `src/main/diff/reviewSender.ts` (`createReviewSender()`): the one call that writes to GitHub, and what counts of its answer (`judge()`). `src/renderer/src/dashboard/changes/ReviewDialog.tsx`: what is shown before it goes, and what became of it.
- `src/renderer/src/dashboard/changes/ChangesTab.tsx`: the tab, and what stands there without a change. `Files.tsx` beside it: the files, the open one, the keys, and the way into the terminal, for a ticket and a pull request alike; `FileList.tsx` and `FileLines.tsx` are its halves, and react-diff-view draws the lines. `PullPart.tsx` and `pullStore.ts`: a pull request.
- `src/renderer/src/dashboard/changes/useToTerminal.ts`: the press that puts a draft into the terminal, for the comments and for a situation. `changesStore.ts` beside it: which file is open, and the line that somebody was led to (`useGoal()`).
- `src/renderer/src/dashboard/changes/lines.ts`: from `DiffHunk` to what is drawn: unfolding (`unfolded()`), two columns (`paired()`), signs for hidden characters (`shownLine()`), the language of a file.
- `src/renderer/src/dashboard/changes/tokens.ts` (`tokensOf()`): the colours, which run in `highlight.worker.ts`; `highlight.ts` asks it. `src/renderer/src/styles/changes.css`: the look. The colours come from the theme (`diffColors()` in `src/shared/theme.ts`).

## How it works

1. **The list** is that of the Graph tab: `graph.change()` in main, with the same files and counts, and one reading for both. `renamedIn()` says in addition which new file is a deleted one with another name.
2. **One file** is read when it is opened: `git diff` from the commit that the list was counted against (`since`) to the folder as it is. The whole file goes along when it fits these parts (`isOf()`), for what stands between them.
3. **Bounds:** more than 3,000 changed lines, or a line of more than 2,000 characters, is held until it is asked for; more than 20,000, or 100,000 in a line, is not shown.
4. **Read again** as the Graph tab is (`useReading()`): after a turn, a moment after an edit, with each summary. The open file is read with each new list, and what is on screen stays the same object when nothing changed.
5. **The tick** is kept with a seal of the changed lines that were on screen (`sealOf()`): not of their numbers, so that a commit, or somebody's lines above them, takes nothing away. For a ticked file the list says whether the seal still fits; it is worked out again only when the file was written, or when the branch point moved. That is a git for each ticked file, so `createTurns()` (`src/main/diff/turns.ts`) lets four run at once, and the file that is opened goes first.
6. **The colours** come from a worker, for the open file alone, and with the whole file as it was, or a comment that begins above a part would not be known. Without them the lines are there all the same.
7. **A comment** is saved in main with each letter. It keeps the number and the words of its lines, and the words of the line before and behind them. `placeOf()` leaves it at its number as long as the words are there. At another number the words alone are no proof: a neighbour with words has to be as it was, or both neighbours, or further lines of the comment. Of several such places the one with the most of that counts, and then the nearest, when no other is as near. A hidden line that has one is unfolded. Lines that are gone: it stands above the file, with their words. A renamed file has the comments on its name before (`nameNow()`, in the window and in main). When its file is not in the list any more, or the ticket has no folder, it stands above the files (`LostComments`), where it can be copied, given to Claude and removed.
8. **To Claude:** `toClaude()` works out where the lines are now, writes one draft and gives it to the typist, and that to the session manager's `paste()`, which types it without Enter. While the session is "not ready", as after a Resume, it tries again for up to 45 s, and looks for an open question right before each try. "Resume and ask Claude" resumes first, and types nothing when that failed.
9. **A pull request** is read with `gh pr view --json`, `gh pr diff` and once more its commit: when that moved meanwhile all is read again. Main keeps the last six in memory, and the last of each ticket besides, as its window can still show it. The files and counts come from the lines. What stands between two parts is asked of GitHub only when somebody unfolds it, or when a comment is not where it was in the parts (`gh api --method GET`, for the commit that is shown). Main keeps that file with the commit. When the ticket's page has been in another window, the one that he looked at is read again (`forgetPull()`).
10. **Which one:** that of the ticket's branch, one by its number in the ticket's repo, or any by its link. A ticket that names one and has no changed file of its own opens with it; with work of its own it is that of its branch. Nothing else is asked by itself, and a link is read by itself only when `gh` is signed in to its host (`waits`).
    Of that of the ticket's branch the app also asks for its review and its checks (`standsOf()` in `src/main/diff/pullChecks.ts`), in calls of their own (`gh pr view` and, as only that names the event of a check, `gh pr checks`). A check that failed counts until a later run of the very same one (workflow, name and event) has passed, and those that were all skipped have not passed. They are apart, as some sign-ins may read a pull request and not its checks, and then nothing else is lost. It is noted for the board ([service-board.md](service-board.md)) and for the line "What the app saw" ([testing-and-exploration.md](testing-and-exploration.md)); nothing asks GitHub for that line.
    **Which host:** a link counts when its host is github.com, or one that `gh auth status --hostname <host> --json hosts` calls signed in. A yes is kept while the app runs. For any other the tab says how to sign in, once the user has pressed. The name of a pull request says its host when that is not github.com (`shortName()`), and so does the window for a review.
11. **"Send your review"** shows every comment, the text above them and what the review says. `payloadOf()` makes of these what GitHub gets: the window shows it and hands it over, and main makes it once more from what it has saved. A comment on a line that GitHub does not take (unfolded, or gone) goes into the text, and those that Claude was given, or whose lines have changed, are left out until they are ticked. Each stands there with the words of its line, and with where it was when it has moved. The dialog holds what it was opened for (`Opened`): the address, the commit and the comments with their lines. When another pull request or commit is read meanwhile, it says so and sends nothing.
12. **The press:** main asks for the commit once more, writes the mark (`reviews` in `review.json`, `isOpen`), and makes one call: `gh api --method POST`, with the review on its standard input.

| The call ends with | What is said |
| --- | --- |
| an answer with a number and a state | what GitHub calls it; the comments count as sent, and the text goes |
| HTTP 4xx (but 408), or no `gh` | why, its own mark goes and no other, and everything stays |
| anything else | nobody knows: the mark stays, also over a restart, until the user has looked on GitHub |

## What must stay true

- **Only the press on "Send" in that dialog sends a review.** No session, no check, no text of others, no start of the app. `tests/reviewCallers.test.ts` looks for other callers, and for other calls that write; `tests/main/windowGate.test.ts` for a small window.
- **What goes is what was shown,** letter for letter, and to the pull request and commit that were: the press names both, and main refuses when it has read another commit by now, or when its own text is another one. `tests/main/reviewSender.test.ts`, `tests/renderer/ChangesTab.test.tsx`, "goes to the pull request and the commit that its window was opened for".
- **Never twice.** One at a time for each pull request, the mark comes first, nothing is tried again by itself, and an open mark holds back every other one from this ticket. `tests/main/reviewSender.test.ts`.
- **Nothing is sent for lines that nobody read:** when the pull request has another commit by now, that is said first. `tests/main/reviewSender.test.ts`.
- **No comment moves to another line with the same words.** Without the whole file (`isWhole()`) it is where it was or nowhere, and then it is `isUnsure`: nothing says "changed" of it. The window asks for the whole file first, and window and main place it in the same lines, or the review is refused. `tests/shared/review.test.ts`, `tests/main/reviewSender.test.ts`, `tests/renderer/ChangesTab.test.tsx`.
- **The keyboard goes into the terminal only when it was nowhere else:** after a Resume that took a while somebody may be writing a comment, and the next Enter would send the draft. `tests/renderer/ChangesTab.test.tsx`.
- **"Approved" is said only once GitHub has said it.** The state comes from its answer, never from what was asked. `tests/renderer/ChangesTab.test.tsx`.

- **Only an address that was taken apart and written anew reaches `gh`,** or a number: nothing else of what was typed, or of a message, does. No shell, and the user's own words never stand in an argument. `tests/shared/pulls.test.ts`, `tests/main/pullReader.test.ts`, "what is none never reaches gh".
- **Checks have passed only when there are some and all of them did.** One that ran again counts as it ended the last time, and one that nobody knows is still running. `tests/main/pullChecks.test.ts`.
- **Nothing of a pull request is checked out or run.** Its title, text, names and lines are text.
- **`gh` is handed over** (`ReviewDeps` in `src/main/diff/diffIpc.ts`) and looked for in `src/main/index.ts` alone, so no test and no preview reaches the real one. Tests use `tests/fake-gh/fake-gh.mjs`.

- **The window can name only a file of the list.** What is read, and against which commit, is taken from main's own list. `tests/main/diff.test.ts`, "nothing but a file of the list".
- **What was merged from the default branch is not the ticket's.** `tests/main/diff.test.ts`.
- **A link is never followed,** nor a folder that became one meanwhile (`placeIn()`), and reading never writes the index. `tests/main/diff.test.ts`.
- **A line cannot pass for the head of a file or a part:** each part has as many lines as its head says. `tests/shared/diff.test.ts`.
- **Hidden characters are shown** as a sign with their number (`showUnseen()`), and not taken out as elsewhere: a reviewer has to see them.

- **A tick never covers lines that nobody saw:** the window sends the seal of what it shows. `tests/main/diff.test.ts`, "the tick".
- **Every word and every colour of a language reads at 4.5:1** on an added and a removed line, and on the part that differs, in every theme; and "+" and "−" say the same without colour. `tests/themeContrast.test.ts`.
- **What was written is never lost:** saved with each letter, and what could not be saved stays in its field with the reason, also while another file is open. An open field goes along when the page changes windows (`takeOpenComments()`). Every comment stands somewhere in the tab (`sorted()`), whatever became of its file. `tests/main/reviewDesk.test.ts`, `tests/renderer/ChangesTab.test.tsx`.
- **Nothing is typed while Claude may wait for an answer,** nothing without the press on that button, nothing twice, and never an Enter. `tests/main/reviewDesk.test.ts`, "into the terminal".
- **The app never says that a comment was sent to Claude,** only that it was put into the terminal: nobody can see whether the user pressed Enter. One that is changed after that counts as open again.
- **Others' lines are quoted in the draft,** each behind ">", with a sign for what they hide (`quoteOf()`). A name of a file can hold a line break: it is shown with a sign for that everywhere (`showUnseenName()`), so that it stays on its line. `tests/shared/review.test.ts`.
- **A comment is on lines that the user saw:** a drag ends at its own part, and is given up when the file is read again under it. `tests/renderer/ChangesTab.test.tsx`.
- **All of it works by keyboard,** and the line that the keyboard is at is read out. `tests/renderer/ChangesTab.test.tsx`.

## Traps

- **`git diff` runs the clean filters that the user or the repo has set,** and that of Git LFS writes into `.git/lfs`: once the tab is open, that is as with his own `git diff`. What looks without a press takes `changedIn()` instead ([same-file.md](same-file.md)).

- **A worker has no page.** One package of refractor has a version for browsers that asks the page, and Vite takes that one for a worker too: no colour, and nobody hears why. `vite.alias.mts` names the other version; `tests/highlightWorker.test.ts` builds the worker and runs it without a page.
- **A sign must not be written into the line before it is coloured:** the language would take it apart. So it is one private character until it is drawn (`piecesOf()`).
- **react-diff-view puts only a removed line and an added one right behind it beside each other,** so `paired()` brings them into that order, for two columns alone.
- **The user's shell can point `gh` elsewhere** (`GH_REPO`), colour its output or write into it: `createGh()` takes these settings away.
- **GitHub gives no lines of a very large pull request** (more than 20,000 lines or 300 files): the tab says so and leads there.
- **`parsePull()` says nothing about the host,** only that an address has the form of a pull request. Whoever does something with one asks `createGhHosts()` first, as the desk and `createOpenLink()` do: with `GH_ENTERPRISE_TOKEN` set, `gh` gives that token to any host it is told.
- **An old `gh`** has no `--json` for `gh auth status`. Then only github.com works, and only for a press.
- **No real `gh` has ever sent one:** that `gh api` ends its error with "(HTTP 422)", and the words about one's own pull request, are taken from its documents and from what is known of it. If they are others, a refused review says that nobody knows, and never that it was sent.
- **Between the last look at the commit and the call** somebody can still push. GitHub then has the review for the commit that was read, and marks its comments as outdated.
- **The mark is the ticket's.** Two tickets with the same pull request do not know of each other's reviews.
- **A line that did not change** counts as one of now, on whichever side it was pressed (`spotOf()`): on the old side it would be lost as soon as it is folded away.
- **`return null` stands everywhere, and so does a bracket,** often with the same lines around it. When the own line was deleted and one with the same words and neighbours is left, the comment goes there. So a review shows the words of each line, and says where a comment was written when it has moved.
- **Drawing 20,000 lines takes most of a second,** so the table is drawn again only when something in it is another (`table` in `FileLines.tsx`). A comment listens to the store by itself (`CommentAt`), and `useSpots()` stays the same while only its words change. The browser's own share is as large: the field has a frame with a height of its own, and holds its words itself (`CommentField`), or each letter lays out every row. In 19,000 lines a letter takes some 15 ms with both, and took 300 without. `tests/renderer/ChangesTab.test.tsx`, "without the lines being drawn again". The step of an arrow key still draws them.
- **The library's own colours** shine through wherever `changes.css` names none, such as a yellow ground for a marked line.

- **A file that became a link** is two files in git's words, a deleted one and a new one: `parsePatch()` makes one of them.
- **A file with another name is there twice,** new and deleted, as the Graph tab counts it. Its lines are only those that differ from the old one. When git was not told of the new one, nothing says that the two are one.
- **The user's settings of git** can leave out the space of an empty line, or give the names another beginning: `ticketBody()` sets what `parsePatch()` relies on.
- **One that git was told to forget and that is still there** is compared as a blob with the file, as git would call it deleted.

## How to check it

- `npx vitest run --project node tests/shared/diff.test.ts tests/shared/review.test.ts tests/main/reviewDesk.test.ts`, `npx vitest run --project node-spawn tests/main/diff.test.ts tests/main/pullReader.test.ts tests/main/reviewSender.test.ts`, `npx vitest run --project renderer tests/renderer/ChangesTab.test.tsx tests/renderer/changeLines.test.ts`
- `/preview.html?change=kinds` has a file of each kind (`src/renderer/src/preview/demoLines.ts`), `?change=400` many files, `?pull=nogh` a Mac without `gh`. The made-up pull request stands under "Pull request"; a review with "lost" in its text gets no answer there, and one with "fails" is refused.
