# Epics as folders: design

Status: **approved on 25 Dec 2026**, with all its picks. Steps 1 and 2 are to be built, step 3 later. Jira's fields come from Atlassian's documents, and one real answer of the connector was looked at for its shape. What was not tried says so.

## What you get

A second way to look at the same list. Today's groups say what needs you. The new view says what belongs together: each epic is a folder, your tasks stand in it, and subtasks stand under their task. One click goes from one view to the other, and the app remembers which one you left.

```
Tickets          [≡][▤]  + New     Tickets       [≡][▤] + New
All  Slack  Jira  Manual           All Slack Jira Manual
◆ 1 needs you   ● 2 waiting        ◆ 1 needs you  ● 2 waiting
v Faster checkout                  > Faster checkout
  5 open, 1 working  SHOP-100        3 more, 1 working, 2 done
  | ● SHOP-231 Save the address      | ◆ SHOP-198 Show the deli…
  |   ○ SHOP-240 Check the postc…    | ○ SHOP-205 Pay with a … ●
  | ◆ SHOP-198 Show the delivery   > Reliable uploads
  > Done 2                           3 open, 1 working  APP-40
> Reliable uploads                 NOT RUNNING 1
  3 open, 1 working  APP-40          ○ TD-4 Write the notes fo…
      one folder open                  220 px, all closed
```

## How it is used

- **Switch:** two small buttons beside "Tickets", "By status" and "In folders". The pills and repo tiles filter both views. With the pill "Jira" you see your epics, and any Jira ticket without one.
- **A closed folder is never quite closed.** A ticket in which Claude asks, or in which somebody waits for your reply, stays in sight under the heading. The heading counts the rest: "3 more, 1 working, 2 done". The key of the epic comes after that, and is what a narrow list cuts off.
- **The line on top** counts all that needs you or waits in this list. A click goes to the next one, also when it stands far below.
- **Order:** the folder with the newest ticket first, and in it the newest ticket first. A row does not move when Claude starts or stops: you find it where you left it.
- **Keyboard:** ↑ and ↓ go over headings and rows. On a heading → opens, ← closes, Enter does either. On a row → opens its card as today, and ← goes to its folder. A heading says its name, its counts and whether it is open.
- **What you open is never hidden:** a ticket from the search, a banner or ⌘⇧N opens its folder.
- **Beside each other:** ⌥click two tasks of a folder, as today. They now stand next to each other in the list.
- **Below 900 px** the strip of tickets stays as it is.

## What stands where

| Case | What happens |
| --- | --- |
| The folder's epic or task is your own ticket | It is the first row in its folder. The heading only opens and closes |
| A subtask | One step in, under its task, if that task is a ticket here and stands in a folder. Else the task is the folder: Jira names only the next level up, not the epic |
| Levels above the epic | Only if the epic is your own ticket: then the level above is the folder, and your tasks stand under the epic. There is never more than one step in. Not tried: that an epic's own parent comes the same way |
| Tasks of the epic that are not yours | Left out. The counts are of your tickets, and the heading's tooltip says so |
| Tickets without an epic, Slack, Teams, by hand | Below the folders, in today's groups |
| A Slack thread that belongs to a Jira ticket | It is part of that ticket already, so its bubble stands in the folder |
| A ticket in To do | In its folder, with its bookmark. If somebody waits in it, it stays in sight too. The whole To do list is in "By status" |
| Done tickets | Behind "Done 2" at the end of their folder. A folder with nothing but done ones goes, and they stand in "Done" at the end of the list |
| Another parent in Jira | The ticket moves with the next sync. It does not glow, and its time stays |
| A parent that you may not see | What Jira then sends is not documented. With a key alone the folder is named by the key, without one the ticket has no folder |
| 200 tasks in one epic | Closed it is one heading, and what needs you. Open it is one long list, measured in the preview first. With a token the app reads at most 200 issues in all, as today |

**Starting a task that is not yours** would mean a session on somebody's issue. Jira would still name them, as the app assigns nothing. It is possible today: "Search all of Jira", then "Make a ticket". Such a ticket has no folder until your Jira list has it.

## Where the parent comes from, and what it costs

Today a Jira ticket knows its key, title, status, address and dates. It knows no parent. Jira calls it `parent`, for subtasks, for tasks in an epic and above. It is there for team-managed and company-managed projects. The older Epic Link still works in saved searches, but Atlassian tells apps to read `parent`.

| | With your API token | Through Claude Code |
| --- | --- | --- |
| What is asked | `parent` as one more field of the same search | the same, and `view: "evidence"`: the connector's own text says that its short view leaves the parent out |
| What comes | key and title, by Atlassian's notice, and maybe the type, which is not needed. Not tried | key and title, seen in one real answer. No type |
| Further calls | none | none, and no further check |
| Cost | nothing | about 30 tokens for each ticket: about 600 for 20 tickets, where a check begins with about 17,000. An estimate from that one answer, which had only two fields. What the longer view adds to the others shows the first real check |

- **The app reads the parent from Jira's own answer,** not from what Claude writes. So Claude writes nothing more, and cannot get it wrong.
- **No level is told by the name of a type,** as an administrator can change it. Who is whose parent is enough.
- **No parent in an answer** takes the ticket out of its folder only when the app saw that it was asked for. Otherwise what was saved stays.
- **The connector from before December** was not tried with this. If it brings no parent, there are no folders, and all else is as today.

## Ways to build it

- **A. A second view of the same list. My pick.** Today's groups stay as they are for whoever wants them. Each view answers one question.
- **B. Folders inside each group.** One epic would be cut into up to eight pieces, with two levels of headings in 220 px. No.
- **C. The epic as a filter,** like the repo tiles. The least work, but you see one epic at a time, and what needs you in another one is out of sight.
- **Not proposed: folders in place of the groups.** Then nothing says at one glance what needs you.

## What must never happen

- **A ticket that needs you is hidden in a closed folder.** So its row stays, whatever is closed: this is a rule of the list and not a sign on the heading. Other news in a closed folder gives its heading the dot and the glow, as "Done" has it today.
- **A ticket in no place, or in two.** Each stands exactly once in each view, also when two tickets name each other as parent.
- **A Jira list that no longer counts as whole.** Tried: with a parent in the answer, today's `createJiraFound()` takes the epic for an issue that Claude left out, and calls the list partial. Then nothing is marked as gone from Jira and nothing opens again. It has to look at the issues of the answer alone.
- **More read than said.** A check may ask for `parent` and nothing else that is new. The README and the app's own sentences on what is read name it.
- **Titles of epics are text of others:** cleaned, shown as text, and in no prompt of a session.

## How it is proven

- Tests with invented trees: every ticket once, no loop, each that needs you in sight with everything closed. Random days of notices run in both views (`tests/renderer/noticesSimulation.test.tsx`).
- Tests of both ways: with a parent, without, a new one, a title missing, not asked for; and the fault above.
- The preview gets epics, and one with 200 tasks: every theme, 220 px, by keyboard alone.
- One real check and one real sync with a token, with your consent: only they show what Jira really sends.

## Size and steps

Middle. Each step can be used by itself:
1. **The parent comes along.** `src/shared/ticket.ts`, `src/shared/watcherTools.ts` (the search in all of Jira shares its list of fields, and must keep its own), `src/main/jira/jiraCloud.ts`, `src/main/watcher/inbox.ts`, `jiraFound.ts`, `slackGuard.ts` and `checkPrompt.ts` there too, `src/renderer/src/watcher/whatIsRead.ts`, the README. Nothing to see yet.
2. **The view.** A new pure file beside `src/renderer/src/tickets/searchTickets.ts` works out the folders. Changed: `TicketList.tsx`, `useRowStop.ts`, the store, and `src/renderer/src/notices/`, which knows only the eight groups today. This is the largest part.
3. **Folders of your own,** for "or something else": "Move to folder" in the menu of a row, into an epic or under a new name, for Slack, Teams and tickets made by hand too. Your choice goes before Jira's.

## What is not in it

Changing a parent in Jira, dragging into a folder, folders by repo (the tiles above the list do that), folders in folders, and a page for the epic. That page would show progress and everybody's tasks. It needs one more search for each epic (`parent = KEY`): free with a token, a paid run without one. So later, and only by a click.

## Open questions

1. Which view does the app open with the first time? **Today's groups.** Nobody finds their list changed.
2. What stays in sight in a closed folder: also "Your turn", when Claude has finished? **No, it is counted on the heading.** Otherwise a folder hardly closes.
3. Tasks of others in the folder, in grey? **No.** They would need a search for each epic, and the list is about your work. The page of the epic is the place for them.
4. Folders of your own at once, or after you have used the view for some days? **After.** You then know whether Slack threads belong in there.
5. May I make the one real check at the end of step 1? **Yes:** no test shows what the connector really sends.
