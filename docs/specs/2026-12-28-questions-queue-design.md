# Waiting for you: every question of every session in one place

Status: agreed as an idea on 21 December 2026 ("an approvals queue, answered through a `PermissionRequest` hook decision and never keystrokes ... only on your explicit click"), go-ahead for building on 28 December. What is decided below is the builder's side of it and can be corrected.

## What the user sees

In the icon rail, below Tickets, a button **Waiting for you**. It is always there; with something in it, it has the number. A press opens a page with one card for each question that is open in any session, the oldest first:

- who asks: the ticket's key and title, "Claude" or the helper's kind, and since when;
- what: in one plain sentence ("wants to run a command", "wants to change a file", "wants to use slack: send message", "asks you a question", "has a plan ready"), and below it the whole call, word for word: the command, the file with the old and the new lines, or each field of an MCP call. Nothing is cut without saying so;
- what can be done: **Allow once**, **No** (with a field "Tell Claude why", which may stay empty), and always **Open the terminal**. A plan has "Read the plan", which opens the tab Plan. A question of `AskUserQuestion` shows the question and its choices, and is answered in the terminal.

Empty, the page says so, and what will come here. It also says that in Claude Code's auto mode only few questions come, as Claude Code decides most of them itself.

It is one list and not another inbox: Slack messages and "Your turn" are not in it.

## Two layers

1. **The list** comes from the event log and needs nothing new of Claude Code. It works for every session, also one that was started by an older version of the app.
2. **The buttons** are there only while Claude Code itself holds the question open for the app: a second `PermissionRequest` hook, as for plans (`docs/architecture/plans.md`), and an answer in the hook's own form. No key is ever typed.

## Measured on 28 December 2026 with Claude Code 2.1.358

In a throwaway folder; nothing was approved.

| Tried | What came |
| --- | --- |
| The main Claude asks for a Bash command, the hook is held | The question is in the terminal at the same time. Esc there closes the held request after 0.05 s, and an `Interrupt` follows |
| The same with `AskUserQuestion` | The same |
| Two helpers in the background ask, both hooks are held | Two requests at once. **The terminal shows no question while they are held**, nor after Esc |
| The same, let go of at once, and after 9 s | The question comes up in the terminal 0.4 s later ("1 of 2") |

**So a helper's question is never held.** It gets `{}` at once and stands in the list without buttons. Held, it would be nowhere to be seen in the terminal.

Known from the plans: Claude Code leaves a request open when the question was answered with Yes in the terminal. For a long command no event comes until it ends. A card that still offers "No" then would lie, see below.

## What must be true

- **Only the user's click on that very question allows it.** One id for one request, taken out before it is answered. Time that is up, a quit, an error, a reload and a newer question can only let go. `tests/planCallers.test.ts` names each place that can write "allow"; the new one is added there on purpose.
- **A session never waits for the app.** No `onFailure`; whatever cannot be used gets `{}` at once: `ExitPlanMode` (it has a hook of its own), `AskUserQuestion`, a helper's request, a ticket that is done, a body that cannot be read.
- **After any key in that ticket's terminal the buttons go.** While a question of the main Claude is held, input of the user to that terminal (a click among it, as Claude Code's full screen takes one on an answer; not a move of the mouse, the wheel, the focus or the size, which the terminal sends by itself) lets go of all its held questions: he may have answered there. The card stays, as long as the log says that the question is open, with "Open the terminal".
- **The end of a question is found in one place.** `createOpenQuestions()` already follows which question is about which call; it is extended to say what is open, with tool and input. There is no third copy of those rules.
- **Every character is on screen, or it is allowed only in the terminal.** Hidden characters are made visible (`hasUnseen()`), and a call over the limit of what is shown has no "Allow once".
- **"Allow once" is once.** No rule is saved, no mode is changed, and `permission_suggestions` are neither shown nor passed on: some of them write into the user's settings files.
- **A press that was meant for something else allows nothing.** Buttons are off for the first second of each card, also when a card moves up under the pointer; a double click and a repeated key count once; no new card gets the keyboard on a button.
- **After a click the card says "Sent",** and goes when the log shows that the question is over. The status must not say "needs you" for as long as a long command runs that was allowed here: the click is written into the log as an event of its own.
- **What Claude asks is text of others.** React text only: no HTML, no link, no picture.

## Not now

Always-allow for a session, answering `AskUserQuestion` here (the form of the answer is documented for another hook only, and was not tried), answering from the phone, a list of what auto mode refused.
