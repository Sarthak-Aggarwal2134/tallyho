# Taking over a session that the user had begun himself

## What it does

"From a Claude Code session" in New ticket lists the sessions that Claude Code knows on this Mac and no ticket has. A press makes a ticket with that name, that folder and that conversation. The folder stays the user's own: the app does not remove it, make it again or clean it up. What an older version does, and what can still go wrong, stands under Traps. And each Resume, of any ticket, first asks whether the conversation is open somewhere else. Why, is in `docs/specs/2026-12-28-port-and-taking-over-design.md`.

## Files

- `src/main/claude/sessionList.ts`: `claude agents --json`, asked (`createSessionLister()`) and read (`readSessionList()`).
- `src/main/sessions/openElsewhere.ts`: whether a conversation is open (`createOpenElsewhere()`), and the words for it. `mustBeOpenNowhere()` in `src/main/sessions/sessionManager.ts` is the one place that every Resume and Restore goes through.
- `src/main/sessions/takeOver.ts` (`createTakeOver()`): the list for the window, and the ticket. `whereIs()` in `src/main/git/worktrees.ts`: what the folder is.
- `src/main/git/usersFolders.ts`: whether a folder is the user's own (`usersFolderAt()`), and whether it may be (`mayBeUsers()`). Remove, Adopt, Start and the list in Worktrees ask there.
- `src/shared/ticket.ts`: the start mode `taken-over`, the mark `takenOver`, and `isTakenOver()`, `sessionFolder()`, `usersFolder()`, `takenPlace()`.
- Window: `src/renderer/src/tickets/SessionPicker.tsx`, `src/renderer/src/dashboard/TakenOver.tsx`, and `isOpenElsewhere()` of `src/shared/ipc.ts` for the words over the terminal.

## How it works

1. **The list** is asked for when that way is picked and by "Look again", never by itself. Out of it go the conversations that a ticket has, done and hidden ones too, and the processes of the app, also behind a script that starts Claude Code.
2. **The press** names the session by its id alone. All else main takes from the list that it has read itself. Git says whether the folder is a main checkout, a worktree or no repo (`place`). `worktreePath` is the top of the checkout, by which everything else goes, and `cwd` is where the session was begun, when that is further down. The key comes from the maker of tickets (`createTicketMaker()`), as for one by hand.
3. **A Resume** of such a ticket starts Claude Code where the user had, without a permission mode, a setup command, a note of its branch or a look at whether git has made the folder whole. His worktree has to be one still, though: in a plain folder at its place git means the main checkout, and Claude would commit there without plan mode.
4. **The guard.** First the sessions of the app itself: one conversation in two tickets, or one to which a session has gone over by `/resume`. Then Claude Code's list, for two seconds at most; Resumes at the same moment share one question. After a setup command that took longer than a moment it is asked once more, and a list that did not come is not waited for twice in one press.

| The list says | A ticket of the app | One that was taken over |
| --- | --- | --- |
| another process has it, or the background of Claude Code | refused, with what to do | the same |
| nobody has it | goes on | goes on |
| nothing, too late, not all of it can be read, or a session has just begun in the folder and has no id yet | goes on | refused once: a second press goes on, from one second to ten minutes after the refusal, while still nobody knows. It counts from when it was made, not from when the list has answered |

5. **Before he closes his session** the picker, a line under the header (`useElsewhereLine()`, gone once it was resumed here) and the refusal say what that can cost: a worktree of `claude --worktree` without changes goes with it, and of any other one Claude Code asks (its page on worktrees, not tried). When the folder is gone the panel says what is left: "Start again" begins a new conversation. The app does not go on with the old one elsewhere.
6. **What was before** the take-over is in no log. The header says that the tabs show only what came after. So "nothing was ever sent" is never concluded from the log of such a ticket, neither for a Resume nor for the side conversation.
7. **Start again** of such a ticket makes a worktree of the app like any other. `takenOver` stays: the folder is still the user's, and the title still Claude's words.

## What must stay true

- **The app never removes the folder, nor one around it, never makes it again, and runs neither command in it.** Not from Worktrees (`createRemover()`), Restore (`lookAtFolder()` has no plan for it), Start (`ownerOf()` refuses its branch, also when it is gone) or Adopt. It is known by its path, and after `git worktree move` by git's own name for it (`entry`). `tests/main/takenOver.test.ts`, "his folder"; `tests/main/ipc.test.ts`, "a folder of the user's own".
- **While the file of any ticket cannot be read, a folder without a ticket is left alone:** that file may say that it is his. Remove, Adopt and a Start that would use such a folder refuse, and name the file; Remove names a session that works there first. The same tests.
- **What a newer version writes into the mark stays in the file,** and `folder` is read all the same. Without a `folder` the whole ticket is unreadable, or nobody would know any more. So read `place` through `takenPlace()`, and expect anything in the rest. The same tests.
- **An older version cannot read such a ticket,** and that is on purpose: `startMode` has no fallback in any version, so the file is neither shown nor written there, and no Restore, Resume or note of such a ticket is possible. The folder has no ticket there. Never give that field a fallback. `tests/main/takenOver.test.ts`, "an older version of the app".
- **One conversation is never open in two places through the app.** `tests/main/takenOver.test.ts`, "one conversation in one place".
- **The app ends nothing of what it finds.** It asks whether a process is there (signal 0) and ends only its own question, and nothing that Claude Code has started for that. `tests/main/sessionList.test.ts`.
- **What Claude Code lists is private.** Names and folders go to the window, into no log and no message of an error, and nothing is kept on disk of a session that was not chosen. `tests/main/sessionList.test.ts`, `tests/main/takeOver.test.ts`.
- **The name is Claude's text,** so the prompt quotes it, and it is no word of the user that allows a push. `tests/main/prompts.test.ts`.
- **A session in the worktree of a ticket is not taken over:** that folder is the app's, and one folder has one session. `tests/main/takeOver.test.ts`.
- **Only a press on a session takes it over,** and only in the app: no other window has these calls. `tests/newTicketCallers.test.ts`, `tests/main/windowGate.test.ts`.

## Traps

- **It is asked only from 2.1.358 on** (`sessionList` in `src/main/claude/capabilities.ts`): what an older Claude Code makes of these words is not known. There it counts as a list that did not come.
- **The list has more forms than were measured.** Measured on 28 December 2026 with 2.1.358: it takes 0.26 seconds, leaves no process behind and asks nothing, and each entry had all seven fields. Those were sessions in a terminal. By Claude Code's page on its agent view `pid` and `status` are there only while the process lives, `status` can be `waiting`, `sessionId` and `name` are there "when set", and one in the background has an `id` for `claude stop`. One in the background without a process is listed while it is at work or waits, and counts as open. One without a `sessionId` is not offered.
- **A process of the app can be the one that is in the way:** after `/resume` in the terminal of another ticket, before the first message there, only the list knows of it. So a process of the app is excused only when it is an ended one of that very ticket.
- **The folder `.claude/worktrees` is not the app's alone:** `claude --worktree` puts its own there too. An older version shows each of them in Worktrees as one without a ticket, with "Remove" and "Adopt", whether it was taken over or not, and after an Adopt with Restore. Only a press there does it, and git's own checks hold, but nothing that this version writes can keep it from that. One anywhere else is safe there: an older version removes no folder outside of it that no ticket has.
- **Claude Code's own `--resume` refuses a session that runs in the background** when flags come with it, as the app's do, so there is a second guard (its page on sessions).
- **What can still go wrong with his folder:** a ticket file that is deleted, or a repo that is moved as a whole, takes the mark's meaning away, and the folder counts as one without a ticket.
- **A session that has outlived a crash of the app** is refused until it ends, with words about a terminal that nobody will find.

## How to check it

- `npx vitest run --project node-spawn tests/main/takenOver.test.ts`, and the same with `tests/main/takeOver.test.ts` and `tests/main/sessionList.test.ts`
- `npx vitest run --project renderer tests/renderer/takeOver.test.tsx`
- The preview has three such sessions: one at work, one in a main folder, one without a repo. The first Resume finds each still open.
