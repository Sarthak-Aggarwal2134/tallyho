# The search

## What it does

⌘K searches all tickets at once, by key, title, people, channels and every message, and says why each one was found. Enter opens the ticket at that message. At the end of the hits stand "Search all of Slack" and "Search all of Jira": one search there, for a click and never by itself. The page of an epic asks Jira the same way for everybody's tasks under it ([folders.md](folders.md)).

## Files

**In the tickets**

- `src/shared/searchWords.ts`: what somebody types, as words and a filter. `parseSearch()`
- `src/renderer/src/tickets/searchTickets.ts`: which tickets hold the words, in which order, and the sentence below a hit. `searchTickets()`, `whyFound()`, `readyToSearch()`
- `src/renderer/src/search/TicketSearch.tsx`: the field, its list and its keys.
- `src/renderer/src/search/foundStore.ts`: the message that a hit led to, for as long as it glows. `openFound()`

**In all of Slack or Jira**

- `src/main/search/outsideSearch.ts`: whether and how each can be searched, one at a time, beside no check of Slack or Jira, and a ticket from a hit. `createOutsideSearch()`
- `src/main/search/searchCall.ts`: the words that go out, and the one call with each of its fields. `outsideWords()`, `issueKeyIn()`, `slackCall()`, `jiraCall()`, `epicCall()`
- `src/main/search/searchGuard.ts`: what the run may do. `mayRun()`, `createSearchGuard()`
- `src/main/search/claudeSearch.ts`: the run, its prompt, and the tool's answer from its stream. `createClaudeSearch()`
- `src/main/search/slackHits.ts`, `src/main/search/jiraHits.ts`: the hits in an answer. `src/main/search/answers.ts`: whether it speaks of an error.
- `src/main/search/epicTasks.ts`: everybody's tasks under an epic: the pages with a token, and what is read of an answer. `askJira()`, `tasksIn()`
- `src/shared/outsideSearch.ts`: what the window gets, and which ticket a hit is already. `ticketOf()`
- `src/renderer/src/search/outsideStore.ts`, `src/renderer/src/search/OutsidePanel.tsx`: the search as the window shows it, its panel, and the button in the field while that is away.

## How it works

**In the tickets.**

1. A space divides words, quotes hold some together, and `slack:`, `teams:`, `jira:` or `manual:` at the beginning is a filter (there are buttons for the sources that the list has pills for, and for one that was typed). The filter is nowhere but in the field: Tab and the buttons write it there (`sourceSearch()`).
2. A ticket has to hold each word, in any order and place. First come those whose key begins with what was typed, then those with a text that does, then those that hold the words side by side, then the rest; within each the newest first.
3. A ticket is taken apart once (`searchedOf()`) and kept as long as it is the same object. This is done in small pieces before anybody types, since 1,000 tickets with 30 messages each take a fifth of a second. A key then takes a few milliseconds.
4. `whyFound()` picks the message with the most of the words, then the newest, and cuts the sentence with the first of them. It says nothing when the line above has all of them.
5. `openFound()` selects the ticket and notes the message. With tickets beside each other its page opens in their place. The page goes to its first tab, a started ticket opens its folded threads, `SlackArea` scrolls there and holds, and the message glows once.

**In all of Slack or Jira.**

1. `ways()` says for each line how it would be done and what it takes, or why it cannot be. It asks nobody and starts nothing. The line and the panel name the Jira site that is searched, and the line of Slack says that messages of bots and apps are not in it: they stay out, as in the checks.
2. The click names the source and what stands in the field. `outsideWords()` lets only letters, digits and a few marks between them out, in small letters; what has a mark in it is a phrase in quotes. The `https://` of a pasted link is dropped, ’ goes out as ', and `file.ts:42` as the two words `file.ts` and `42`.
3. Jira with a token: the app asks it, `text ~ "words"`, for 20 issues. That field does not cover the key of an issue, so for one key in capitals and nothing else the query is `key = "PAY-482" OR text ~ "…"`. Otherwise a run of Claude Code like the one for a Jira status: no built-in tools, a plugin that holds only the guard, and named as refused the tools that a check was shown and the known writing tools of Slack and Atlassian.
4. The run is ended as soon as the tool's answer is in the stream. What the model says is never read.
5. A hit has an id, and main keeps the hits of the last search in memory. "Make a ticket" names one by its id. A Slack message goes the way of every report (`addFound()` in `src/main/ipc.ts`), an issue the way of a Jira list with this one in it (`applyJiraToStore()`).
6. Where no ticket is made a line says why (`NO_TICKET`): the user's own message, an issue that is done, and each Slack message as long as no check has found out who the user is, since it could be their own.

**Everybody's tasks under an epic** (`askEpic()`).

1. `epicLook()` says what was found last, and how it could be asked now. It asks nobody and starts no program: of Claude Code it takes what is known, however old (`known()` in `src/main/claude/info.ts`); while nobody has looked, nothing speaks against it. Only "Look again" and the question itself look anew. While a question about this very epic runs it waits for the end, so its page never hears that "another" one runs. The site is that of the epic, by the addresses of its tickets (`epicUrl()`), and never that of the most tickets; a token of another site does not count here.
2. The query is `parent = "KEY"`, what changed last first, with the fields of a hit and `assignee`. From the window come the key alone and the way that the button named (`via`): when it is another one by then, nothing is asked. A refusal with `way` has asked nothing, and says how it stands now.
3. With a token the app reads up to 200, page after page, with five requests at most (`askJira()`). Otherwise it is the run of a search, with one call for 50: Claude Code leaves an answer of over 50,000 characters in a file. `hasMore` is true when the last page speaks of more, when it is full and shows no end (`afterThis()` of the checks), when it cannot be read or a later one failed, and when a total is above what was read, whatever else is said. Less than a page without a word of either counts as all. A page that fails leaves what came before it, with the reason (`cutBy`).
4. What was found is kept for each epic until the app closes, beside the hits of the last search. "Make a ticket" gives the new ticket the epic as its parent, so that it stands in this folder at once.

## What must stay true

**In the tickets**

- **Under 30 ms for each key, with 1,000 tickets of 30 messages.** `tests/renderer/searchTickets.test.ts` measures it.
- **A word never goes over the end of a text:** the end of one message and the beginning of the next are no phrase. `tests/renderer/searchTickets.test.ts`
- **A ticket that went into another one leads there,** and is not shown beside it when that one was found by itself. `tests/renderer/searchTickets.test.ts`
- **Texts are other people's.** They are cut into pieces and shown as text; a word that was typed is never a pattern, and an address in a hit from outside is no link. `tests/renderer/searchTickets.test.ts`, `tests/renderer/search.test.tsx`, `tests/renderer/outsideSearch.test.tsx`

**In all of Slack or Jira**

- **To look at the page of an epic starts no program.** `tests/main/epicTasks.test.ts`, "to look starts no program", wired as the app does it.
- **An epic is asked about by the press on its button alone,** with `askForTasks()` as the only caller. A run for it has the query of that key letter for letter, and no search for words can have it (`mayRun()`). `tests/searchCallers.test.ts`, `tests/main/searchGuard.test.ts`, `tests/main/epicTasks.test.ts`
- **Only the user's own click starts one.** Enter without a hit does nothing, an Enter that is held down does nothing, a hit that goes away does not leave its place to a search, and a pointer that rests on the line does not make it what Enter opens. `tests/searchCallers.test.ts`, `tests/renderer/outsideSearch.test.tsx`
- **The guard lets through one call:** that tool, letter for letter, with exactly those fields and values, once, within two minutes. No second page, no lookup of the site, no thread. `tests/main/searchGuard.test.ts`, `tests/main/claudeSearch.test.ts`
- **Slack is read only as far as the user allowed** (`slackScope`), by the settings as they are at the click: without an answer, or with "off", not at all; with "public" through `slack_search_public` alone. An answer that allows less ends a search at once and forgets what was found. `tests/main/outsideSearch.test.ts`
- **What was typed is data.** No colon, quote, backslash or star gets out, so nothing can be a filter of Slack's or end the text in the JQL. A key goes out only when it has passed `ISSUE_KEY_PATTERN`, and `mayRun()` lets no query of another form begin. In the prompt the words stand in the call and nowhere else. `tests/main/searchGuard.test.ts`
- **A run that nobody guarded counts for nothing.** An organisation can turn hooks off, and then nobody asks the guard. Refused by name are then only the tools that a check was shown before, and the known writing tools of Slack and Atlassian (`writingTools()`). Another tool, such as a new writing one or one of another connector, can run once if the user's own rules allow it and no check was shown it yet; and the one tool of the run can be used once with whatever the model gives it. The app stops the run with the first answer and shows nothing of it. `tests/main/claudeSearch.test.ts`
- **"Nothing found" is only what says so.** In Slack an empty result without an error, or the connector's own sentence "No results found."; in Jira, with a token too, an empty list without an error, without a count above 0 and without a sign of more. All else without a hit is "The answer could not be read", with "Try again". `tests/main/outsideHits.test.ts`, `tests/main/outsideSearch.test.ts`
- **A search never runs beside a check of Slack or Jira.** Beside one of Teams it can. `beside()` stands in front of the runner of the checks: one that is due waits, for two minutes at most, and from that moment no other search begins. While a check runs a search is refused. With a Jira token there is no run, so that one goes beside a check. `tests/main/outsideSearch.test.ts`
- **No ticket of the user's own message.** So there is none of any while the app does not know who the user is; main goes by what it knew when it searched. `tests/main/outsideSearch.test.ts`, `tests/renderer/outsideSearch.test.tsx`
- **Nothing is there twice,** and one issue never passes for a whole list: the others would be marked as missing. `tests/main/foundTicket.test.ts`, `tests/main/outsideSearch.test.ts`
- **Nothing of it is saved** but the tickets that the user makes.

## Traps

- `SlackArea` puts itself back on the latest ask whenever its size changes, until somebody scrolls. So a jump has to come after that, and to hold.
- The name of a ticket from Slack is its message, cut by the width of the line. A word far back in it cannot be seen there, so only its first 80 characters count as said.
- Small letters can be longer than the text they came from. So the marks are found in the text itself and not by a place in the small letters.
- A report of a channel thread that mentions nobody makes no ticket. A click does: whoever clicked has read the message. That is the only gate it opens, and nothing tells of the new ticket. It has one message, so a check reads the rest of the thread.
- Atlassian's page says of several words both that they are joined with AND and that OR is the rule. Its example, "contain the words in no particular order", is AND. In capitals they would be operators, so all goes out in small letters.
- Jira refuses the whole query when it has no issue with the key in it. When its answer is that sentence and nothing else (`saysNoSuchKey()`), the panel says that there is no such issue, and that small letters search for it as a word: `SHA-256` has the form of a key too. The connector's sentence was read from the real one on 25 December 2026; the one for a token is from Atlassian's documents.
- What Slack's connector says without a hit was read from the real one on 25 December 2026: a head with the query, then "No results found." (`NONE` in `slackHits.ts`). With other words such a search ends in "The answer could not be read".
- Which Jira site to search the connector wants to know. Without a token the app takes the one of most of the Jira tickets, by their addresses (`issueOf()`).
- In a development run React undoes and makes each effect again. The panel would hand the keyboard on when it has only just come, so that is looked at once more a moment later.

- No real Jira was asked for the tasks under an epic yet. That `parent` finds them in both kinds of project is Atlassian's word. Whether the connector's short view has `assignee` was not looked at. "Nobody has it" needs a `null` in an answer that names who has another task: alone it can stand for a field that was left out, and then nothing is said.
- "It may be gone, or you may not see it" stands only for Jira's sentence about this issue (`saysNoSuchKey()`), for the field `parent` as for `key`: how Jira words it for `parent` is a guess. Any other 400 is told in Jira's own words, cleaned and cut, as that `parent` works everywhere is one of the things nobody has seen.

## How to check it

- `npx vitest run --project renderer tests/renderer/searchTickets.test.ts tests/renderer/search.test.tsx tests/renderer/outsideSearch.test.tsx`
- `npx vitest run --project node tests/shared/searchWords.test.ts tests/shared/outsideSearch.test.ts tests/main/searchGuard.test.ts tests/main/outsideHits.test.ts tests/main/outsideSearch.test.ts tests/main/epicTasks.test.ts tests/main/foundTicket.test.ts tests/searchCallers.test.ts`
- `npx vitest run --project node-spawn tests/main/claudeSearch.test.ts`: a real process, with a stand-in for Claude Code that asks the guard.
- In the preview: ⌘K, two words, Tab, Enter; then the arrows down to "Search all of Slack". There "nothing" finds nothing and "fails" fails.
- No test shows how the real connectors behave. After a change of the call or the prompt one real search is needed, by the user's own click.
