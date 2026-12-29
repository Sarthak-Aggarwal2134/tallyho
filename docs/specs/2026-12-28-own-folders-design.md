# Your own folders, and a page for a folder

Asked for on 25 December 2026 ("for jira, an epic can be a folder … or something else") and put first on 28 December. It is step 3 of `2026-12-25-epics-as-folders-design.md`, which left two things for later: folders that no epic makes, and a page for an epic. What stands there holds here too. What is decided below is the builder's side and can be corrected.

**Why now.** Many open tickets can be Slack threads, from a score of conversations. None of them has an epic, so in folders they all lie below, in one long list.

## Folders of your own
- **"Move to folder" in the menu of a row** (a right click, or the key for the menu), for every ticket. It opens a small list with a field: your folders, the epics that are here, and "New folder" with what you typed. Enter takes the first. A ticket that was moved by hand has "Take out of <folder>" there too, and goes back to where it belongs by itself.
- **By drag:** a row on a folder's heading. Escape, or anywhere else, does nothing.
- **A whole conversation at once.** For a ticket from Slack or Teams the list has a tick: "All of #payments, also what comes later", or "All with Ivo Brandt …" for a direct message. So nobody moves thirty threads by hand, and new ones come into the right place.
- **What goes first:** your choice for one ticket, then the conversation that belongs to a folder, then Jira's epic. A Slack thread that is part of a Jira ticket stays with it.
- **A heading of yours** looks like that of an epic, without a key. Its menu has "Rename", "Open its page" and "Delete folder". Deleting asks nothing, moves the tickets back to where they belong by themselves, and can be undone for as long as the line about it stands. No ticket is deleted with a folder, ever.
- **A folder that you made stays,** also when it is empty ("Empty"), or has only done tickets. An epic's goes as today.
- **The offer to see folders** comes for these too: whoever makes the first one is taken to the view with folders.
- **"New ticket"** begins in a folder when it is opened from its page or its heading's menu.

## A page for a folder
Opened from the heading's menu, by a small button on the heading, and by ⌘Enter on it. It stands where a ticket's page stands, for an epic and for a folder of yours alike.
- **At the top:** its name, for an epic its key and the way to Jira, and one line of what is going on: "2 need you, 1 working, 3 waiting for you, 4 done".
- **Your tickets in it,** those that need you first: the status, the title, one sentence of what was done last (the ticket's summary), its tests as the small ring of the tab Testing, the time. A click opens the ticket. "Open beside each other" puts the marked ones into columns, as many as fit.
- **For an epic: "Everybody's tasks".** A button, never by itself: it asks Jira once for what is under the epic. With a token that is free, and through Claude Code it uses some of the limit, and the button says which. What comes is a list with key, title, status and who has it, and the time of the look. "Make a ticket" stands at each that is not here, as in the search. It is kept until the app is closed.
- **Nothing here runs git, starts Claude, or reads the web** without a press.

## What must stay true
- Each ticket stands exactly once in each view. A ticket that needs the user is never hidden in a closed folder.
- Names of folders are the user's; titles of epics and names of conversations are text of others: shown as text, and in no prompt.
- **Nothing of it is lost by an older or a newer version:** the folders have a file of their own, a ticket keeps its choice, a file that cannot be read is never replaced, and a choice for a folder that is not there any more counts as none.
- A check, a sync and a merge of two tickets keep the choice.
- By status nothing changes.

## What is not in it
Folders in folders, colours, sharing, folders on the phone, changing an epic in Jira, and rules by words.

## Steps
1. The data and the list: folders, moving, the tick, the heading's menu, drag.
2. The page, with "Everybody's tasks".
