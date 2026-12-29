# The sub-session: a side conversation beside Why / Impact

## What it does

Beside the page Why / Impact the user asks about a change. A second Claude Code answers, which branches off the ticket's main session and so knows what that knew. It reads and answers, and none of its tools can change anything. This page is about main; why it is built this way, and what was measured, is in `docs/specs/2026-12-27-why-sub-session-design.md`.

## Files

- `src/main/side/sideDesk.ts` (`createSideDesk()`): decides everything: who may ask, which process answers, when each one ends, what is kept, what is handed over.
- `src/main/side/sideProcess.ts` (`startSide()`): one process, its lines and its end.
- `src/main/side/sideStream.ts` (`createSideReader()`): what its lines say, and whose turn it is.
- `src/main/claude/toolWatch.ts` (`createToolWatch()`): whether it is what it may be. `src/main/claude/crashGuard.ts` (`guardFor()`): its end when the app crashes. The board has both too ([service-board.md](service-board.md))..
- `src/main/side/sidePanel.ts` (`takePanel()`): the last line of an answer, with the buttons and the words for the main session.
- `src/main/side/sidePrompt.ts`: what it is told (`SIDE_PROMPT`, `sidePrompt()` with the tool `code`), and the form of a question (`questionMessage()`).
- `src/main/side/sideFiles.ts` (`openSideFile()`): `side-chat.json` in the ticket's folder.
- `src/main/claude/transcript.ts` (`lastUse()`): how much the main session held when it was last used. The meter of its memory reads the same ([memory.md](memory.md)).
- `src/main/side/sideMoves.ts` (`createSideMoves()`): what was typed and not sent, while the chat goes into a window of its own or along with the whole ticket, and back ([windows.md](windows.md)).
- `src/main/side/sideIpc.ts`: the windows' calls. `src/shared/sideChat.ts`: what both sides know alike.
- `src/main/claude/args.ts` (`buildSideArgs()`, `buildSideEnv()`): its command line and its environment.

## How it works

1. **A question** comes with an id that the window made. `look()` says whether anything can be asked: a conversation in which something was sent, its folder, and Claude Code from 2.1.358 on (`sideChat`, measured only there). It reads files and starts no Claude Code but for the version, as Settings does.
2. **The process** is `claude -p --resume <main> --fork-session` with stream-json in and out, in the main session's folder, with the ticket's model and effort. It stays for the next questions. Its first message has what was said in this chat before, 12,000 characters at most.
3. **Each line** goes through `createSideReader()`. Words go to the window 20 times a second at most, always as the whole answer so far.
4. **The panel line** is taken out while it is still being written: a last line that has begun to be one is held back. Only the last line of the last text counts, alone on its line and in no code block: any other one is quoted, stays as words, and makes no button. Its parts are bounded one by one.
5. **Whose turn it is:** each question goes to Claude Code with its id, and the first line of its answer and the last name that id. `createSideReader()` believes no words before it.
6. **The end of an answer** is `over()`, however it comes: done, stopped, failed. A process that failed or was stopped is ended, and the next question branches off anew.
7. **What has to be read first** (`toRead`): the numbers of the last answer in Claude Code's record of the main session, from its last megabyte. Cold after 60 minutes, when nobody can tell, and when the ticket has another model now. What a side conversation of this run of the app read last counts too, also one that was stopped, unless the main session was used after it had branched off.
8. **Behind:** an event of the main Claude after the branch began (`wentOn()`). "Bring it up to date" (`renew()`) only ends the process.
9. **Handing over** types `forMain` as a draft through the session manager's `paste()`.

## When a process ends

| When | Where |
| --- | --- |
| 10 minutes without a question | `over()` sets the time |
| 3 minutes without a line, or 15 minutes for one answer | `heard()`, `accept()` |
| Stop, renew, clear, a failure, a line that must not be, a turn that nobody asked for | `end()` |
| Mark done, here or by Jira; another folder; merged. Also a question that is only being looked at | `onTicket()`, `leave()` |
| The folder is removed or made again: nothing can be asked until that is over | `away()` |
| The main session has another conversation | after the running answer |
| A fourth one is wanted | the longest unused goes first (`makeRoom()`), and none that answers |
| Quit | `stopAll()`; the quit waits until all that was said is saved, 3 seconds at most |
| The app crashes or is killed | the guard beside the process (`crashGuard.ts`) |

## What must stay true

- **Its tools can only read.** `--tools` and `--allowedTools` with three tools, `dontAsk`, and `--strict-mcp-config`. Where the code index is on, one more by its whole name, `code`, from the one server that a file for `--mcp-config` names ([code-tool.md](code-tool.md)). Without `--strict-mcp-config` a tool of an MCP server that the user's settings allow did run (tried). `tests/main/sideArgs.test.ts` holds every flag. `Read` reaches every file that Claude Code may read, not only the ticket's folder; the user's deny rules should hold here too (not tried).
- **Hooks are no part of that.** Those of the user and of the repo run here as in every session of theirs, and can do whatever they were written to do. They stay on: some guard files, and a guard that is turned off unseen is worse than one that runs. So nothing here may say that nothing can be changed.
- **It is believed only after it was looked at.** Each line in which Claude Code says what it has must name no other tool and no other MCP server. Another form counts as too much. Words before such a line, and another tool that ran, end the process too. A try of one that is not there does not: Claude reaches for Edit when it is asked for a change (seen), and Claude Code refuses it. `tests/main/sideStream.test.ts`, "what it may be".
- **It cannot move anything of the app.** No plugin and no `TD_TOKEN`, also when the app itself was started from a session: its events would move the ticket's status, and it could send a summary. The token that it is lent for `code` opens that one tool, for the ticket's folder, and ends with the process (`createCodeLender()`). `tests/main/sideRun.test.ts`, "can move nothing of the ticket" and "with the code index", asks the real server.
- **It always ends,** with all that it has started, as a process group that this app made. Nothing is ended by name. `tests/main/sideRun.test.ts`, "its end", kills an app of its own too; `tests/main/sideDesk.test.ts` plays random days and finds nothing left.
- **Its rules go with the first question of each branch.** A branch keeps the system prompt that the main session began with until it is compacted, and says nothing of another one that it was given: with the flag alone no answer knew a rule (tried with 2.1.358, and so it stands in the CLI reference). `tests/main/sidePrompt.test.ts`.
- **A question never begins with a sign of Claude Code's.** At the start of a message "/" is a command or a skill, which can run something, and a press on a button sends words that Claude wrote. Words of the app come first. `tests/main/sidePrompt.test.ts`.
- **An answer is only ever the turn of its own question.** `--resume` brings along what the main session had scheduled, and Claude Code can begin a turn by itself. `CLAUDE_CODE_DISABLE_CRON` keeps the first away. Of anything else the first line is enough: while no question runs it ends the process, and before the question's own turn it ends that too, with "Ask again". A turn is told by the ids in its lines (Agent SDK reference, `user_message_uuid`), and one without counts as another's. `tests/main/sideStream.test.ts`, "whose turn it is"; `tests/main/sideDesk.test.ts`, "a turn that nobody asked for".
- **Nothing that others wrote reads as the user's.** Told again to a new branch, each line of an answer is marked twice and each question once, and the part of the page that a question is about has no quotation mark in it. `tests/main/sidePrompt.test.ts`.
- **One question at a time for each ticket, and none twice.** The place is taken before anything waits. `tests/main/sideDesk.test.ts`, "a question".
- **Between the last look and the start of a process nothing waits** (`begin()`), or a Stop or a quit in that moment would leave one behind.
- **Nothing is spent without a press.** Reading the chat, renewing and clearing start nothing.
- **A draft is typed onto nothing.** Not while Claude waits for an answer, while the app has another paste under way, or while the prompt may hold text (`inTheWay()` of the session manager, asked right before the paste). What that cannot see, and what a `prompt` event does not say, is in [sessions.md](sessions.md). Never with Enter. The words are those that main kept, not the window's. `tests/main/sideDesk.test.ts`, "handing over".
- **No word on screen is lost.** A save that fails is said once, and the chat stays until the app is closed. A file that cannot be read is not written over, and nothing can be asked then (`unreadable`). Fields of a newer version stay. `tests/main/sideFiles.test.ts`.
- **An answer that was running when the app ended reads as stopped.** `tests/main/sideFiles.test.ts`.
- **Claude Code's record is read, never guessed.** Only a plain file in its own folder for projects, only its end, through no link. After the memory was made shorter nobody knows. `tests/main/sideFiles.test.ts`, "the end of the main session".
- **Costs come from `modelUsage`.** `total_cost_usd` has the main session's too. They are logged and shown nowhere.

## Traps

- **The advisor of the user's settings is a tool that no first line names** (`advisorModel`; it runs at Anthropic). It ended a run that may only read, so every run that the app starts itself has it off (`NO_ADVISOR` in `claude/args.ts`); a ticket's own session keeps it.
- **The line that says what it has comes with each question,** and lines about hooks can come before it.
- **The same words come twice:** in pieces, and then whole. `messages` in the reader puts the whole ones in the place of the pieces, in either order.
- **A goal of the main session, or a Stop hook that says "go on",** works within the turn of the question: what Claude says then is a part of that answer, for 15 minutes at most. Its rules tell it not to go on with the main session's task. Read in the documents, not tried.
- **A process that was stopped is not asked to go on.** Stop could end the answer alone, but then nothing would prove that it did. The next question costs a reading from the cache.
- **What a hook starts as a session of its own** leaves the group, and is not ended.
- **`cannot` is not looked at while a process is there.** The next question looks again.
- **`no-claude` is also a Claude Code that gave no version,** as on a busy Mac. Its reason says so, and each look asks again: `info(true)`.

## How to check it

- `npx vitest run --project node tests/main/sideArgs.test.ts tests/main/sideStream.test.ts tests/main/sidePrompt.test.ts tests/main/sideFiles.test.ts tests/main/sideDesk.test.ts tests/main/sideIpc.test.ts`
- `SEEDS=300 npx vitest run --project node tests/main/sideDesk.test.ts -t "random days"` after a change of who ends when.
- `npx vitest run --project node-spawn tests/main/sideRun.test.ts`, with `tests/fake-claude/fake-claude-side.mjs` in the place of Claude Code.
- With each new version of Claude Code: two real questions, one after the other, in a throwaway repo whose settings allow an MCP tool. No test can know what a new version puts into its first line, or whether it still names the question.
