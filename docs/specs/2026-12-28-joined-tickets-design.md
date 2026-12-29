# Joined tickets: one piece of work, one ticket, one session

Asked for on 28 December 2026: "there is a task in jira, but there is discussion going on in slack, in that case, we need to tie both of them together so that they share the same context … our app can identify similar work items on different platforms and then ask the user in a pop-up … it should reflect in the Ui as well as in the claude chat". What is decided below is the builder's side and can be corrected.

**Why now.** One ticket of Jira and three Slack conversations can be about the same fault and all name the same key, and stand in the list as four. The app joins a thread to a Jira ticket by itself already (`sameWork.ts`), but only one of a channel, that names exactly one key, and that was not started. Two or more were direct messages.

## Approaches
| | What it trades off |
| --- | --- |
| **A. One lead session (chosen)** | One place that writes and has all of the context. What a second session knew comes as a handover, not whole. |
| B. Linked sessions that tell each other | Nothing is paused, good for two repos. Two that write drift apart, it costs more tokens, and a message wakes an idle session without a press of the user's. |
| C. One conversation made of two | Claude Code has no such thing. A tool of others does it by rewriting its files, which risks both. |

B stays as the second choice in the question when both have started. What others found: Cognition (22 April 2026) says that several agents work "when writes stay single-threaded"; Claude Code's pages on agent teams advise one session for work with many dependencies; Linear has one issue with many Slack threads. Nobody measured two sessions on one task against one.

## What the user sees
- **The question,** once for each match, over the window, when the app is in front, no other dialog, tour or question of Claude's is there, and nobody has typed for three seconds:
```
These look like the same work
  SHOP-214  Refunds fail for gift cards            leads
  ☑ SLACK-8   Ann Poe: the refunds …
  ☑ SLACK-10  Bob Loe: customers ask …
Why: both name SHOP-214
          [Keep apart]   [Join]
```
  Escape is "later": then a line under the title says the same, and opens it again. "Keep apart" is remembered for this pair for good. Several matches come as one question, never as a row of them.
- **By hand:** "Join with …" in the menu of a row and in the header, with a search as in "Move to folder".
- **In the list** one row, that of the lead, with a small sign "+2". Its state is that of all: when any of them needs the user or waits, it does. A press on the sign shows the others, each with "Separate".
- **On its page** the header names the others with their tiles, each a link to where it came from. The tab Conversation has all threads, as it has the attached ones today.
- **In Claude's chat** a message of the app, typed and never sent: "SLACK-8 and SLACK-10 belong to this ticket too", with what was written there, quoted and said to be the words of others, as in a first message. When nothing can be typed now the line on the page says "Claude does not know yet" with the button "Tell Claude".
- **"Separate"** brings a ticket back as it was: its session, branch, folder, tags. What Claude has read it knows; the dialog says so.

## Who leads, and what becomes of the sessions
| Started | Leads | The others |
| --- | --- | --- |
| None | the one of Jira, else the oldest | have none; Start gives all texts to the one session |
| One | the one that has the session | nothing to pause |
| Two or more | the user picks; marked is the one with work that is not pushed, else the latest | "Hand over and pause" (first), or "Keep both" |

**Hand over and pause.** The app writes what it knows without Claude, and so for nothing: the ticket's page (why, what, ways, open questions), its branch, its commits and its open files. "Ask it for a handover first" types a request into that session, which the user sends. Then that session is ended as "End session" does, its branch and folder stay, and the lead gets the handover as a draft. Work on two branches is not merged by the app: the draft names the branch, and the user and Claude decide.
**Keep both.** Each stays as it is, both pages name the other, and news of one (a decision on its page, a commit, a new message in Slack) stands as a line on the other with "Tell Claude". Sending by itself, through Claude Code's own messages between sessions, is not in this version.

## How a match is found
By fixed rules over what is saved, never by a model, and without a call: it costs nothing.
- The same Jira key, also in a direct message, and when it is one of several.
- The same pull request, the same id of a public kind (CVE, GHSA), a link to a message that is in the other one's thread.
- What stands in more than five tickets says nothing.
Likeness of words is no reason: tried on a real list, it brought "every", "call" and "again".
What is joined today by itself, a thread of a channel with exactly one key, stays so.

## A direct message is about many things
A ticket of a direct message holds the whole conversation until it is started. Joined, it counts as started: what is there goes along, an answer in one of its threads too, and what is written later in the chat makes a ticket of its own, as today.

## What must stay true
- **Nothing is lost, and all can be undone.** A joined ticket keeps its file, its session, its worktree. It has `joinedTo`, the id of the lead; an older version does not know it and shows both.
- **Nobody who waits is hidden.** A new ask in any of them wakes the lead, also a done one. A lead that is gone or cannot be read frees the others: they are shown.
- **No chain and no ring:** joining with one that is joined means its lead. A lead that joins another one brings its own along.
- **"Mark done" is for all of them,** each noted as today, and Undo or Reopen for all too. The folder of a paused session goes only by the rules of the clean-up, asked for each by itself.
- The app joins nothing without the user's press, tells Claude nothing without it, and sends nothing to Slack or Jira.
- Words of others never decide who leads, and stand in no prompt but quoted.
- Two Jira tickets can be joined; each keeps its own status, and a change goes to the one that was picked.

## What is not in it
Joining by a model's opinion, one conversation made of two, merging branches, joining across two people.

## Steps
1. The data, the list, the page, by hand, "Separate", "Tell Claude", Start with all texts.
2. The matches and the question.
3. Two running sessions: hand over and pause, keep both.
Each with its entry in the guide.
