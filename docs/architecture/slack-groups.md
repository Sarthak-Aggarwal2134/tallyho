# The user's Slack groups

## What it does

A message in Slack can tag a group in place of a person. Slack's connector tells neither which groups somebody is in nor what they are called. So the app finds the groups that are tagged, shows what was written with each, and asks the user which are theirs. Threads that tag one of them, and not the user, stand in "To your Slack groups".

## Files

- `src/shared/groupCandidates.ts`: which groups are asked about, and in which order (`groupCandidates()`), from what was found and what the tickets have (`tagsInTickets()`). Pure.
- `src/shared/slackGroups.ts`: which rows stand in the section and for how long (`isToGroup()`, `groupsAsked()`), what a group is called (`groupName()`), and the marks on tickets that are there (`withGroups()`).
- `src/shared/slackTags.ts`: the two forms of a tag.
- `src/main/watcher/slackGroupFinds.ts` (`createGroupDesk()`): what was found, what the user has said, and what the next check does for it. Its file is `slack-groups.json` in the data folder. `src/main/watcher/slackGroupIpc.ts`: for the app's own window alone.
- `src/renderer/src/slackGroups/groupStore.ts`: what the window knows, and the words of the line (`lineWords()`). `GroupLine.tsx`: the line in the list. `GroupQuestion.tsx`: the question.

## How it works

1. **Candidates** come from the messages that the tickets have, for nothing, and from one look through Slack. What an app wrote does not count, nor does a direct message. A group that the user has answered for is none.
2. **The order:** first a group of a link that the user gave, then by the threads that the user wrote in, then by the channels where they write, then by how often it was tagged.
3. **The line in the list** counts those that were tagged where the user writes. One that was tagged elsewhere is told of only until the user has answered once, as a big company has many. The line stands below "Waiting on your reply" and the section, and comes only while the pointer is not over the list, as it moves the rows below.
4. **The question** opens by a press alone. It has six groups at first, each with how often and where it was tagged and two messages. "Save" answers for all that were shown: what is not ticked is not the user's, and is not asked about again. What was not shown stays unanswered. While it is open nothing in it changes.
5. **The answer** goes into the settings (`teamHandles` has the ids, `groupNames` the names), whoever changes them, and from there onto the tickets that are there: their rows are in the section at once. A group that is taken out counts as answered with no.

6. **A new message to a group** gives its row the dot and nothing else: no banner, sound, glow or badge, and no word for a screen reader (`onGroupAsk()` in `alertService.ts`, `quiet` on a notice, which `receive()` in `noticeStore.ts` puts nowhere but among the dots). The dot goes when the row leaves the section.

7. **The look through Slack** goes along with the first four checks that read up to now and can fetch by calls alone (`forCheck()`), once Slack may be read. It is a search for each beginning of an id (`ID_BEGINS`), as Slack finds one group by its bare id and several by three characters and a `*`, and two of them go with one check (`PARTS_A_CHECK`): all at once made a request of more than 100,000 tokens, which costs five times as much a token, and the whole check $0.32 in place of $0.008 (tried on 29 December 2026). The line in the list waits until all are done. When it brings no whole answer, or Slack refuses a part of it, it is made twice more, and then only for "Look again" in Settings, which also asks about the groups that were answered with no: one can join a group later. A link that the user gives has its thread read by the next check, once, and is given up after three tries, or each check would make a run more for it. Where only public channels may be read the app takes no such link, as the guard lets through no thread that no search has found: a group is added by its id there. None of it holds up the window: an error of Slack or an answer that cannot be read ends it, and none of it is a report (`tags()` in `slackCourier.ts`). The first search of a group that was just named (`newGroups`) goes three days back. A check of the old way, where Claude copies, does none of this: the question then has what the tickets have.
8. **Whether somebody has answered** a message to a group is known when a check brings it anyway. Beside that a check that has no other thread to read looks into two threads a day at most (`rowsToRead()`, `READS_A_DAY`): those not looked at for longest, each once in six hours, none that is younger than an hour. Such a check goes on for one round more, and ends with the last answer, so what stands in the threads is never sent to the model. Not where only public channels may be read.

## What must stay true

- **Nobody is asked by a dialog that opens by itself.** `tests/renderer/slackGroupQuestion.test.tsx`
- **Only what was shown is answered.** `tests/renderer/slackGroupQuestion.test.tsx`
- **A tag of a group never makes a ticket wait,** and only a dot tells of it. `tests/shared/slackGroups.test.ts`, `tests/main/groupTags.test.ts`, `tests/renderer/groupDot.test.tsx`
- **A file that cannot be read is never written over,** and then Slack is not looked through: that would be done at every start. `tests/main/slackGroupFinds.test.ts`

- **Slack is looked through once,** and never again by itself, after a start of the app neither. `tests/main/slackGroupFinds.test.ts`
- **A user with two groups and five tags a day pays for two threads more a day at most, and for no search more** than one for each group in each check. In ten days of that test the section held 11 rows in place of 13 for it; with six threads a day it would be 6. `tests/main/groupReads.test.ts`

## Traps

- The user of a group is not known to the app, so a group with a name still says nothing of who is in it.
- A tag can have the name behind the id (`<!subteam^S0EXAMPLE1|@shop-devs>`). Slack leaves it out mostly. Where it is there it stands in the field of the question.
- Up to 29 December 2026 a group in the settings counted as the user. What was marked so in an old ticket goes on waiting until it is answered or done: a mark that somebody asks the user is not taken back.

## How to check it

- `npx vitest run --project node tests/shared/groupCandidates.test.ts tests/shared/slackGroups.test.ts tests/main/slackGroupFinds.test.ts tests/main/groupReads.test.ts tests/main/groupTags.test.ts`
- `npx vitest run --project renderer tests/renderer/slackGroupQuestion.test.tsx tests/renderer/slackGroupRows.test.tsx`
- No test shows how the real Claude Code takes the new lines of the prompt: the look, and "Only if none of these is there to read". One real check is needed.
- In the preview: `?groups=ask`, where no group is named yet, and `?groups=1`, where one is.
