# Waiting for you: the questions of all sessions, and answering one

## What it does

It says in one place what Claude asks in any session, and lets the user answer some of it with a click, while the terminal asks the same all the while. Why it is built this way, and what was measured, is in `docs/specs/2026-12-28-questions-queue-design.md`.

## Files

- `src/shared/openQuestions.ts` (`createOpenQuestions()`): the rules of what is open, for the status and for the list alike.
- `src/main/questions/questionDesk.ts` (`createQuestionDesk()`): the requests that wait, which question of the log each one is, and what ends the wait. The only place that allows a call.
- `src/main/questions/questionIpc.ts`: the window's calls. `src/shared/questions.ts`: what both sides know of a held question, and how much of a call a card shows (`isTooMuch()`).
- `src/renderer/src/questions/QuestionsView.tsx`: the page. `QuestionCard.tsx` there: one question, the one place with the button that allows. `CallView.tsx` and `callParts.ts` (`callOf()`, `saysOf()`): a call as it is drawn. `useArmed.ts`: when a press counts. `questionsStore.ts` (`waitingIn()`, `selectQuestionCount()`): the list, and the number at the bell. `src/renderer/src/styles/questions.css`.
- `src/renderer/src/preview/demoQuestions.ts`: the questions of the preview.
- `src/main/server/eventServer.ts`: the route `/question`, which holds a request open as `/plan` does. `src/main/claude/plugin.ts` (`writePlugin()`): the hook that calls it.

## How it works

1. **The list comes from the log alone** (`openQuestions()` in `src/shared/status.ts`), so it works for every session. Each question has its asker, tool, input, the time since when, and an `id` made of its call and the time it was asked, or of its asker where the log never saw the call (`callOfQuestion()`). Main and the window follow the same events, so both have the same id.
2. **The buttons are there only while Claude Code holds the question open for the app.** The plugin has one more `PermissionRequest` hook (`questionHook`, from Claude Code 2.1.356 as the one for plans), without a matcher and with a time limit of 12 hours. The hook of all requests stays and gives the log its event.
3. **The app's own `update_summary` asks nobody.** In plan mode Claude Code asks before it, as it is no reading tool, though the session allowed it at its start and it changes only the app's own page. `hold()` answers "allow" for exactly `mcp__plugin_tallyho_tallyho__update_summary` (`asksNobody()` in `plugin.ts`), at once, also a helper's and that of a ticket that is done: no card, no timer, no event. The log's own hook comes at the same moment and would give it a line: where the plugin has the held hook, its URL says so (`?asks-app`), and the server drops that event. Without the held hook (an older Claude Code) it is a question like any other.
4. `hold()` lets go at once, with `{}`, of whatever is not for the app: a plan, which has a hook of its own; `AskUserQuestion`, which is no yes or no; a helper's question; a body that cannot be read; and of a ticket that is done, as soon as that is looked up.
5. The others wait, several for one ticket when Claude calls tools side by side. Each gets an id of its own. The two hooks come at the same moment, in any order, and name no call: so the desk follows the events too, and finds the question of the main Claude with the same tool and the same whole input. Only then can it be answered. One whose question does not come within 5 seconds is let go.
6. **What ends the wait:** the log says that the question is over; the end of the turn; Esc, at which Claude Code closes the request; the end of the process or of its token; and any key, paste or click of the user in that ticket's terminal (`onTyped()` of the session manager). Then the request gets `{}`, and the card stays without buttons for as long as the log says that the question is open.
7. **Allow once** (`allowOnce()`): `{"behavior":"allow"}` and nothing more. **No** (`sayNo()`): "deny" with the user's words; without any Claude is told to ask what to do instead, as the terminal's own No stops it. The card then says that it was sent and that Claude Code has not confirmed it: a Yes can have been given where the app sees nothing, by Remote Control or an IDE. When the log shows that this very call ran all the same (it ended well, or a command with an error code of its own), a note at the window's corner says so once (`onRanAnyway()`), wherever the user is by then. Not when two calls beside each other are the same word for word, as nobody knows which one was refused.
8. **The page** puts both together: what is open from the window's own events, and the buttons for each question whose id main names as held. The card draws the held input itself, as it came (`json`): the log has long texts cut, and then the card says so and has no "Allow once". A ticket that is done or whose session has ended has no card.
9. **An answer from the app is an event of its own,** `question-answered`, as Claude Code tells of nothing until the call is over, which can take as long as a command runs. The status goes back to "working" at once. The question itself stays in the list, marked as answered, until the log shows that it is over.

## What must stay true

- **There is one set of rules for what is open,** and no copy of it. `tests/shared/openQuestions.test.ts`; `tests/shared/questionsSimulation.test.ts` plays random sessions against a model that knows what is on screen.
- **Nothing is typed into a terminal while a question is in the list, answered or not.** Nobody knows whether Claude Code took an answer until it goes on, and text could answer a question that is still there. So the session manager, and all who type for the user, ask `questions()` and not the status. `tests/main/sessionGate.test.ts`, "one that was answered in the app".
- **An older app reads such a log too.** It leaves out an event that it does not know, and says "needs you" until the call ends.

- **Only the user's click on that very question allows it, but for `update_summary` of the app** (step 3; by the whole name, so no other tool whose name contains it, and not `code`, which is a reading one). "allow" for a question is written in one place, for one id that main made for one request, which is taken out before it is answered. Everything else can only let go. `tests/planCallers.test.ts` names who could; `tests/main/questionDesk.test.ts`; `tests/main/questionSimulation.test.ts` plays random sessions against a plain model of the terminals.
- **"Allow once" is once.** The answer has no input, no rule and no mode. What Claude Code suggests to save (`permission_suggestions`) never leaves main, as some of it writes into the user's settings. `tests/main/questionDesk.test.ts`, "an answer".
- **A helper's question is never held.** While it is, the terminal shows no question at all (measured), and it would be nowhere if the app were closed. The same file, "is let go at once".
- **After a key or a click in the terminal the buttons go,** arrows and Esc among them, as they may have answered there and nothing tells of a Yes until the call ends. Claude Code's page on its full screen says that a click on an answer chooses it. A move of the mouse, the wheel, the focus and the size are none: `isByUser()` in `src/main/sessions/promptWatch.ts`, which nothing else asks, so the prompt is judged as before. `tests/main/sessionGate.test.ts`, "a key is told of before it goes in".
- **What a card cannot show whole is not allowed here.** Over the limit the window does not even get it, and main refuses the click.
- **A session never waits for the app.** The hook has no `onFailure`. `tests/main/questionServer.test.ts`, with the real server.

- **Every field of a call is on its card,** under its own name, and each character that nobody would see, or that looks like a plain blank and is none, has a sign (`seenPieces()` in `src/shared/sanitize.ts`). A text that reads like another value (`"false"`) has "as text" beside it. Lines are wrapped and never go on to the side, and a text that goes on below says it, as the Mac hides its scrollbars. `tests/renderer/callParts.test.ts`, "has every text of the input in it".
- **What runs is drawn in the order in which it runs** (`isolate-override` in `questions.css`): a browser turns Hebrew and Arabic around, and with them what stands beside them, so that two files seem to change places. So Hebrew words in a call read backwards there. The title of a ticket and the choices of a question are read as they are written. `tests/callOrder.test.ts`; measured in Chrome with `mv` and two Hebrew names.
- **A press that was meant for something else answers nothing.** The buttons are off for a second after each change of what the page shows and after each move on the screen, whatever has moved them, a scroll too (`useArmed()` looks where they are, and once more at each press). A press that began in that second does not count, nor does a second click or a key that repeats. No button gets the keyboard by itself. The second begins anew when the window comes to the front by itself (`src/renderer/src/popout/front.ts`). `tests/renderer/questions.test.tsx`, `tests/renderer/firstSecond.test.tsx`.
- **What was written for a No does not go with a yes.** While the field has words "Allow once" is off, and the card says why.
- **What Claude asks is text of others:** no HTML, no link, no picture. The same file.
- **Only the app's own window can answer.** No list in `src/main/windows/gate.ts` has these channels, that of the window with the whole ticket neither: the page is about all sessions and has one card for each question, with one field for a reason. That window has the question itself in its terminal. `tests/main/windowGate.test.ts`.

## Traps

- **A reminder of Claude Code can be on its way while the question is answered.** For two seconds it asks nothing (`justAnswered()`); one that comes later says that a question is on screen.

- **That plan mode takes the hook's "allow" for `update_summary`** was not tried with a real one. If it does not, the terminal asks, and the app has only Claude Code's later notification to tell of it.
- **Nobody has seen yet how Claude Code takes an answer to a question that is no plan.** The form is that of its documents and the same as for a plan. The first real click is the user's.
- **That a click in Claude Code's full screen answers a question** was read in its documents and not tried. Nor was a Yes from another device.
- **A `Write` shows only the new file.** What stands in it now is in the user's folder, and this page reads no file. The card says so.
- **Two calls side by side, where the first asks before the second one starts:** the log's rules take the start of a call as the answer to the question before it, so that card goes, and its request with it. The terminal still has the question.

## How to check it

- `/preview.html?view=questions` has one question, `&questions=1` one of each kind, `&questions=long` one that is long and one that is too long, `&plan=1` a plan. Look at 1280 and 420 px, dark and light.
- With each new version of Claude Code: one call allowed and one refused here, in a throwaway repo. No test can know what a new version does with the answer.
- `npx vitest run --project renderer tests/renderer/questions.test.tsx tests/renderer/callParts.test.ts`; `npx vitest run --project node tests/shared/openQuestions.test.ts tests/shared/questionsSimulation.test.ts tests/main/questionDesk.test.ts`, `SEEDS=5000 npx vitest run --project node tests/main/questionSimulation.test.ts`, `npx vitest run --project node-spawn tests/main/questionServer.test.ts`
