# The tool `code`: Claude asks the code index

## What it does

A session spends most of its tokens on finding things. With this tool Claude asks the app's own index ([code-index.md](code-index.md)) in place of ten searches and whole files: where something is defined, with its lines; who uses it; what it uses; the way from one thing to another; what a file or a folder defines. One tool with four fields, as its words are in every step of every session.

## Files

- `src/shared/codeTool.ts`: the question (`CodeAsk`), the answer (`Told`) and the tool's whole name (`CODE_TOOL`).
- `src/main/codeIndex/tell.ts` (`tell()`): the answers in words. It runs in the process of the index, as the question `tell`.
- `src/main/codeIndex/quiet.ts` (`isQuiet()`): whether a place is only in a comment or a document.
- `src/main/codeTool/codeDesk.ts` (`createCodeDesk()`): who gets the tool, how long Claude waits, and what it hears when the index fails.
- `src/main/server/mcpTools.ts` (`CODE_TOOL_WORDS`, `registerCode()`, `createCodeServer()`): the tool as Claude Code gets it. `src/main/server/eventServer.ts`: whose folder it is of, and the words for a helper.
- `src/main/claude/prompts.ts`: `CODE_LINE` for a session, `HELPER_LINES` for its helpers.
- `src/main/codeTool/codeLoan.ts` (`createCodeLender()`): the tool for a run beside the sessions.
- `src/main/codeTool/codeCounts.ts` (`createCodeCounts()`): the numbers for the log.

## How it works

1. **At a launch** `isOffered()` says whether the session gets it: the switch in Settings is on, and no question has found the repo to be without code. A ticket without a repo never gets it: a session that was taken over can be in any folder, as in the home folder, and the index would read all that lies there. Then its token is registered with its folder (`CodeOf`), the tool is allowed by name (`--allowedTools`), and one line stands in the prompt. Without it none of this is there, and the session is as it was before.
2. **There from the start:** `_meta: { "anthropic/alwaysLoad": true }` on this one tool keeps it out of Claude Code's tool search (its MCP page, "Mark a tool to load upfront"). Not on the server, or the long words of `update_summary` would be in each step too.
3. **A helper** gets the tool with its session's others, but not the prompt. So the app answers the hook `SubagentStart` with two lines (`additionalContext`). They are facts and no orders, as Claude Code's hooks page asks for. Nothing of that hook goes into the log.
4. **A question** goes to the folder of the token. `pathOf()` makes a path of Claude's one of the index, also a whole one; `pick()` finds what is meant: a name, `Store.load`, or a place such as `app.ts:120`, as the answers have it.
5. **`in` holds for all of an answer:** the lists, the places that no link explains (`search.ts` counts those of the folder apart and gives only those), each number of the first line, which says of the first kind how many there are in all, and what stands in, with the number outside.
6. **The answer** is lines of words, no JSON. `users` and `uses` show behind a place the line of code that is there, without its indent and cut at 110 characters, so that nobody opens the file to see it (`written()`): for 15 places of an answer, one for each file first, and for 5 of code that no link explains; the others are numbers alone. The sure uses come first and what no link explains behind them. A place that only a comment or a document has is no line but a part of one number (`quiet.ts`, told by the line alone: in doubt it is code). A line that is the same as the one before is not said again. `find` has the code, 40 lines at most: of a longer function with the names of what stands further down in it, of a longer class its members. A member of an interface or a type has no work of its own: behind it stands what fills it (the links `fills`), with its lines when it is one, five by place and head when there are more, and tests as a number (`filling()`). `users` lists many: beyond the places with their line, the others stand by file with the function and all of their numbers, up to 120 places or 4,000 characters, whichever comes first (`room()`), tests last and by file and number alone, unless tests are asked about. Then "n more" names the folder that has most of the rest. Several definitions of one name share this room, and the places with their line. All other lists have 25, and say how many more there are, by folders of which one more question shows as much as it can. Of up to three definitions with one name each gets its answer; more are listed, and Claude says which.
7. **A side conversation and a drawing of the board** have neither the plugin nor a token of the ticket. They are lent a token of their own, which opens this one tool for this one folder and ends with the process. It stands in a file for `--mcp-config` that only the user can read, as every user of the Mac can read a command line. The server in it is called `CODE_SERVER`, so the tool has the same whole name as in the main session, which a side conversation goes on from. `createToolWatch()` lets this name through and no other.
8. **In time:** after 20 seconds Claude is told to ask again or to search. The reading goes on, and the same question waits with the first one.

## What was measured

29 December 2026, counted in characters, without a model. The tool is 981 characters in each step, its line in the prompt 271, the two for a helper 377. In this app's own repo (1,240 files) the first question took 5.2 s and each further one 0.04 to 0.08 s:

With the lines of the places (measured on this repo as it was before the board told a story), `users plainText` went from 1,496 characters to 3,256, `users writePlugin` from 721 to 1,846 and `uses createQuestionDesk` from 1,252 to 2,288. The table is from before that.

With the four changes to what an answer says (a member of a type with what does its work, `in` for all of an answer, sure uses first, many uses in one answer), measured on the same repo without them and with them: `find TicketStore.update` 131 to 565 characters, now with the lines of the one definition that fills it; `users TicketStore.update` with `in: src` 3,138 to 3,603, now with all 51 sure uses of `src` and not 25 groups of them; `users isWaiting` with `in: src` (three definitions) 3,631 to 3,541. Without `in`, `users TicketStore.update` is 4,579: 135 places by number and "98 more".

| Question | Answer | The same by searching |
| --- | --- | --- |
| `find startSide` | 1,814 | 5,351: `grep` for the name, and the file |
| `users plainText` (298 uses) | 1,461 | 36,192: `grep` for the word, which does not say in which function each line stands |
| `outline src/main/side` (9 files) | 959 | 2,965: `grep` for each `export`; 71,474 to read them |

Whether Claude asks it, and what a session costs with it, was not measured here: that needs real runs.

## What must stay true

- **The tool costs less than 350 tokens in each step,** with its name, its words and its form, counted at three characters to a token over the wire. `tests/main/codeTool/tool.test.ts`.
- **No answer looks whole and is not.** What was left out is counted, and so is each place that no link explains (`usersWords()`). A name that is only alike is said to be so, and nobody is told that nobody uses something. `tests/main/codeIndex/tell.test.ts`.
- **What a repo has written is data.** Names and paths go through `clean()`: one line, no fence, no tag that reads as one of Claude Code's. A path that begins with a sign of one gets a quotation mark before it. Lines of code of `find` stand behind their number, as with Read, and are not changed; those of `users` and `uses` stand behind a name too, so they go through `clean()`: a backtick is a `'` there. The same tests, "what a repo writes is data".
- **Only the session's own folder.** The token says which, never the question. A path only chooses among what the index has; the one thing that is opened are lines of a file that it has, through no link (`Indexer.lines()`). `tests/main/codeIndex/indexer.test.ts`, "what the tool `code` is told".
- **A line of a place is the text that the index has read** (`Indexer.asRead()`): a file that is another one by now, and not kept from the search, has its numbers alone. `tests/main/codeIndex/indexer.test.ts`, "what the tool `code` is told".
- **An index that fails never fails a session.** Every failure is a sentence and no error of the tool. `tests/main/codeTool/codeDesk.test.ts`.
- **The checks of Slack, Jira and Teams do not have it.** `tests/main/codeTool/tool.test.ts`.
- **A lent token opens nothing else:** no hook, no summary, no plan. The same tests, and `tests/main/sideRun.test.ts`, "with the code index", with a real process. `tests/main/toolWatch.test.ts`: another tool of the app's own server ends the run too.
- **The words of the tool do without the prompt.** A conversation that is resumed keeps the prompt that it began with.
- **The log gets numbers alone:** no name, no path, no word. `tests/main/codeTool/codeCounts.test.ts`.

## Numbers in the log

After each turn in which something was counted there is a line such as `Searches, session 1: main: code 3 (2100 characters), Read 4 (52000 characters); helpers: Grep 12 (9000 characters)`. Side conversations and boards are not in it, as they have no hooks; the line of a board in the log says itself how often that run has asked `code`. It counts from the start of the process: `code`, Grep, Glob, Read, and Bash with grep or rg in the place of a command, and the characters that came back, for the main conversation and its helpers apart.

## Traps

- **A session keeps the tool until it ends,** also when the switch goes off meanwhile: its prompt and its list of tools were made at the start.
- **That a repo has no code is forgotten with the app.** It can get some any day, and nobody would ask again if it were written down.
- **A helper in a worktree of its own** asks about the folder of its session, as it has the same token.
- **One of the user's own helpers can have a list of tools** without this one: the two lines say "where you have it".
- **An id is not a name:** `Store#load` means a member, `app.ts#Store.load` is an id. Answers have places in the stead of ids, as they are shorter.
- **The line of an import is a use** and is in the count. The list leaves it out where the file has another one, and says so.

## How to check it

- `npx vitest run --project node tests/main/codeTool tests/main/codeIndex/tell.test.ts tests/main/codeIndex/quiet.test.ts`
- `npx vitest run --project node-spawn tests/main/codeIndex/indexer.test.ts -t "what the tool"`
- With each new version of Claude Code: a real session with one question about the code, one beside Why / Impact, and one board. No test can know whether Claude Code still shows the tool from the start, gives a helper the two lines, and names tool and server in its first line as they are expected here. None of this was tried with a real one yet (29 December 2026).
