# Why / Impact: a page to read, and a chat that answers

## What it does

The tab tells the user what Claude changed and why, which other ways there were, the ideas behind it, and what it means for others. Beside it stands a chat: a side session that branches off the ticket's main one, reads and answers. This page is about the window. Why it is built so says `docs/specs/2026-12-27-why-sub-session-design.md`.

## Files

- `src/renderer/src/dashboard/WhyImpactTab.tsx`: the tab. Its room (`useRoom()`), the chat beside or below, loading, errors, Refresh, and which view is shown.
- `src/renderer/src/dashboard/why/Overview.tsx`: the page to read. `Ways.tsx`, `Ideas.tsx`, `IdeaPicture.tsx` in that folder: its two lists and the eleven drawings. `PageParts.tsx`: what they share, among it "Ask about this" and the line for a missing part.
- `src/renderer/src/dashboard/why/ByChange.tsx`: the other view, file by file.
- `src/renderer/src/dashboard/AskClaude.tsx`: the button that asks for words that are missing, also in the Graph tab. `src/renderer/src/dashboard/summaryAsk.ts`: the one request behind it.
- `src/renderer/src/dashboard/why/sideStore.ts`: what the window knows of the chats, and the one way to ask (`go()`, behind `ask()` for buttons and `askTyped()` for the field). At its end: what goes along when the chat moves.
- `src/renderer/src/dashboard/why/SidePanel.tsx`: the chat: head, talk, field. `SideTurnView.tsx`: a question with its answer. `SideDear.tsx`: the card before a dear question. `SideCannot.tsx`: why nothing can be asked. `useSideChat.ts`: when it is read. `useHandsOn.ts` and `LeavingButton.tsx`: they hand the keyboard on from what goes by itself. `useStaysInSight.ts`: keeps the chat below the page in its place.
- `src/shared/sideChat.ts`: what both sides know alike. `side` in `src/shared/ipc.ts`: the calls.
- `src/renderer/src/dashboard/why/OverviewMark.tsx`: the mark on "Overview" while the other view is shown. `src/renderer/src/dashboard/openedMark.tsx`: the mark itself, which the Graph tab has too.
- `src/renderer/src/styles/why.css`, `src/renderer/src/styles/talk.css`.
- `src/renderer/src/preview/demoWhy.ts`, `src/renderer/src/preview/demoSide.ts`: the preview's words and its chat, with a scene for every state.

## How it works

1. `useSummary()` reads what Claude wrote. `what` is the headline, `why` the lead; `impact`, `sideEffects` and `architecture` stand under "What it means for others". The files and details of all five stay on the page.
2. `ways` and `ideas` have three states each. Absent: a line says what belongs there, with `AskClaude()`. Empty: Claude named none. Filled: the list, with a note when code was edited after `waysAt` or `ideasAt` (`listAges()`).
3. The chat is read when the tab opens, and again when the main session begins, ends or has another turn. `onChanged` brings a whole chat, `onWords` the answer so far. All of it lies in the store by ticket, with the question that is being written.
4. The field, the buttons and "Ask about this" all go through `go()`. It refuses an empty or too long question and a second one at a time. Then it reads the chat once more, as time and another model change what a question costs, and holds a dear one on a card until the user says yes (`sendHeld()`).
5. The field is empty from the press on, so what is written next is another question. Until main has taken the first one, it stands in the talk as "Getting ready". Not asked after all, it goes back into the field, before what was written since. A button's question goes back nowhere.
6. The room is measured on the page, not the window: from `BESIDE_FROM` on the chat stands beside it and both scroll by themselves, else it is below in the page's own scroll. A low page, as over an open terminal, gets a shorter head.
7. **Whoever has "Change by change" open** sees a mark on "Overview" while Claude has written ways or ideas that were not opened there yet, and once for all tickets for the page with its chat. `td.overviewsOpened` keeps by their words which ones were on screen in the overview, so the same ones sent again are nothing new.
8. A file that `why` and `what` both name has one chip at the top: `FileChips()` shows each file and line once, by where it opens.

9. **In a window of its own** the same `SidePanel()` stands in another page ([windows.md](windows.md), 19 to 21). `SideOut.tsx` stands in its place here meanwhile, also when the chat was closed, and "Ask about this" goes to that window (`askInItsWindow()`). With the whole ticket in its own window the tab is there, chat and all, and can still have the chat in a third one beside it.

## What must stay true

- **Nothing is asked without a press.** Opening the page only reads. `tests/renderer/sideStore.test.ts`, `tests/renderer/sidePanel.test.tsx`, "what it knows".
- **No way of asking goes past the question about a dear one,** also after "Bring it up to date", on a page that stood open for hours, and when the look before it fails. When nobody knows how much there is to read and no side session is there, it counts as dear. It names tokens, never money. `tests/renderer/sideStore.test.ts`, "a dear question"; `tests/renderer/sidePanel.test.tsx`, "a dear first question".
- **A press that was meant for something else spends nothing.** The card comes by itself, under a pointer or a key that was on its way elsewhere. It takes no press that began before it stood there for half a second, no second click of a double click and no key that repeats, and another question on it begins anew. Its buttons and the number of tokens are in sight on the lowest page. `tests/renderer/sidePanel.test.tsx`, "a dear first question".
- **Nothing that he typed is lost or goes twice.** Refused, held, "Not now", or another question on the card: his words are in the field again. `tests/renderer/sideStore.test.ts`, "a question".
- **The page claims nothing that Claude did not say.** Without a way marked as taken, none is; with the taken one alone, or an empty list, "Claude named no other real way", which can also mean that the change was undone. The taken way says "Taken" and nothing about when it was thought of, as a session that is asked later marks all of them "afterwards". `tests/renderer/WhyImpactTab.test.tsx`, "the ways to solve it".
- **The main session "goes on by itself" only while its status says that it works,** not whenever its process is there.
- **No state by colour alone:** taken, weighed and thought of afterwards stand there in words, and the last has a dashed road.
- **One request, told once.** Whoever asked, what became of it stands at the top, or in the first part that misses something; the others point there. `tests/renderer/WhyImpactTab.test.tsx`, "a part that Claude has not written"; `tests/renderer/storyEntrance.test.tsx`.
- **The chat is there whatever became of the summary:** while it is read, when that failed, and without one. `tests/renderer/WhyImpactTab.test.tsx`, "WhyImpactTab without a summary".
- **An answer is text:** paragraphs, lists, bold and code through `PlanText()`, no HTML and no link. Of a block of code the language is left out, which a plan shows. `tests/renderer/sidePanel.test.tsx`, "an answer".
- **Who has scrolled up stays there,** and an answer that ends moves nothing: what it is doing stands in the room that the buttons take then (`.talk-slot`). `tests/renderer/sidePanel.test.tsx`, "where the reader is in it".
- **What opens under a press comes into sight,** as the card of "Hand this to the main session" and the reason why its words did not go. The keyboard stays, and who has scrolled away from the button meanwhile is not moved. `tests/renderer/sidePanel.test.tsx`, "its card opens below the edge of the talk".
- **The words that the chat's own window hands over are in sight with their buttons,** also on a page of one line over an open terminal: the rest of that place goes then (`.talk-out.is-led`). Measured in the preview at 960x620, 1280x640, 1280x800 and 700x700.
- **The mark means one thing in both tabs:** something here was not opened yet. Same dot, same words for a screen reader. `tests/renderer/Dashboard.test.tsx`.
- **The chat below the page stays in sight under his hands** when something above it grows, unless he has scrolled away or reads the page. `tests/renderer/sidePanel.test.tsx`, "its room".
- **The keyboard is never lost.** A button that goes with its press hands it to the field; closing the chat, to the button that opens it. What goes by itself hands it on too, and never to a button that starts something. `tests/renderer/sidePanel.test.tsx`, "what goes by itself". "Ask about this" beside the page leaves it where he reads.
- **A screen reader hears the finished answer once,** never its single words, nor what was said before.
- **Why nothing can be asked is said as it is.** Main has one word for "not there" and "gave no version", so the window looks at what it knows of Claude Code. "Look again" has Claude Code asked anew before the chat is read, as main keeps its version for a minute, and says when it is still so. `tests/renderer/sidePanel.test.tsx`, "when nothing can be asked".
- **Words of the main session's draft are shown before they go,** and he sends them there himself. That they wait in its prompt is said only until his next prompt there or the end of that session. `tests/renderer/sidePanel.test.tsx`, "what the main session could be told".
- **It claims no more than "Claude changes no file here".** The tools can only read, but the user's own hooks run there as in every session.
- **Every word reads at 4.5:1 in every theme.** `tests/themeContrast.test.ts`, "Why / Impact and its chat".

## Traps

- **Main looks at no cost in `side.ask()`.** The card is that of the window in which the question stands: a new way of asking that does not go through `go()` spends without a word. That is why main only hands on a press on "Ask about this", and never asks it.
- **`.x { display: grid }` beats `hidden`.** Each such rule needs its `[hidden]` one.
- **The browser tells of scrolling only with the next frame.** Words that come before that would pull the reader back, so the talk also compares where it left the scroll.
- **`.side` and `.side-*` belong to the list at the left.** The chat's classes begin with `talk`.
- **The wider page:** with the chat beside it the tab may be up to 1,480 px, and the header keeps its 1,100, so nothing in it moves from tab to tab.

## How to check it

- `npx vitest run --project renderer tests/renderer/WhyImpactTab.test.tsx tests/renderer/sidePanel.test.tsx tests/renderer/sideStore.test.ts tests/renderer/storyEntrance.test.tsx`
- `/preview.html?why=old` (his summaries from before), `none`, `alone`, `unmarked`, `late`, `kinds`, `long`; `?side=dear`, `behind`, `waits`, `fails`, `refuses`, `long`, `no-folder`, `no-claude`, `old-claude`, `unreadable`.
- Look at 1280 and 1700 px, with the terminal open, side by side, and at 420 px, dark and light.
