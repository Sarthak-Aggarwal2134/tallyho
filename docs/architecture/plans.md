# Plans: reading Claude's plan in the app, commenting on its steps, and approving it

## What it does

Each ticket has a tab Plan, also before Claude has done anything: then it says what a plan is good for. When Claude presents a plan, the user reads it there, step by step, writes comments under the steps and sends them with one click, or approves the plan. The terminal asks the same question all the while and can always answer it. Why it is built this way, and what was measured, is in `docs/specs/2026-12-25-plan-annotator-design.md`; why there is a tab, in `docs/specs/2026-12-27-plan-tab-and-popouts-design.md`.

## Files

- `src/main/plans/planDesk.ts` (`createPlanDesk()`): the plans that wait, what ends the wait, and the comments. The only place that answers a plan.
- `src/main/plans/planFiles.ts` (`openPlanFile()`): `plans.json` and `plan-comments.json` in the ticket's folder.
- `src/main/plans/planOnDisk.ts` (`planOnDisk()`): whether Claude Code's own file of a plan still says the same.
- `src/main/plans/planIpc.ts`: the window's calls.
- `src/main/server/eventServer.ts`: the route `/plan`, which holds a request open. `src/main/claude/plugin.ts` (`writePlugin()`): the hook that calls it.
- `src/shared/planSteps.ts`: `planParts()` finds the steps, `planBlocks()` and `planWords()` cut the text into what is drawn, `cleanPlan()` bounds it.
- `src/shared/plans.ts`: a plan and a comment as main and the window know them, and beside which step a comment stands (`placeOf()`).
- `src/renderer/src/dashboard/PlanTab.tsx`: the tab, its mark, and the choice between versions. `PlanCard.tsx` there: the latest plan, the one place with buttons that answer. `PlanRead.tsx`: one that can only be read. `PlanBody.tsx`, `PlanText.tsx`: the words of both. `PlanLine.tsx`: the line under the header ([window.md](window.md), `HeadLines.tsx`). `planStore.ts`: which plan is on screen. `src/renderer/src/styles/plan.css`.
- `src/renderer/src/dashboard/askTab.ts` (`askForTab()`): a press elsewhere that wants the page at a certain tab.
- `src/renderer/src/preview/demoPlans.ts`: the plan of the preview.

## How it works

1. The plugin has a second `PermissionRequest` hook, for `ExitPlanMode` alone, with a time limit of 12 hours (`planHook`, from Claude Code 2.1.356). The hook of all requests stays and gives the log its event, so the status and its alert are as for any question; `/plan` adds none.
2. The server gives the request to `present()`. That of a helper, of another tool, without a text or of a ticket that is done gets `{}` at once: no decision, the terminal has the question.
3. The plan gets an id that is made for this one request. It is saved, and the window is told. A line under the ticket's header leads to the tab, which has a mark meanwhile. The page never goes to the tab by itself. In it a changed version takes the place of the one being read; the first of another plan does not, and the line leads to that one. In a column the line stands in its header, and the page opens at the tab. An approved or closed plan stays in the tab, and those before it can be chosen beside the tabs, to be read and not answered.
4. A comment is saved with each letter, in a file of its own, as that one is small.
5. **What ends the wait** (`onEvent()`): the end of the plan's own call, the next call of the main Claude, a newer plan, the end of the turn, Esc, the end of the session, the end of the process's token, and Claude Code closing the request. Then the request gets `{}`.

6. **Approve** (`approve()`): the window sends the id of the plan on its card. Main reads the file that the request names (`planFilePath`) and compares it with the plan that was presented. If it differs, or cannot be read, nothing is approved, and the card says which of the two it was: "Approve it there." Only while that very request waits it gets "allow", with the plan as it came (`updatedInput`, never the bounded text that is shown) and with a `setMode`: `default` for "ask before each edit", `acceptEdits` for "edit without asking". Without it Claude Code goes back to the mode it had before.
7. **Send** (`sendBack()`): "deny" with `sentBackMessage()`, of 60,000 characters at most, as is the draft below. The comments are on disk before, and stand beside the next version as "You said". When the plan's file is not the same any more, they are sent all the same and the card says that they may be about older words. One that an earlier version was sent back with can be sent again (`unsend()`): it counts as not sent then, and goes with the next click. Before one that was written on an older version goes, the card asks, and its button names the version. Is there no step of that title any more, the message names the step it was written on, not the one that has its number now.
8. "Approved" is said only once the end of the plan's own call has come. Without it after 5 seconds, or when Claude does something else, the card says that Claude Code did not take it. After comments no event comes until Claude's next call, so the card, the line and the column say "Sent", while the status stays "Needs you" until then; when the turn ends without a new plan, it says that.

9. **The way out** (`toTerminal()`): once the plan is closed, comments that were not sent, or of which no new plan came, can go into the terminal as a draft without Enter, through the session manager's `paste()`. Without a session that runs it says so first, as after a quit the log can still have a question open. They count as sent with the user's next message; when the session ends or a new plan comes first, they are not sent again.

A version counts on within a conversation until a plan was approved, so the menu names each with its time. The last five are kept, and the one that he reads stays on screen after it went.

10. **Asking for one.** The tab has the request typed (`askPlan()` of the session manager), never sent, not while a question is open, one at a time. Its one line is `ASK_PLAN_PROMPT` in `src/shared/planRequest.ts`: Claude Code's own `/plan` with what is asked. What became of it says `createAsker()` in `src/renderer/src/dashboard/claudeAsk.ts`, for this and the request for a summary. Where the app would hear of no plan the button is off and says why (`plans.whyNotAsk`).
11. **"Start with a plan"** is `plan` of the start's options and `--permission-mode plan`. The ticket keeps it as `plansFirst`, which counts only until the first message was sent: a later Resume passes no mode, or an approved plan could not be carried out. A ticket from a message has `permissionMode` and is in plan mode at each launch, as before. The tab says that a plan may come by itself only from the log: `inPlanMode` of the last `session-launched`, which is the mode that this process was really started with, for a new conversation and until its first turn is over. `tests/renderer/PlanTab.test.tsx`, "a session that was started in plan mode".
12. **The example** (`src/renderer/src/dashboard/examplePlan.ts`) is drawn by `PlanRead.tsx`, so nothing in it can be pressed, and it says that it is invented.

## What must stay true

- **The plugin has a hook whose matcher names `ExitPlanMode`, or there are no plans at all.** From 2.1.346 on Claude Code shows plans in a sidebar of its own (its built-in mod `cc-plugin-plan`, in full screen with 110 columns or more), without plan mode and without `ExitPlanMode`: the app would hear of nothing. Its documents (hooks, "ExitPlanMode") say that `/plan` enters plan mode instead when a plugin's `hooks.json` names `ExitPlanMode` in a matcher as the session starts. `tests/main/claude.test.ts`, "the hook for plans". A session keeps the hooks it has read at its start, so `hearsPlans()` is asked of the process, and the version only for one that does not run.
- **`/plan` is typed only into a prompt that is empty for certain,** as behind other text it would be words and no command. `src/main/sessions/promptWatch.ts` knows that: no key and no paste since a prompt that Claude Code told of (a bare Enter can have picked a file), since Ctrl+C while nothing ran, or since two quick Escapes on text. A key that was taken back counts too, and so does the request itself, so it is never typed twice. In doubt it is refused with what helps (`TEXT_IN_PROMPT`), and when a key has come by the time it is typed, it is given up with a notice. `tests/main/promptWatch.test.ts`; `tests/main/sessionGate.test.ts`, "the request for a plan".
- **Nothing of the app is typed behind an unsent `/plan`:** it would go as its words. While it waits or may stand there, a request for a summary or for the tests, a command for the model, comments on a plan or on changed lines and the words of the side conversation are refused (`mayHavePlan()` of the session manager). `tests/main/sessionGate.test.ts`, "has nothing typed behind it".
- **A plan is approved only by the user's click on that very plan.** "allow" for a plan is written in one place (of the two others in the source one is for the one call that a click sends to Slack or Jira, one for "Allow once" on a question, [questions.md](questions.md), and no plan comes to either), for one id that main made for one request, which is taken out before it is answered. Time that is up, a quit, an error, a second plan and a window that loads again can only let go. `tests/planCallers.test.ts` looks at the source for who else could; `tests/main/planDesk.test.ts`, "an approval"; `tests/main/planSimulation.test.ts` plays random sessions.
- **A plan that was changed in the terminal is not approved here.** Ctrl+G there changes the file while the question is on screen, and no event tells of it: the card shows the words of before, and an approval would bring them back. Read is only a plain file inside Claude Code's own plans folder, not through a link. After the read everything is checked again, as anything can have happened meanwhile. `tests/main/planDesk.test.ts`, "changed in the terminal".
- **A press that was meant for something else approves nothing.** The Approve buttons are off for the first second of each plan, as a new one can take the place of the one before under the pointer. The second click of a double click and a key that repeats answer nothing, and a new card never gets the keyboard on a button. That second begins anew when the window comes to the front by itself, and main takes neither an approval nor comments from it before its page has said that it knows ([windows.md](windows.md)). `tests/renderer/PlanCard.test.tsx`, "answering"; `tests/renderer/firstSecond.test.tsx`.
- **An approval carries no comment.** While one is not sent, both buttons are off, and main refuses too. `tests/main/planDesk.test.ts`.
- **What is not on screen is not approved here.** A plan that was cut, and one of a session without a repo copy, which would edit the main checkout, can be sent back here and approved in the terminal only (`onlyInTerminal()`).
- **Answering gives the keyboard to no terminal.** `tests/renderer/splitView.test.tsx`, "a plan that waits", and the random days of `tests/renderer/splitSimulation.test.tsx`.
- **A session never waits for the app.** The hook has no `onFailure`, everything that cannot be used is answered at once, and one request waits for each session at most. A quit, Mark done and the end of the process let go of it through `revokeSession()`. `tests/main/planServer.test.ts`.
- **A message is no sign that the question is over.** It can be sent while the question is on screen. Nor is anything a helper does. `tests/main/planDesk.test.ts`, "but not by".
- **Every word of a plan is on the card, or the card says what is not.** The user would approve what they were not shown. Text that `planParts()` cannot place stands before or after the steps; a plan over the bounds and hidden characters are said (`hasUnseen()` in `src/shared/sanitize.ts` has all that leave nothing on screen). Code and tables are wrapped, as spaces could push a command out of sight. `tests/shared/planSteps.test.ts`, "every word of a plan".
- **A plan is text of others.** It becomes React text: no HTML, no picture, no link. `tests/renderer/PlanCard.test.tsx`.
- **A comment is never lost.** It stays until the user removes it, also when the plan is closed, when a new one comes and after a start of the app. One that cannot be saved stays in its field, and on the card when it was closed and opened again, as it keeps the plan from being approved. `tests/main/planDesk.test.ts`, "comments".
- **A file that cannot be read is not written over,** and fields of a newer version stay. The plan is left to the terminal then. `tests/main/planDesk.test.ts`.
- **The draft answers no question.** It is not typed while the plan waits or while the log says that a question is open, and never with Enter. `tests/main/planDesk.test.ts`, "the way out through the terminal".

## Tried with Claude Code 2.1.358 on 25 December 2026

With the app's own server, plugin, prompt and session manager, in a throwaway repo, without the window:

- Claude kept to the shape of the plan in both sessions. After comments its next call came 2 to 3 seconds later, and the next plan after 4. A comment of 3,700 characters was taken too.
- After an approval the end of the plan's call came within 0.01 s. With "ask before each edit" the next `Write` was a question, with "edit without asking" it was not.
- `planFilePath` comes with the `PermissionRequest`, and the file of an unedited plan is equal to `plan`, byte for byte.
- Ctrl+G opens that very file. When the editor closes there is no new request and no event, and the held one stays open. An approval in the terminal after it takes the edited text ("Approved Plan (edited by user)").
- In the app such a plan was refused, a comment on it went and gave the note, the next version kept the user's own step, and that version, unedited, was approved with one click.
- Esc in the terminal closes the held request at once, and an `Interrupt` follows. The draft went into the prompt, and Enter sent it.

## Asking for a plan, tried with Claude Code 2.1.358 on 27 December 2026

In a real terminal, with the hook of the app and without. "Please enter plan mode" in words: with the hook Claude went there through `EnterPlanMode`, and the plan came after 39 s; without it, not within 200 s. `/plan` with words behind it is in plan mode from the first line on, also in the mode "auto", and needs nothing of Claude. The event of that prompt can have the `/plan` in front or not, so `holdsPlanRequest()` takes both, at the beginning only: behind other words it was no command, and the tab says nothing of a plan (`spoilsPlanRequest()`). Not tried: the command as the app pastes it, and while Claude is at work.

## Traps

- **With the vim keys of Claude Code two Escapes may leave the text.** The app does not know that setting, and takes them as an end of it. Not tried.
- **A key whose effect only the terminal shows,** such as an arrow in the text, leaves a doubt until the next message that Claude Code tells of word for word, or Ctrl+C. So `/plan` is refused at times with nothing in the prompt, and that is on purpose.
- **A plan can come on screen without a press for it.** The tab is the one that was open last, for all tickets, so another ticket opens at its plan; and on the tab without a plan the first one appears. Both draw a new card, so its first second approves nothing.
- **With `plansDirectory` in the user's settings the plans are not in Claude Code's own folder,** so none can be approved here: "The app cannot see whether you changed this plan in the terminal." The folder is that of `CLAUDE_CONFIG_DIR` when it is set, else `~/.claude/plans`.
- **An editor that is still open tells nothing.** What is not saved in it is not in the file.
- **Claude Code leaves the request open when the plan was approved in the terminal** (measured with 2.1.356). Only the signs above tell of it. "Tell Claude what to change" sends none until Claude's next call, which can take as long as Claude thinks: until then the card looks open, and a click there does nothing in Claude Code. The app cannot know that, so what was sent stays beside the plan, and "You said" has "Send again".
- **The number of a step is Claude's own,** if its numbers rise; else it is the step's place. Sections found by their headings have no number: the title names them.
- **Several numbered lists under several headings** are no steps: a number would not say which one is meant. The headings are taken then.
- **jsdom's click gives no focus.** The card hands the keyboard on only from within itself, so a test has to focus the button first.

## How to check it

- `npx vitest run --project node tests/main/planDesk.test.ts tests/planCallers.test.ts tests/shared/planSteps.test.ts`, `SEEDS=1500 npx vitest run --project node tests/main/planSimulation.test.ts`, `SEEDS=20000 npx vitest run --project node tests/main/promptWatch.test.ts` (any keys against a plain model of the prompt), `npx vitest run --project renderer tests/renderer/PlanCard.test.tsx`, `npx vitest run --project node-spawn tests/main/planServer.test.ts`.
- `/preview.html?plan=1`, and `?plan=over` for one that is closed with a comment, at 1280 and 420 px, in a dark and a light theme.
- With each new version of Claude Code: one real plan in a throwaway repo. No test can know what a new version does with an open request.
