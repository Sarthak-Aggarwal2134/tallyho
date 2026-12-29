# Answers in Slack

## What it does

Under a Slack conversation stands a field in which the user writes an answer. On his click one run of Claude Code makes one call of his own Slack connector: it sends the message, or puts it into Slack as a draft. Beside it only a note to oneself is written in Slack ([new-tickets.md](new-tickets.md)), by the same run.

## Files

- `src/shared/slackReply.ts`: where an answer goes (`replyPlaceOf()`), what holds it back, and what a check has seen of it (`isSeen()`, `markAt()`). The window and main both ask it.
- `src/main/slack/replies.ts`: from the click to the ticket (`createReplies()`): the mark, one at a time, what is saved afterwards.
- `src/main/slack/replyCall.ts`: which tool, and what the button says (`createReplyCalls()`).
- `src/main/slack/replyAnswer.ts`: what of the connector's answer counts (`readReplyAnswer()`). Pure.
- `src/main/claude/oneCall.ts`: a guard and a run for one call, of whatever tool. `createOneCallGuard()`, `createOneCallReader()`, `createOneCallRunner()`.
- `src/main/claude/guardedRun.ts`: the process, the plugin and the token of such a run (`runGuarded()`). Shared with the change of a Jira status and the search.
- `src/renderer/src/dashboard/SlackReply.tsx`: the field. `src/renderer/src/dashboard/replyStore.ts`: what was typed, and what is on its way. `src/renderer/src/dashboard/pageWords.ts`: what goes along when the page changes windows.

## How it works

1. **Where.** In a channel it is the thread of the ticket, by its first message. In direct messages it is the conversation itself, or the thread there when the asking message stands in one. The line above the field names it by the first words of its first message (`placeNames()`; no two have the same name), and where there are threads the user chooses another place in that line (`placesIn()`). When the channel or the first message is not known for sure there is no field, and none for Teams.
2. **What the button says** comes from the tools that Claude Code named at the start of the last such run (`replyTools` in `watcher-state.json`), else from what a check once saw. When nothing is known it says "Put it into Slack as a draft".
3. **The click** hands over the place, the text and what the button said. Main works the place out again from the saved ticket, looks for an open mark there, and refuses when the button would say something else by now.
4. **The mark** (`replies` on the ticket, `isOpen`) is saved with the text. Without it nothing goes out.
5. **The text** is evened out before the mark, at one place (`evenText()`): letters with their accents as one character (NFC), odd spaces as plain ones, `\r\n` as `\n`. The field keeps what was typed; the mark, the call and the ticket have what was sent.
6. **The run** uses the model `haiku`, whatever the checks use (where Claude Code refuses it, that of the checks, or Sonnet if they have `haiku` too), and is given the call in its prompt, on one line. No rule allows its tool (`byGuard` in `guardedRun.ts`): this mode denies what nothing allows, and only the guard's own "allow" lets the call run. The other of the two tools stands under an `ask` rule: so the first line of the run names it if it is there, and it is denied all the same. The guard opens only after that first line, and lets exactly this call through, once.
7. **The end.** Confirmed: the message goes into the tickets of its thread the way of every report (`addFound()`), and the mark goes. A draft: the mark stays without `isOpen`, and the ticket goes on waiting. Surely not sent: the mark goes back to what it was. Anything else: it stays open.
8. **An open mark** holds back every answer to that place, from whatever ticket. It ends when a check has seen the text in the thread, or when the user has opened Slack and says whether it is there. That only takes the mark away (`forget()`). A window that came to the front by itself takes that word only after a second ([windows.md](windows.md)).

| The run ends with | What is said |
| --- | --- |
| an answer that names the draft, or the new message, in the right conversation | done, and the text goes |
| a documented error of the draft tool, no call, a refusal by the guard or by Claude Code itself | why, and the text stays |
| no answer, another answer, a call that went past the guard | "may have gone through", and the text stays |

## What must stay true

- **Only the click on the button, or ⌘Enter in that field, sends.** No check, no session, no text from Slack, no start of the app. `tests/replyCallers.test.ts` looks for other callers in the source.
- **What the button called a draft is never sent.** Four things hold it: the run is ended at its first line when the tool that sends is there, the guard, the `ask` rule, and that no rule allows the tool. The rule is for the tool of every server, as there can be a second Slack connector, and holds also where an organisation has turned hooks off. `tests/main/slackReply.test.ts`, "a draft is never sent".
- **A tool that writes is never in `--allowedTools`,** here and for a Jira status. Where an organisation has turned hooks off nobody asks the guard, so nobody allows it, and nothing goes out. `tests/main/slackReply.test.ts`, "where an organisation has turned hooks off".
- **Nothing is ever scheduled.** `slack_schedule_message` would get round that sending is turned off. It is named as refused in each run. `tests/main/replyCall.test.ts`, `tests/replyCallers.test.ts`.
- **Another text, place, thread or field is refused,** and so is a second call. The input has to be the same value on each level (`tests/main/oneCall.test.ts`). But for `evenText()` the text is changed nowhere on its way, not even at its ends (`tests/main/replies.test.ts`, "letter for letter").
- **Nobody else's words stand in the prompt:** only two ids, which are checked by a pattern, and what the user wrote.
- **Never twice.** The mark comes first, one answer at a time goes for each ticket and each conversation, and nothing is tried again by itself. After a restart an open mark asks the user to look; the app starts nothing. While a mark is being taken away no answer begins there (`forget()`). `tests/main/replies.test.ts`, "never twice".
- **After a run that nobody asked the guard about there is no other one** until the app starts again: it may have done anything. `tests/main/slackReply.test.ts`.
- **The ticket counts as answered only when the message is in it.** So the message is saved before the mark goes. `tests/main/replies.test.ts`.
- **What was typed is lost only when Slack has confirmed it, or the user takes it out.** It is saved with each letter, under its place and not the ticket (`textKey()`): each thread of direct messages has a text of its own, and one can move to another ticket. A text whose thread no ticket has any more is shown with a warning. `tests/renderer/SlackReply.test.tsx`.
- **The field stays under his hands.** A second thread that comes, or one that leaves, neither folds it nor moves it, so the keyboard stays in it (`OpenField` in `SlackThread.tsx`). It then stands below both, and its line names its thread by the first words, in a channel too. `tests/renderer/SlackReply.test.tsx`.
- **The place does not change under his hands.** He goes on where the line said when he began, also in an empty field that has the keyboard, until he leaves it or chooses another place (`held` in `replyStore.ts`). A question that comes from another thread is named beside the button (`askedElsewhere()`). A press within half a second after the button, the place or a warning changed does nothing. `tests/renderer/SlackReply.test.tsx`.
- **One window has the field:** the app's, or that with the whole ticket ([windows.md](windows.md)). There it sends into the threads of that ticket alone. One with the terminal alone has none, and main refuses its page. `tests/main/windowGate.test.ts`.
- **The text goes along with the page, also while an answer is on its way.** Every window hears that it is, and what came of it (`listenForReplies()`), so a text that has arrived is offered in none. `tests/renderer/pageWords.test.ts`.

- **Whatever breaks after the call was let through is "may have gone through",** never "not sent": an error of the app itself too. `tests/main/oneCall.test.ts`, "a run that breaks".
- **A mark outlives a merge.** Main and the window look for it in all tickets, hidden ones too: so its note and buttons stand on the ticket that has the thread now. None is written on a ticket that has just gone into another. `tests/main/replies.test.ts`, `tests/renderer/SlackReply.test.tsx`.

## Traps

- **The "allow" of the guard** was tried with the real Claude Code 2.1.358 on 26 December 2026, with a stand-in tool and a command hook: a tool in no list ran when the hook allowed it, did not run without a hook or with `disableAllHooks`, and a deny rule of the user's won. Ours is an http hook of a plugin: with it the app's own code made one draft call, letter for letter, in 3.6 s. Without hooks only the command hook was tried.
- **A rule of the user's own that allows the tool** still lets a call past the guard where hooks are off, with whatever text the model wrote. The run is ended at the first answer, it "may have gone through", and no other run is started (`unguarded`).
- **Where hooks are off the first try says "may have gone through" too,** though nothing went: from the first answer the app cannot tell the two apart.
- **The names in the line above the field** are the saved label, which a model wrote, and other people's words. The call goes by the id in the link, never by the name.
- **What a model copies** was measured on 26 December 2026 with Claude Code 2.1.358 and a stand-in tool: texts of 42 to 2,665 characters with typos, code, emoji, tabs and right-to-left words came letter for letter, also one that says "do not send anything". Two things did not, and `evenText()` takes them out: U+00A0 became a space, an e with a combining accent one character. Longer texts are not tried. If a copy is not exact the guard refuses it, and nothing goes out.
- **`haiku`** copied as exactly in 2 runs of each text, for 0.1 to 0.2 cents and in 5 to 9 s, against 6 to 10 cents and 6 to 13 s with the default model. If Claude Code refuses it before any call, nothing was sent: it says so, and until the next start the runs use the model of the checks. It is known by the word "model" in what Claude Code says; that was not seen with a real one. Where an organisation allows other models only, Claude Code takes one of those by itself, by its documents.
- **The tool that sends was never seen by the app's authors.** Its three fields are taken to be those of the draft tool, and the form of its answer is not known. So it counts as sent only when the answer has the link or the time of one new message in the right conversation. If the real answer has neither, each sent message will say "may have gone through".
- **No check is shown either of the two tools:** both are named as refused there (`writingTools()`), and what is refused is not shown. They stay so: a check reads what strangers write, and where hooks are off a steered one could send. So whoever may send gets the draft button first. His first click does nothing but change it.
- **The `ask` rule** is taken from Claude Code's documents: deny goes before ask, ask before allow, and `dontAsk` denies what it would ask about. It was not tried with a real one. They name one way round it, a hook for permission requests that allows the call; the guard and the first line hold then.
- **An organisation can want to be asked about a connector's tools.** Then the guard lets the call through and Claude Code denies it. Only its last line says so (`permission_denials`), so after an error the run goes on to its end.
- **Slack keeps one draft for each conversation** and refuses a second one (`attached_draft_exists`).
- **The draft's answer names the conversation, not the thread.** That it is in the right thread is held by the guard alone.
- **The text is standard Markdown to the connector:** `*word*` comes out in italics, and `@name` is no mention.
- **A link without a thread** can be that of a reply, as a model wrote it. Such a thread gets its field once a check has read it.
- **`isSeen()` goes by letters and digits,** later than what the thread had at the click: Slack writes the signs of a text in its own way.

## For another call of this kind

As the note to oneself and the new Jira issue ([new-tickets.md](new-tickets.md)): `createOneCallRunner()` with a plugin folder and a run folder of its own, the call written down before it starts, and a reader for its answer that counts only what names the new thing. A mark is needed before it, as here, and the click is held by a test like `tests/replyCallers.test.ts`.

## How to check it

- `npx vitest run --project node tests/replyCallers.test.ts tests/main/oneCall.test.ts tests/main/replyCall.test.ts tests/main/replyAnswer.test.ts tests/main/replies.test.ts tests/shared/slackReply.test.ts`
- `npx vitest run --project node-spawn tests/main/slackReply.test.ts`: a real process with a stand-in for Claude Code.
- `npx vitest run --project renderer tests/renderer/SlackReply.test.tsx`
- In the preview a text with "lost" gets no answer, and one with "fails" is refused. `?reply=send` has a connector that sends.
- No test shows how the real Claude Code and the real connector behave.
