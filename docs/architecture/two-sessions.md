# Two tickets in which Claude has worked

## What it does

Two tickets can turn out to be the same work after Claude has worked in both. Joined ([joined.md](joined.md)), one session goes on. The other one hands over what it knows, without a run and so for nothing, and is paused. Its folder, its branch and its conversation stay. Or the user keeps both: each stays as it is, and hears of what is new in the other one by a press.

## Files

- `src/shared/whoLeads.ts`: who goes on (`choose` and `picked` of `whoLeads()`), who is marked (`markedOf()`), and what each has and what becomes of it in words (`workWords()`, `pauseWords()`, `onlyThereWords()`, `busyWords()`).
- `src/main/joined/workDesk.ts` (`createWorkDesk()`): what a ticket with a session has (`look()`), and what it hands over (`handover()`). It only reads. `src/main/claude/handover.ts` (`handoverText()`): the text of that.
- `src/main/joined/joinDesk.ts` (`joinNow()`, `whyNotEnded()`): checks what the window has said, writes, and only then ends sessions.
- `src/shared/beside.ts`, `src/main/joined/besideDesk.ts` (`createBesideDesk()`): two that are kept side by side, and what is new in one for the Claude of the other. The only place that writes `besides` and `toldBesides`.
- `src/renderer/src/tickets/GoesOn.tsx` (`useGoesOn()`): "Claude has worked in both. Who goes on?", in the dialog and in the question about matches.

## How it works

**Claude has worked in more than one** (`choose` of `whoLeads()`). Then the user says who goes on. One that an earlier join has paused still has its session, so it does not count: its lead speaks for it, and it goes along with that one.

1. **Before the press** main says of each what it has (`Worked`): changed files, commits that no server has, the branch that is checked out there now, when the user or Claude last did something in it (`lastUsedAt()`; an end that a join wrote is no use), and what an end of its session would cut off now: a turn, a question, text that was not sent, commands that Claude has left running, by their names (`busy()` of the session manager), or an answer beside Why / Impact (`isAnswering()` of the side desk). Each of these stands there in words (`busyWords()`), over one box to tick. Marked is the one with work that is only in its folder, then one of which nobody can say that, else the one used last. A branch that was on a server and is deleted there, as after a squash merge, has nothing that is only here: that is the rule of the clean-up (`isUpstreamGone()`), and there is no other. Commits of which nobody knows whether they were pushed are said to be that, and never to be only in the folder. Of a folder that is gone the branch in the repo is asked (`readBranch()`). The mark is that of the first whole look and stays for as long as the same tickets are asked about: only a press takes another one. When a later look would mark another one, a line says so (`newerWords()`). What git cannot say, or not in five seconds, is said to be not known. While nothing is known yet, or when it could not be read of one of them, nothing can be joined.
2. **The press carries what was said** (`PauseSaid`): whose session is paused, and for which of them the user has chosen to end it, with all that stood in the way then. Main works it out again and refuses when another one has a session by now, or when something is in the way that the user was not told of (`covers()`): a word for a session at work is none for a question that comes later. The window takes a tick back too once its reason is gone. One that is only starting is never ended.
3. **The files are written first.** Then main looks at each session once more, and in the same moment ends those that were running, as "Mark done" does (there is no "End session" button in the app). When a write fails, or one of them has begun to work meanwhile, the files are put back and no session has ended.
4. **The handover** is a part of what "Tell Claude" types (`tell()`), so a later press has it too, and the first message of a new conversation (`handover` of the session manager). A Resume types nothing, as ever: there it is "Tell Claude". It stands right below the name of its ticket, and what that ticket asked for comes behind it, under words of the app that its session has worked on this already (`joinedBlock()`): by itself that text reads like an order that nobody has begun with. The user's own words of then stand one step in, and the last line says that all this starts nothing (`STARTS_NOTHING`; in a first message, with what to begin): in a trial with two real sessions the old task stood last, and the other Claude did it all over again, with a commit of its own. It is read anew each time from the ticket's files and from git, without a run: why, what changed, what is still open, side effects, the branch with its commits and files, the plan and the test plan. It has 6,000 characters at most, each part has some room in any case, and what is left out is said. All of it stands in quotes. Outside of them are only the commands that show the work: its commits, its lines, and by `status --short` its new files, with the folder as one quoted word; for a folder that is gone two that go by the branch in the repo. **What could not be read** is said to Claude as that, and never as empty (`unread`, `isPart`). Such a ticket is not noted as told, so "Tell Claude" stands there again. `tellNow()` types nothing as long as somebody is among them whose handover nobody has read yet, as after another join meanwhile: that is read first. And what fails once sessions have ended is a part of the answer: the join is there, with its "Undo".
5. **The way back:** "Undo" and "Separate" give back the ticket as it was, with its conversation. "Undo" says whose session it had ended (`ended`), and Resume goes on with it; of one that was resumed since it says nothing. It is refused for one that has begun or runs since only when it would write that one's file back.

"Ask it for a handover first" types the request that "Refresh" on Why / Impact types (`summary.requestRefresh`), and the user sends it. The app merges no branch.

**"Keep both"** pauses and joins nothing. Each file names the other ticket (`besides`), in one turn or not at all, and nothing else is written. That is no part of a join: a join, its "Undo" and "Separate" leave it as it is, and while both stand in one row it says nothing. Whoever reads goes by either of the two files (`areBeside()`), as one can have come anew from Jira. The matches do not ask about such a pair (`standingOf()`), and after "No longer together" neither, as after "Separate".

**What is new in the other one** (`besides()` in `besideDesk.ts`) is worked out from what the files have, without a call of git and without a run: a print of what changed and what is still open on its page, the commit that was noted after its last turn (`lastSeen`), and the latest message of somebody else in its threads. It is compared with what this Claude was told last (`toldBesides`, by the other's id), and that counts only for the conversation that it was typed into (`knows()`). "Tell Claude" types the first time all of it, as a handover does but in words of a session that goes on, and later only the parts that are new (`besideMessage()`). As ever it is a draft in quotes, never sent, and not noted as told when a part could not be read. The line on the page (`BesideLine.tsx`) asks main again only when something of all that has changed, and ranks right behind what Claude does not know of joined tickets while there is news, else near the end. A window of its own does not have it, as it does not know the other tickets.

## What must stay true

- **No session ends without a press on "Join" that has named it, and none at work without the user's word for that one.** All files are written before the first one ends, and nothing of a folder, a branch or a conversation is touched. `tests/main/joinDesk.test.ts`, "Claude has worked in both"; the random days have joins of two sessions, writes that fail there, and work that begins in the middle.
- **Whom "Join" pauses changes only by a press of the user,** and never by a look that comes later. `tests/renderer/joinedList.test.tsx`, "the mark stays".
- **What git could not say is never shown as "no changes".** `tests/shared/whoLeads.test.ts`, `tests/main/workDesk.test.ts`.
- **Main believes no window about who is paused.** Without `PauseSaid`, or with another one than main finds, nothing is joined. `tests/main/joinDesk.test.ts`.
- **Nobody counts as told whose handover was not typed whole.** `tests/main/joinDesk.test.ts`, `tests/main/joinedStart.test.ts`.
- **To keep both ends nothing, joins nothing, and is told once in a conversation.** `tests/main/besideDesk.test.ts`; the random days keep and part tickets with sessions, with writes that fail.
- **The handover is data.** No word of a page, a commit or a path stands outside of its quotes, and it is never longer than it may be. `tests/main/handover.test.ts`.

## Traps

- **A paused session is there for a moment more.** `isRunning()` says yes until its process has ended, so nothing after `end()` may ask it. `busy()` says nothing of it from then on.
- **React tells of a change of a radio button also when its click was called off.** So the question that opens by itself keeps in mind whether the press was meant (`isMeant` in `GoesOn.tsx`).

- **After an Esc nobody knows which commands still run:** Claude Code lists them only when a turn ends by itself (`backgroundCommands`). Then the app says none.

## How to check it

- `npx vitest run --project node tests/shared/whoLeads.test.ts tests/main/handover.test.ts tests/main/joinDesk.test.ts tests/main/besideDesk.test.ts tests/main/joinedDays.test.ts`
- `npx vitest run --project node-spawn tests/main/workDesk.test.ts`, with real git
- `npx vitest run --project renderer tests/renderer/joinedList.test.tsx tests/renderer/matches.test.tsx`
- By eye: the preview with `?joined=both` (and `&busy=works` or `runs`), then "Join with …" on SHOP-236; `?joined=beside` for two that are kept. No test shows what a real Claude makes of a handover.
