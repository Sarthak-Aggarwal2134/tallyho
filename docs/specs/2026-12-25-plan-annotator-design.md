# Comment on a plan in the app: design

Status: **approved on 25 Dec 2026.** Measured with Claude Code 2.1.356 in throwaway repos, with a small hook server in place of the app. What comes only from its documents is marked (docs).

## What you get

When Claude presents a plan, you read it in the app, step by step. You write a comment under the steps you want changed and send them all with one click, or you approve the plan. Claude changes the plan and presents it again, and your comments stand beside the new version. The terminal asks the same question all the time, and you can always answer there instead.

## What you see and click

The status says "Needs you", as today. A line under the ticket's header says "Claude has a plan for you: 3 steps" with **[Read it]**. It opens in the place of the tabs, the terminal stays where it is, and the keyboard is not taken from you.

```
Claude's plan, version 1                              waits for you
Goal: a small script that searches the notes, with a test.
1  Write the search script                            [Comment]
   New file find-note.sh. Ignores case, whole words only. ...
   > You: match parts of words too              [Edit] [Remove]
2  Write the test script                              [Comment]
3  Add the README section                             [Comment]
On the whole plan:                                    [Comment]
[Send 1 comment]   [Approve, ask before each edit]   [Approve, edit without asking]
```

- While a comment is not sent, both Approve buttons are off, with the line "Send or remove your comment first". An approval cannot carry a comment.
- After sending: "Sent. Claude is changing the plan." Then version 2 comes, with "You said: match parts of words too" at step 1.
- A plan without steps is shown whole, with one place for a comment.

## What was measured

Three sessions (one of them ended and resumed, so four starts), ten plans on toy tasks, one model, about 0.40 dollars.

| Question | Seen |
|---|---|
| Does the terminal ask while the hook waits? | Yes, each time, and it can be answered there. |
| The hook denies first | The question goes at once. The terminal shows the comments and "Denied by PermissionRequest hook". Text half typed into the question is lost. |
| What Claude does then | It stays in plan mode, changes the steps named and what hangs on them, and presents a new plan after 4 and 6 seconds (2 of 2). |
| The hook allows first, with `updatedInput` | "Allowed by PermissionRequest hook", and work begins. With `setMode` `acceptEdits` the edits ran without a question. Without `setMode` the session went to `auto`, the mode it had before (one try each). |
| You answer in the terminal first | Claude Code goes on, but **leaves the waiting request open** (still so 1 s and 6 s later). A late allow and a late deny were both ignored, also while another question was on screen. **The server cannot see that:** its answer goes out as usual. |
| What tells the app of an answer in the terminal | Approve: `PostToolUse` after 0.02 s. Esc: `Interrupt` after 0.06 s. "Tell Claude what to change": nothing until Claude's next call, 2.5 s later. |
| The hook runs into its timeout (15 s) | Claude Code closes the request. The question stays in the terminal. |
| A long wait | 672 s with a timeout of 7,200 s: the answer still counted. Longer was not tried. |
| The server goes away while it waits, or is not there | Short notices that a hook failed. The question stays and can be answered. |
| The session ends while a plan waits, then Resume | "Interrupted, no decision saved on Claude's plan". The question is gone. "Present the same plan again" brings it back. |
| A draft pasted while the question is on screen (way B) | It answers nothing. The question hides until the draft is sent or cleared. **Enter only queues the text:** the question comes back and still wants its answer. |

**Not measured:** the hook in a plugin with the app's token (the runs had it in a settings file), `setMode` `default`, Esc while the hook still waits, very long comments, a plan edited with Ctrl+G while the app shows it, and 2.1.358, which came out meanwhile.

## Ways to build it

- **A. A `PermissionRequest` hook for `ExitPlanMode` that waits for your click. My pick.** The question stays in the terminal, so nothing hangs if the app is slow, busy or gone. One click is the whole answer, and nothing is typed. It is also what the approvals queue of the v1.1 design wanted.
- **B. The comments as a draft in the terminal.** It cannot approve, and it does not answer the question: you would press Esc first, then send. Kept as the way out when the plan is no longer open (below).
- **C. A `PreToolUse` hook that waits.** The documents name it for an own UI. But it runs before the terminal asks (docs), so while the app waits there would be nothing to answer in the terminal. No.

## How it works

1. **Hook.** The plugin gets a second `PermissionRequest` entry, only for `ExitPlanMode`, to a route of its own (`/plan`), with a timeout of 12 hours and without `onFailure`: "block" would deny the plan when the app is gone (docs). The entry of today stays and gives the log its event. The new route adds none. Naming the tool also makes `/plan` use plan mode and not Claude Code's own plan sidebar, which never asks this question (docs).
2. **Hold.** Main keeps the request open and gives it an id. It saves the whole plan in the ticket's folder. The event log cannot serve here: it cuts texts of more than 2,000 characters. A plan of a helper, or one that cannot be read, gets `{}` at once, which leaves the question to the terminal.
3. **Comments** are saved in the ticket's folder as you write them, with the plan's version.
4. **Click.** The window sends the id of the plan that it shows. Main answers only if this very request still waits. Approve is allow with the plan as it came, and always with a `setMode`, so that the button says what happens. Comments are deny with this message, the form that worked:
   > The user read this plan in Ticket Dashboard and has not approved it. Comments on its steps: Step 1, "Write the search script": match parts of words too. Change the plan and present it again.
5. **After the click.** "Approved" stands there only after `PostToolUse` has come. After comments no event comes until Claude's next call, 3 to 5 s later, so the card itself says "Sent". If an approval is not confirmed within 5 seconds: "Claude Code did not take this. Look in the terminal."

**Size:** middle. New: `src/main/plans/planDesk.ts`, `src/shared/planSteps.ts`, `PlanCard.tsx`, `plan.css`. Changed: `plugin.ts`, `eventServer.ts`, `capabilities.ts` (on from 2.1.356), `prompts.ts`, `sessionManager.ts`, `ticketStore.ts`, `index.ts` and `ipc.ts` of main, `ipc.ts` of shared, preload, the window's `store.ts`, `Dashboard.tsx`, the preview, `sessions.md`, `window.md`. In three steps: read and comment; approve; the way out through the terminal.

## What the app's prompt asks for

These lines join the app's own, so Settings, Prompts shows them. In both tasks tried with them, Claude kept to them:

> When you present a plan with ExitPlanMode, write it so that the user can comment on each step:
> - A heading "## Steps", then one numbered list: one step per item, in the order you will do them, 3 to 10 steps.
> - Each step starts with a short title in bold. Then say what changes, in which files, and how you will check it. Details stay inside their step, indented.
> - Before the list, at most three sentences on the goal. After it, a heading "## Open questions" if there are any.
>
> If the plan comes back with comments, they name the steps by number. Change those steps, keep the numbers of the others, and present the whole plan again.

It is a request and no lock. The app finds steps in this order: the list under "Steps", any numbered list, the headings, the whole plan. A resumed conversation keeps its first prompt, so older ones may have another shape.

## When you answer in the terminal instead

The card closes on the first of these: `PostToolUse` of the plan, the next call of the main Claude (not of a helper), a new plan, the end of the turn, Esc, the end of the session. Main then answers the open request with `{}`, as Claude Code left it open. A message that you send in the terminal is no sign: the question can still be there (measured).

For the 2 to 3 seconds after "Tell Claude what to change" the card still looks open. A click then does nothing in Claude Code, and the app cannot know. So your comments always stay until you remove them. If they were sent and no new plan came by the end of the turn, or if the plan closed before you sent them, the card says so and offers **[Put them into the terminal]**: a draft that you send.

## What must never happen

- **A plan approved without a click.** Allow is made in one place, for one id, on one click. Timeout, quit, error, a second plan and a window that loads again never lead to it. A card of version 1 cannot approve version 2.
- **A session that hangs because the app waits.** The app never uses "block". It lets go when the process ends, at a quit and when a newer plan comes. The terminal can answer all the time.
- **Comments lost.** They are on disk before they are sent, and stay beside the next version. After a quit and Resume the card shows them with the old plan: "This plan is no longer open."
- **A plan's text run as HTML.** A small reader of our own makes React text of headings, lists, bold and code. No HTML, no pictures, links only as text, no new library. Hidden characters are taken out, and what is cut from a step's title is cut in the message too.
- **An answer to another question.** The route takes only `ExitPlanMode` of the ticket's own token.

## How it is proven

- Tests of the server: hold, answer, two plans, wrong id, a helper's plan, process ends, quit, timeout, a broken body, a plan of 200 KB.
- Tests of the step finder with plans in ten shapes, HTML and hidden characters among them. Tests of the card: keyboard, names for a screen reader, comments that survive a reload.
- Random sessions of plans, clicks and answers in the terminal: never an allow without a click, never a comment gone.
- The preview shows a plan with three steps in every theme and at 420 px. Then one real try with the app's plugin and the newest Claude Code, which also covers the list "Not measured".

## What is not in it

Comments on code changes, answers to other questions (commands, edits, Claude's own questions), editing the plan's text, comments on single words, auto mode as a choice, and plans of sessions outside the app.

## Open questions

1. Which Approve buttons? **The two above.** Auto mode stays a choice in the terminal, as it asks the least.
2. "No repo copy" tickets look only, in your main checkout, and an approval would let Claude edit there. **Comments only, no Approve in the app.** You can still approve in the terminal.
3. Should the plan open by itself? **No, a line and a click.** It must not cover what you are reading.
4. May the app keep each plan and your comments in the ticket's folder? **Yes, the last five versions,** for this user alone, like the log.
5. To look at apart from this: a message sent while a question is open makes the status "Working", although the question still waits. **Fix it first,** it is small and is wrong today.
