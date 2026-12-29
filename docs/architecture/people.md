# "What people get"

## What it does

For about twelve situations of a ticket's change it says what is kept, what is sent back and what is shown, each with its place in the code. A Claude Code of its own reads the code for it, for a press of the user, and nothing is run. The user marks a row, or tells the ticket's own session what they want instead, and can have the rows looked at again whose code has changed since. A row is a **situation** here, never a "case": that word is the service board's.

**What it is worth:** it misses more than it finds. In a trial with real bugs that could have been seen in the code beforehand this text named 6 of 15, and many others cannot be seen there at all. What it says is mostly true: of 60 rows of an earlier text 57 were, and 3 partly. So nothing here is green, and nowhere stands that all is well.

## Files

- `src/shared/people.ts`: the form of a list, what a window may ask (`PeopleApi`), and all that is worked out from the fields of a row: where it holds (`trueOf()`, `trueWords()`), the order (`inOrder()`), whom to ask about (`toAsk()`), the draft for Claude (`draftFor()`).
- `src/main/people/peopleDesk.ts` (`createPeopleDesk()`): what a run gets and what is kept of its answer, the marks, the rows that a change has touched. Who may start a run and when it ends is the run desk's, as for the board (`src/main/codeRun/`, [service-board.md](service-board.md)).
- `src/main/people/peoplePrompt.ts`: the rules (`PEOPLE_RULES`), the form of the answer (`PEOPLE_SCHEMA`), the message (`peopleMessage()`). `src/main/people/peopleWords.ts`: every sentence about why there is no list.
- `src/main/people/fitPeople.ts` (`fitPeople()`): from the answer to rows. `src/main/people/peopleGit.ts`: the words that came with the change (`messagesOf()`), whether quoted words stand in the code (`createWordLook()`), the print of a file (`printOf()`).
- `src/main/people/peopleFile.ts` (`openPeopleFile()`): `people.json` in the ticket's folder. `src/main/people/pagesFile.ts` (`openPagesFile()`): `people-pages.json` in the app's data, the user's word on whose a page is, for each repo.
- `src/main/people/peopleIpc.ts` (`registerPeopleIpc()`): the window's calls. `src/main/diff/typist.ts`: the way into the terminal, as for the comments of this tab.
- `src/renderer/src/dashboard/changes/people/`: `PeopleBand.tsx`, the line above the files; `PeopleList.tsx`, the list in their place; `PeopleRowCard.tsx`, one situation; `peopleWords.ts`, the sentences with numbers; `usePeople.ts`, the calls and what is open (`peopleSeen`). `src/renderer/src/styles/people.css`: the look. Shared with the board: `useRunState()` and the buttons that cost (`src/renderer/src/dashboard/RunButtons.tsx`).

## How it works

1. **A press** (`follow()`) goes the way of a drawing: the ticket's place, the look whether there is anything to follow, the fingerprint of the code, and only then the run. More than 40 changed files of code are too many, and a change of documents and lock files alone is none.
2. **What Claude gets** is what the rules were measured with: the words of the ticket's commits (before the first one the title, and what the session wrote about it), what the user has said about pages of this repo, and the lines of the change as the board gets them. `docs/` and lock files are left out. The rules stand in the place of Claude Code's own system prompt, and it has the three tools that read and no `code`.
3. **The answer is checked** (`fitPeople()`): a place has to be there; quoted words are looked for in the ticket's folder by `git grep`; the lines of git say whether a place is in what changed (`isOfChange`); each file that a row was read from gets a print.
4. **Where a row holds** comes from the outermost layer that was read and from whose surface that is, never from a text of Claude's. The user's word counts before Claude's (`whose()`), and is put on when the state is made, so an answer changes the rows that are there already.
5. **The order** is the program's: what this change touched, then what holds for the product or the service before what holds for a test page, then what was read in all three layers. What only a test page shows is below all others.
6. **After a change** the fingerprint is another one. `looked()` compares the prints: rows with a file that changed are `touched`, and those that Claude was told of since they were read are asked again too (`ask`). No model does this.
7. **"Look again"** (`lookAgain()`) is a press and a run of its own. The rules stay as they are; the old rows stand in the message, and Claude is told to follow only these. A row is known by its situation. All of it comes from the new reading, the example, the reason and the words explained too. One that comes out in other words keeps the old layers (`then`), and one that Claude left out stays old. "Look at all 12 again" is the same for every row (`isAll`).
   **Each row has the code that it was read from** (`tree`, or that of the list), and `before` names those of another code than that of now. After a look at some rows the list as a whole stays old (`treeOf()`).
8. **"Tell Claude"** (`toClaude()`) types a draft into the ticket's terminal without Enter. The row's `toldAt` is when it was put there.

9. **In the window** the list takes the place of the files, so it has none of their keys, and "Back to the lines" gives the keyboard back. Three rows are there at first; a press on a row opens its places, the reason and the answers. A place in a changed file opens in this tab at its line, any other in the user's editor. What is open stays for as long as the window lives. The list does not open by itself when a run ends: somebody may be reading lines.

## What must stay true

- **No word says that all is well,** and nothing in `people.css` is green (no test looks at the colour). `tests/renderer/peopleTab.test.tsx`, "in any state".
- **Nothing is spent without a press.** `follow()` and `lookAgain()` alone start a run, and neither counts from a window that came to the front by itself. `tests/main/peopleDesk.test.ts`, "alone starts a run"; `tests/main/windowGate.test.ts`.
- **The rules and the form are the measured ones,** letter for letter. Whoever changes a word measures again. `tests/main/peoplePrompt.test.ts`.
- **No text of a row is ever cut.** The fault that this can do most harm with is a row that is true of another page than the reader thinks, and it grew in a shortening. A text that is too long to be read takes its row away, and that is counted (`unclear`). `tests/main/fitPeople.test.ts`, "is never shortened".
- **"Gone", "lost", "deleted" and "missing" are said of a thing only in what is kept.** Elsewhere the row is not clear enough to show. Words in quotes are a message of the product, and "deleted orders are left out" names what somebody did: both are let be (`saysLost()`). `tests/main/fitPeople.test.ts`.
- **"Nobody would notice" is Claude's own sentence, without a row.** When no row was clear enough, that is a failure. The same file.
- **What was there before a press stays** until there is a new list, and then stands below it with its marks. `tests/main/peopleDesk.test.ts`.
- **A mark is the user's, and holds while the row says the same.** None comes from Claude. A press names the list, the row and when that was read, so one in a second window never marks another row. The same file.
- **The text of others is data:** one line for each field behind ">" in the draft and in the message, no "@" that opens a file, a path only after `createPlaceLook()`. `tests/shared/people.test.ts`.
- **A file that cannot be read is not written over,** and is read strictly: another form is a newer version's. Fields that are not known stay, those of a row too. `tests/main/peopleDesk.test.ts`, "the file".

- **A row that nobody looked at again never looks fresh.** Claude does not name every file that a row hangs on: on a real change a second row hung on the mended line, was not touched by its files, and was false by then. It says when it was read and "before the last change", and "none of its files has changed" goes with "this can still be old". `tests/main/peopleDesk.test.ts`, "never lets a row look fresh".

## Traps

- **A file that was written while Claude read has no print:** nobody knows which of the two it read. Its rows count as touched. The time of the last change of the file (`ctime`) decides, so a checkout that writes the same text counts too.
- **"The same as before" is the same words** (`isSame`), and Claude is asked to keep them where a part comes out the same. It did in the one real try, and that is all that is known.
- **`isOfChange` orders little:** in a real run it was true of 11 of 12 rows.
- **Claude writes a surface's place as a text** with several files in it, or none. Those that are there are taken out of it. The user's word is known again by such a file, and by the name only where there is none.
- **Not as in the trial:** the words of the commits stand behind ">", as a line of them could pass for the user's; the lines are the app's own form, with up to 150,000 characters and not 90,000; the user's settings, hooks and `CLAUDE.md` count as in every run of the app; it ends after eight minutes and not after 50 turns.

## How to check it

- `/preview.html?way=done&people=list`, the Changes tab of SHOP-236; the other names are `DEMO_PEOPLE` in `src/renderer/src/preview/demoPeople.ts`. `npx vitest run --project renderer tests/renderer/peopleTab.test.tsx`
- `npx vitest run --project node tests/shared/people.test.ts tests/main/fitPeople.test.ts tests/main/peopleDesk.test.ts`, `tests/main/peoplePrompt.test.ts`, `tests/main/peopleIpc.test.ts`; `npx vitest run --project node-spawn tests/main/peopleGit.test.ts`
