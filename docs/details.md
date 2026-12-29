# Details

What you look up once. The [README](../README.md) has the rest.

## Views of a tab

- **Agents:** Flow (the diagram), Tree, or Timeline (one lane per helper, with a tick for each tool call).
- **Graph:** Board, or Story. "Every function" beside them leads to the drawing of the functions, with three layouts of its own: Folders, Left to right, or Rings.
- **Changes:** Two columns, the lines as they were beside as they are, or One column.
- **Why / Impact:** Overview, or Change by change (file by file). A dot on Overview says that something there was not opened yet, as on Story in the Graph tab.

Until you start it, the first tab of a Slack ticket, or of a Jira ticket with a thread, is called "Conversation".

## What a change does, before and now

- The Graph tab opens on "Board", and folds an open terminal while you read it, as Why / Impact does. ⌘J opens it. The board fits on the screen and does not scroll. In a narrow window its boxes stand below each other, and there it does.
- Claude draws it when you press "Draw the board", and only then: it uses some of your Claude limit. Its tools only read, and your own hooks and plugins run as in every session. Meanwhile the page says what Claude reads, and "Stop" ends it. "See an example" shows an invented board, which says "Example" all the time.
- "What changed" tells one example that happens. The start is the same. "Before" and "Now" say what the change does with it, and at the end of each stands what somebody gets. One colour marks what changed. Green and red say how it ends, always with a sign and in words.
- The line below the headline has what the app knows itself: the pull request, its checks, the new tests, files and lines. "Look again" asks GitHub, and nothing else does. What Claude says is marked as Claude's.
- Below the lanes stand the way through the code, what goes in and out, the files and the tests, and what can go wrong. What has no room is a heading with a number, and a click on it opens it. A larger window shows more, and where a lane has room the words at its ends are larger.
- A click on a box shows the code behind it: the steps in the order in which they run, how far the example came at each, before and now, and the lines that came and went, from git. The arrows up and down walk along the steps, and Escape closes it. A step in a library says so and has the version that is installed. Above a terminal the board opens in its own window for this, at the same box.
- "How it connects" has who calls the part that changed, what it calls, and on each arrow what goes there, with the old value crossed out. A click on a line opens all of it: before and now, what happens when it goes wrong, and where it stands in the code. "Values made up" says that Claude made up an example.
- "All cases" has what is different now, what can go wrong now, and what is as before, with what follows from it and whether a test covers it. A click tells a case like the first view.
- A click on a place in the code opens it in your editor.
- "Play" lights up the parts of a view one after the other. With reduced motion there is no such button, as all of it stands there anyway.
- A pinch makes the board larger, up to twice its size. Then you can move it with two fingers, or by a drag on the empty ground. ⌘+, ⌘− and ⌘0 are meant to do the same while the keyboard is in the board. Should they make the whole window larger, the pinch still works. "Fit" or Escape brings it back.
- "Copy as picture" puts what you see of the board on the clipboard, with the ticket's key, its title and the day of the drawing below it. When the code has changed since, that stands there too. The buttons and what the app says to you are not on it.
- A change that touches several parts has a tab for each, three at most. For a change that nobody would notice there is no board but one sentence that says so.
- When the code has changed since, a line says so and offers "Draw it again". The old board stays until the new one is there, and longer while you read a box, a case or the card of a line. A board from an older version has no example: "Draw it again" gives one.

## What a change does

- "Story" in the Graph tab plays a situation as it was before and as it is now, and then goes on to the places that feel it. It plays once by itself, as soon as its scene is in view, then rests as a finished picture. Scrolled away it waits, and the page goes along to the places until you scroll. "Play again", a situation or one of its parts plays it once more.
- Claude tells the story, and the app cannot check a step of it. With reduced motion you see the finished picture at once.
- Each place says "Changes", "Safe" or "Not clear yet", and how Claude knows. "Not clear yet" comes first.
- "The code behind it" has every file of the ticket from git, also those Claude did not describe. A file that Claude edits says so and glows.
- "Found in the code, not checked" comes from the app's own reading of the code: files that rely directly on the change and that Claude did not name, by folder, with tests apart. "May be affected" are files that use a class or a file of which another part changed. Where it cannot read a file or cannot place what changed in it, the tab says so. It reads TypeScript, JavaScript, Python, Go, Java, C#, Rust, Ruby, PHP, C, C++, shell, PowerShell, Terraform, YAML, Helm charts and Bazel, and brings itself up to date.
- "Every function" is the drawing of the functions, with its depth and its layouts. While the board or this drawing is shown, a dot on "Story" says that there is a story you have not opened.

## A change without a story

- Where Claude has not told the story of a change, "Story" says so, shows the rest, and has the button "Ask Claude for the story". It types a request into the terminal, and you send it with Enter. The terminal opens below or beside the page. In Flip and in a narrow window the page stays, with what it says about the request, and "Go to the terminal" takes you there.
- When no session runs, the button is "Resume and ask Claude". It resumes as "Resume" does, and types the request after that. If the Resume fails, the reason stands in the terminal's place and nothing is typed later: press the button again. If Claude Code had kept no conversation, a new one begins, nothing is typed but the ticket's text, and the page says so.
- A ticket that never started, that changed no file, or that works without a copy of the repo has no such button.
- "See an example" plays an invented story in the same film. It says "Example" all the time, is saved nowhere, has nothing to do with your ticket, and goes with "Close" or when Claude has told the real one.
- After that the page says what became of the request. "Ask again" types it once more, for when it is not in the terminal any more. "Claude is working" stands there only once you have sent the request itself. Sent while Claude works on something else, it can be asked for again after that turn.
- While Claude waits for your answer nothing is typed, and the page says so: answer in the terminal first. A request that waited already when the question came is typed after your answer, or given up after 30 seconds with a notice.
- "Refresh" in Why / Impact types the same request: it asks for the places, the story, the other ways and the ideas behind the change too. It is one request: while it stands, neither of the two types it again.

## Why / Impact

- At the top stands what is different now, and why it was needed. "Show the full reasoning" unfolds the rest of it.
- **The ways to solve it:** the one that Claude took and up to five others, as roads from the same problem. One is open at a time, with what spoke for it, why not, and when it would be the right one.
- "Weighed while working" means that Claude considered it before it decided. "Thought of afterwards" means that it played no part in the decision; its road is dashed.
- **What helps to know:** the ideas behind the change, each in two sentences. "Go one step deeper" says more. The drawing shows the kind of idea, not your code.
- A summary from before this version has no ways and no ideas. In their place stands "Ask Claude for it": the same request as "Refresh" and as the button in the Graph tab.
- All of it is Claude's word. What is older than the last edit of the code says so.

## Asking about a change

- The chat beside Why / Impact is a side session of its own. Your first question branches it off the ticket's main session, so it knows what Claude did there. The main one goes on undisturbed.
- Claude reads and searches there, and changes no file. Nothing is asked, and nothing is spent, without your press.
- "Ask about this" at a part of the page asks a question that fits that part at once. When you have begun to write, or while an answer comes, it only notes what your own question is about.
- Enter sends, Shift+Enter begins a new line. One question goes at a time, and "Stop" ends the answer. A question that you have not sent stays in the field when you open another tab.
- "Hand this to the main session" shows the words first and then types them into the main session's prompt. You press Enter there.
- It knows the main session up to the time that it names. When that one went on, "Bring it up to date" lets the next question branch off anew.
- After a long pause, or with another model, the next question can have to read the whole main session again. When that is 100,000 tokens or more, the chat says how many and asks first. It asks too when it cannot see how much it is. Resume costs the same.
- Where the page has less than about 900 px for itself, the chat stands below it, and "Ask about this change" leads there. Closed, it stays closed until you press that button.
- Without a conversation in the main session, without the ticket's folder, or with a Claude Code that is missing or too old, it says so and what to do. What was said before can still be read. When the file with it cannot be read, that is said, nothing can be asked, and the file is kept as it is.
- The chat beside Why / Impact has three tools, and a fourth that asks the code index about the folder of the ticket. They can only read. The hooks of your own settings and of the repo run in it as in every session of Claude Code, because some of them guard files: one that writes something writes here too.
- It can read whatever Claude Code may read on this Mac, not only the ticket's folder.

## Changes, line by line

- The Changes tab has every line that the ticket changed since its branch began, also what is not committed yet: the same files and counts as the Graph tab. It folds an open terminal while you read, as Graph does; ⌘J opens it.
- The files stand on the left. A file opens at a press, and only then are its lines read. "Show 29 lines" unfolds what stands between two parts.
- Keys: N and P go to the next change and the one before, ] and [ to the next file and the one before, V ticks "Viewed", and the arrows go from line to line.
- Press the number of a line, or drag over several, to write a comment there. By keyboard: Enter or C on the line, Shift and the arrows for more lines, ⌘Enter when it is done. Each letter is saved.
- "Put them into Claude's terminal" types all open comments there as one draft, with their files, lines and the words of these lines. You send it with Enter. When no session runs, the button is "Resume and ask Claude". While Claude waits for your answer nothing is typed, and the tab says so.
- A comment goes along when its lines move. When they were changed, or when the app cannot tell which of several lines it was, it stays above the file, says "The lines have changed", and shows what they were. When its file has another name now, it is there. When the file is no longer among the changes, it stands above the files under "On lines that are no longer here", to read, copy, give to Claude or remove.
- The tick holds for the lines you saw. When the file is changed after that, it is gone, and a ring says so in the list. A commit alone does not take it away.
- A renamed file is in the list twice, as new and as deleted, and its lines are those that really differ. A picture says what it is and how large.
- A file with more than 3,000 changed lines, or with a very long line, is shown when you ask for it. Very large ones open in your editor only.
- Characters that nobody can see, such as those that turn text around, stand there as a sign with their number.
- Where there is no room for two columns, the lines stand in one.

## What people get

- "Show what people get", above the files of a change, has a Claude of its own follow about twelve situations through the code: somebody does one thing, and this is kept, sent back and shown. Nothing is run. It takes about two minutes, uses some of your Claude limit, and starts only when you press. You can go on working, and Stop ends it.
- **It misses more than it finds.** Tried on real bugs that could have been seen in the code beforehand, it named 6 of 15, and many others cannot be seen in the code at all. What it says is mostly true: of 60 rows that were looked up 57 were, and 3 in part. So open a row's place in the code before you act on it. Twelve situations say nothing about the ones nobody followed, so nothing here ever says that all is well.
- "True of" says where a row holds: the service, whoever calls it; a page of your product; or only a page for tests. The app asks once whether a page is the one your users see. Your answer counts for every ticket of that repo, and you can take it back at the row.
- Three rows stand there at first. Press a row for its places in the code, the reason, and what was not read.
- "This is right", "Not so" and "Not clear" are notes for you. They cost nothing and go nowhere.
- "Tell Claude" puts the row into the ticket's terminal as a draft. Write behind it what you want instead, and send it with Enter.
- After a change the app says how many situations were read from files that changed. "Look again at these 3" follows only those, and those that you told Claude about, and shows what it was then and what it is now. "Look at all 12 again" costs more. A row that nobody looked at again says "before the last change": it can be old, also when none of its files has changed.
- "Make a new list" follows new situations. The old list stays below it, with your marks. Documents and lock files are left out, and what had no room is named.

## One line under the title

- What a ticket has to tell you stands under its title, in one place: a plan that waits, a file that another ticket changes too, a session to close elsewhere, another port, Claude's shortened memory, a note in Slack. The most urgent stands there whole, and "2 more" opens the others.
- What failed, or may have, comes first, right behind a question about an issue in Jira. When it is behind another line, "2 more, one needs a look" says so.
- The cross puts a line away. When another line comes to its place, no press counts there for half a second: it was meant for the one before.

## Two tickets in one file

- When two open tickets of one repo change the same file, each in a worktree of its own, both say so: "SHOP-198 also changes `src/cart/total.ts`, on the same lines." The line stands under the ticket's title. The file has a sign in the Changes tab, and both tickets have one in the list.
- "On the same lines" means that git could not put the two changes together by itself. "On other lines" means that it could. Where the app cannot tell, it says only that both change the file: for a picture, a file that is new in both, other line ends than git has, or in a very large repo.
- "Open it beside" shows the other ticket next to this one. "and 2 more files" opens the list.
- The cross puts the line away. It comes back for another file, for another ticket, or when "other lines" have become "the same lines". The signs stay.
- The app looks after a turn, when you have opened a ticket and when you start one. What is not committed counts too. It only reads: it merges nothing, writes nothing into your repo, and tells Claude nothing.
- Files that go through a program of git, as with Git LFS, count once both tickets have committed them.

## Reviewing a pull request

- "Pull request" at the right of the tabs shows the pull request of the ticket's branch, or any other by its link or number: its files, its lines, what it says of itself. A ticket that names one and has no changes of its own opens with it. It is read with `gh`, GitHub's own program, which has to be installed and signed in (`brew install gh`, `gh auth login`); nothing is checked out or run.
- A GitHub server of your company works like github.com once `gh` is signed in there (`gh auth login --hostname <host>`). The app asks `gh` for that and sees no token. A link to any other server is not asked for anything, and by itself the app reads only where `gh` is signed in. The name of such a pull request says its server, also in the window for your review.
- "Send your review…" shows all that would go to GitHub: the text above, each comment with its line, and whether it is a comment, an approval or a request for changes. One press sends one review, and nothing goes there in any other way. When the pull request has changed since you read it, the app says so and sends nothing. When nobody can tell whether it arrived, it says that too, and waits until you have looked.

## Testing

- The app runs no test. It sees the checks that Claude Code runs (types, lint, format, build and tests), looks at the code before and after each, and says what came of it. Without a plan it lists what was tested, once each by its short command, such as `pytest tests/unit/test_a.py`, with what is known of the last run. It never says "Tested" then. A press shows all runs of it, each with its whole command: three lines at first, then all of it, and "Copy".
- Claude writes the plan: one step for each check, and steps "By hand" that only a person can do. "I checked it" ticks one of those. A tick is never green, as green stands for what the app saw.
- **Passed** means: this very command ran whole in the ticket's folder, ended without an error, ran at least one test if it is a test, and the code was the same before, after and now. After any edit it is "Out of date".
- **"Cannot tell"** has its reason beside it. The most common ones: a pipe, `|| true` or `;` in the line or in its script in `package.json`, a run in the background, two test commands in one line, a program that the app does not know, and a folder that git ignores. A command that never began, as there is no such command or script, is no failure either. What such a run printed is said all the same, and is no green: "What was left of its output says 18 passed. A failure can have been cut away. How it ended was hidden by "| tail"." A failure that it printed stays there until the same has passed.
- **Each folder is one of its own:** what failed in `web` is not made good by a pass at the root. Where the app cannot tell in which folder a test ran, it says so.
- **Runs from before the app kept results** say nothing, and never will. They are one line, "11 runs from before the app kept results, the last on 25 Dec", which opens to the list. A ticket that has nothing else says "No result recorded".
- **"Failed outside the plan"** names a run that failed on the code of now, or was the last run of the tests, and that no step answers for. Until it passes the ticket is "Failing". A step that failed and that Claude took out of the plan stays as a line too.
- Without a plan, "Ask Claude for a test plan" types a request for one, in which each test is a command of its own, so that the app can see how it ends. While no session runs, resume it first.
- "Ask Claude to run what is left" types a request into the terminal, and you send it with Enter. While Claude waits for your answer it types nothing, and says so.
- **"Partly tested"** means that some tests passed on the code as it is now. Where only types, lint or a build passed, it says "Not tested", and where tests passed on earlier code alone, "Out of date".
- With tickets beside each other, the header of a column says how its tests stand, and counts tests alone. A press opens the page there.
- **It does not say** that the plan is enough, that the tests are good, or what CI says. It does not see files that git ignores, tests that you run in another terminal, or what a config file or a Makefile does.
- Of an output the app keeps only the numbers. It needs Claude Code 2.1.352 or newer: with an older one nothing shows as passed.

## What the app saw

- Once a turn of Claude is over and the ticket has a change, a line at the top of Why / Impact and of Testing says how the work stands: "Tests passed on this code · 3 files not committed · 2 commits not pushed, by the last fetch". When you have read the pull request of the ticket's branch in the Changes tab, it says how that stood and when you read it.
- Each part is what the app saw itself. Only tests that it saw pass are green, and only while no later run failed or was unclear, unless that one ran on other code. "Some tests passed" stands there when others failed and have not passed since: a run with another config, of another package or of another file is not made good by this one. When it saw none, it says that, and when no result was recorded, or it cannot tell, that too: "1 file that the app cannot tell" goes through a program of git, as with Git LFS, or lies in a repository inside this one. A rebase or a merge that is half done is named.
- Claude can say how its work stands: whether the tests passed, and whether all is committed and pushed. Where that and what the app saw differ, both stand there: "Claude says the tests passed. The app saw none on this code." Where they agree, nothing more is said. The app does not say who is right.
- What Claude said counts only for the code that it said it of. Once a file, a commit or a push has changed that, it is compared with nothing.
- "Pushed" counts the ticket's own commits, on the server that its branch is pushed to, and goes by what this Mac knows since its last fetch. The app fetches nothing. Where this Mac cannot know, as in a clone of one branch, nothing is said of it.
- In your main folder, and in a folder without a repo, the line is not there: nobody can say what of the changes is the ticket's. In a worktree of your own it is.
- The status of the ticket, its alerts and "Mark done" do not depend on it. Without "Let Claude write the test plan and findings" in Settings, the line has the facts alone.

## Exploration

- On the left is what Claude says it found out: confirmed, likely, unsure or ruled out, with the file. All of it is Claude's word. "Not seen open" stands with a file that the app saw no tool open.
- On the right is what the app saw: files opened, commands that searched, web pages, and what each helper reported.
- Settings has a switch that lets Claude write its plan and findings, on at first. It costs a little more of your usage, by an estimate about 0.10 dollars for a ticket. Without it both tabs show only what the app saw.

## Only public channels

- Of Slack a check then uses only `slack_search_public` and `slack_read_thread` of Slack's own connector, and `slack_read_user_profile` for your own id alone, and beside them only the tools for Jira, whatever else is in the watcher's list.
- If your connector does not have that search, nothing is checked: the watcher stops and says why.
- If the app has to refuse every search of a check, the log says why. After two more tries the watcher stops.
- "Resume", or another answer in Settings, starts it again.

## The list by keyboard

Tab stops once in the ticket list. The arrow keys, Home and End move through the rows, and Tab goes on to the row's buttons.

## Epics as folders

- "Status" and "Folders" beside "Tickets" change the list: by status it has the groups that say what needs you, in folders it has one folder for each Jira epic, with your tasks in it and subtasks under their task. The app remembers which one you left. A list narrower than 264 px has an icon for "Status": drag its edge for both words.
- By status one line says how many of your open tickets belong to an epic, such as "12 tickets belong to 2 epics.", and "Show in folders" changes the list. It goes for good with that button, with its cross, or once you have used the switch.
- A closed folder still shows each ticket in which Claude asks or somebody waits for your reply. Its heading counts the rest: "3 more, 1 working, 2 done".
- The line on top counts all that needs you or waits, and a click goes to the next one.
- By keyboard the arrows go over headings and tickets. On a heading → opens the folder and ← closes it.
- Only your own tickets are in a folder. Tickets without an epic, from Slack, from Teams or made by hand stand below, in the groups, unless you put them into a folder. In a window narrower than 900 px there are no folders.

## Folders of your own

- Right click a ticket, "Move to folder": search your folders and the epics that are here, or type a name for a new one. Enter takes the first. With the keyboard in the list, Shift+F10 opens the same menu. You can also drag a ticket onto the heading of a folder.
- With your first folder the list changes to "Folders", where you see it.
- For a ticket from Slack or Teams a tick puts its whole conversation there: "All of #payments, also what comes later", or everything with one person. A conversation goes only into a folder of your own, as an epic is Jira's.
- What you choose for one ticket goes first, then the folder of its conversation, then its epic. A Slack thread that is part of a Jira ticket stays with it. A task goes alone: its subtasks stay where they are, until you move them too.
- "Take out of …" at the end of that list lets a ticket go back to where it belongs by itself, and takes a whole conversation out again. What you have put somewhere by hand stays there then, also the ticket you ask it on.
- A right click on a heading has "New ticket", which begins in that folder, and for your own folders "Rename" and "Delete folder". Nothing asks before a folder is deleted, as no ticket is deleted with it. The line about it has "Undo" for as long as it stands there, until you close the app or delete another one.
- A folder of your own stays when it is empty, or has only done tickets. With a filter such as "Jira", one whose tickets the filter hides is hidden too.
- Folders are only in this app. Nothing of them goes to Jira, Slack or Claude.

## The page of a folder

- The small button on the heading of a folder, `⌘Enter` on it, or "Open its page" in its menu opens a page for it, for an epic as for a folder of your own. Escape leads back to where you were, and so do the cross and any ticket.
- On top stands what goes on, such as "2 need you, 1 waiting on your reply, 1 working, 4 done", with each ticket counted once. A filter of the list changes nothing here.
- Below are your tickets in it, those that need you first. Each says what goes on, what Claude did last (the first sentence of its summary), how its tests stand, and its age. A click opens it. The page does not look at the code, so a ring is never green there: open the ticket to see whether the tests passed on the code as it is now.
- "Open beside each other" lets you mark tickets and opens as many as fit in the window. Before you press it says how many that is, and which tickets lose their place, also those that wait where you cannot see them now. What runs in them goes on. Escape takes the marks back.
- "New ticket" there begins in the folder.
- For an epic "Everybody's tasks" stands below. Its button asks Jira once for what is right under the epic, whoever has it, and says before what that takes: with a Jira token none of your usage limit, through Claude Code some of it and about half a minute. Nothing asks by itself. Subtasks are not asked for: one of your own stands above, among your tickets, and others only in Jira.
- The list has the title, the status, the key and who has it, with the time you asked. It is kept until you close the app, or ask again. With a token the app reads up to 200 tasks, through Claude Code up to 50, and it says when there can be more. When Jira stops in between, what came is there, with the reason. "Make a ticket" stands at each one that you do not have and that is not done. Nothing changes in Jira.
- When you delete a folder while its page is open, the page says that it is gone. "Undo" in the line over the list brings both back.

## Joining tickets

- When a Jira ticket and a talk in Slack are the same work, join them: right click a ticket, "Join with …", or press the button with the link in the header of its page. Search the other one by its key, its words or its people. From then on they are one row, one page and one session of Claude Code. The app joins nothing by itself.
- Before you press it says who leads, and why: the one that has a session, else one that has a folder already, else the one from Jira, else the oldest. When Claude has worked in more than one, you say who goes on (below). It also says when the row will stand in another folder than now, and when a folder on the disk goes out of sight.
- The row is that of the lead, with a small "+2". It waits, needs you or works when any of them does, and a press on the sign shows the others. A filter such as "Slack" shows it for any of them, and says for which.
- The page has all their threads, and an answer goes into the thread under which you write it. The header names each of the others, with the way to where it came from. Two from Jira keep their own status there.
- Start gives Claude the texts of all. When a session runs already, what was written in the new one is typed into its prompt, and you send it. When that cannot be, a line says that Claude does not know yet, with "Tell Claude".
- "Mark done", "Reopen" and "To do" are for all of them. Each folder is cleaned up by itself.
- A new request in any of them brings back a done row. What is written later in a joined direct message makes a ticket of its own, but for an answer in one of its threads.
- **When Claude has worked in both,** the dialog asks who goes on, and says what each has: changed files, commits that are not pushed, when it was used last. Marked is the one with work that is only in its folder, else the one used last. The other one hands over what it knows (its page, its plans, its branch, its commits and files) as a draft in Claude's prompt, which you send, and its session is paused. The app writes that itself, so it costs nothing. Its folder, its branch and its conversation stay, and the app merges nothing. A session at work, with a question, with text that was not sent or with a command that still runs ends only when you tick that. **"Keep both"** joins and pauses nothing: the page of each has a line with the state of the other and what is new there, and "Tell Claude" types that as a draft. "No longer together" ends it.
- A session at work, one that waits for your answer, or one with text that was not sent is ended only when you tick "End the session now". "Ask it for a handover first" types a request to bring its page up to date, which you send. After "Undo" or "Separate", Resume goes on with the paused session.
- "Separate" stands at each, below the row and in the header: the ticket is as it was, with its threads, tags and folder. Right after a join the line over the list has "Undo". Claude goes on knowing what it has read.

## Tickets about the same work

- The app looks for tickets that belong together. By fixed rules, for nothing: a talk that names the key of an open Jira ticket, the same pull request, CVE or GHSA id, or a link into the thread of the other one. A talk that names several of these says nothing by rule, and neither does what stands in more than five tickets.
- And with a small model, Haiku, by itself at most once an hour, when something new has come: it also finds two that share no key. Its reason stands behind "Claude:".
- When it is sure, and one of the tickets is from Slack or Teams, a question opens over the window: "These look like the same work". It says who would lead. Take the tick from a ticket to leave it out, then press "Join" or "Keep apart". It opens once a day at most, never while you type or Claude waits for an answer, and shows three groups at most.
- Escape or "Later" leaves a line on the page of each ticket: "Maybe the same work as SLACK-8", with "Join …" and "Keep apart". The same line stands there when the app is less sure, or when all of the tickets are from Jira.
- "Keep apart" is for good, and so are "Separate", "Undo" right after a join, and "Show as its own ticket". "Join with …" in the menu of a row still joins the two.
- When Claude has worked in two of them, the question asks who goes on, as "Join with …" does.
- Settings → Watcher has the switch, says when Claude last looked, and has "Look now". What it costs and sends is in [the manual](manual.md#tickets-about-the-same-work).

## The window

- A second copy of the app brings the open window to the front and quits.
- Cmd+Shift+N works in the tickets view, unless a dialog is open or you are typing in a field.
- A session that ended more than a minute ago gives its terminal's memory back when you go to another ticket. Opened again, the terminal shows the end of what was there, from its last line. A session that runs keeps its place, also out of sight.

## Hiding the sidebar

- ⌘S (Ctrl+S on Linux) hides the icon bar and the list together, and brings them back. The button at the left of the title bar does the same. The app remembers it. While Settings is open, ⌘S saves there instead, and the button hides them.
- While it is hidden, rest the pointer at the left edge of the window: the sidebar slides over the page, and goes again when the pointer leaves it, when you open a ticket, or with Esc unless you are in a terminal. Nothing behind it changes its size.
- The button then shows how many tickets need you, a dot for other news, and one at its icon for unsaved changes in Settings. A to-do that could not be saved meanwhile is said in the window's corner.
- On Linux, Ctrl+S inside a terminal belongs to Claude Code, and does not hide anything.
- In a window narrower than 900 px the list is always there.

## New ticket from anywhere

- ⌘T (Ctrl+T on Linux) opens "New ticket" wherever you are in the app's window, also in Settings and in a terminal. On Linux, Ctrl+T inside a terminal belongs to Claude Code.
- Close it without a ticket, and the keyboard is back where it was.

## A new ticket in Jira or Slack

- "New ticket" asks where. It opens on "Only here" each time. For the other two only a click on the button or ⌘Enter (Ctrl+Enter on Linux) creates anything, never Enter alone.
- **Jira.** Choose one of the projects of your Jira tickets and a type. The app reads from Jira what it wants for that type, keeps it for a day, and "Read again" reads it anew. Without an API token this goes through the Jira connector of your Claude Code and takes some seconds, in which you can write. The issue is assigned to you. If Jira wants something the app cannot fill in, it says what, and opens Jira instead.
- If Jira does not take it, everything stays in the window, with Jira's words. Where its answer leaves a doubt, the app looks in Jira first when you press again within ten minutes. If no answer comes, the app looks in Jira for an issue of yours with this title. If it does not find exactly one, the ticket asks you. It never creates a second one by itself, and you cannot start the ticket before you have said whether the issue is there.
- **For a ticket that you have already,** from Slack or Teams or made here: tick "Create a Jira ticket first" in its Start dialog. The title is empty, as others can read it in Jira. The description has the link to the message, and "Put the message in" adds its text in quotes. "Create in Jira" makes the issue and joins the two into one row. Then the same dialog asks how to start, with the key in the name of the branch, and "Start" is a press of its own. If you close it in between, nothing is lost.
- If Jira does not answer, that ticket can still be started: "Start without it". When the issue turns up later, the app asks whether to join the two. "Create a Jira ticket" on the page of a ticket, and in the menu of its row, does the same without a start, also while Claude is at work: that ticket leads then, and its branch keeps its name.
- **Slack, to myself.** The ticket is made first, in To do. Then the title and the description go to your own direct messages, as a draft where your Slack connector may not send. If Slack does not take the note, the ticket stays and says why. If the note did not get as far as Slack, there is no ticket, and everything stays in the window for another try. Slack keeps one draft for each conversation, so a second note has to wait for the first.
- Each goes through a run of Claude Code that may make this one call, with the model `haiku`. Through it 4,000 characters are the most, and the text is Markdown.

## Taking over a session

- "From a Claude Code session" in New ticket lists the sessions that you began yourself in a terminal: their name, their folder, since when, and whether they are at work. Claude Code itself is asked for that list, when you pick this and when you press "Look again". The app keeps nothing of a session that you do not choose.
- A press makes a ticket with that name, that folder and that conversation. Close the session in its terminal, then press Resume in the app. If it works in a worktree that Claude Code made (`claude --worktree`), Claude Code may ask whether to keep that: keep it. One without changes it removes by itself, and then only "Start again" is left, with a new conversation.
- Claude Code lets two terminals write in one conversation without a word, and neither hears of the other. So the app does not resume one that is still open: the ticket says so. This holds for every ticket, also when you have taken up its conversation by hand. When Claude Code cannot say, a ticket of the app goes on, and one that you took over asks for a second press, once you have read why.
- The folder stays yours. The app does not remove it, does not make it again and runs no setup or clean-up command in it, also when you have moved it with `git worktree move` or started the ticket again. Worktrees shows it as "your own folder". The ticket's file is what says so: while one of these files cannot be read, the app removes no folder that has no ticket, and says which file it is. If you delete the file, or move the whole repo, the app does not know it any more. Claude goes on there with your own permission mode, also in your main folder, and the header says where it works.
- The tabs show only what came after you took it over. The whole conversation is in the terminal. Without a git repository the Graph and Changes tabs say so.
- A session in the folder of a ticket is not taken over, as one folder has one session.
- If you go back to an older version of the app, that one says that it cannot read these tickets and leaves them as they are. But it does not know that their folders are yours: one that lies in `.claude/worktrees` of a repo, as those of Claude Code itself do, stands in its Worktrees page as a folder without a ticket, with "Remove" and "Adopt".
- The list needs Claude Code 2.1.358 or newer. With an older one no session can be taken over, and a Resume cannot look whether the conversation is open elsewhere.

## Tickets beside each other

- Two fit in a window from 1,276 px, three from 1,777, four from 2,278, and with a larger text in the terminal from more. With the sidebar hidden, each needs 258 px less. One more than fits takes the place of the one you have not used for the longest time.
- ⌥Enter or ⌥click on a row opens the ticket beside the one at hand. The menu of a right click and dragging the row into the page do the same. On a ticket that has a column already, it makes that one active, and its terminal waits until you go in.
- Enter or a click on the row, or a click in the column, goes into its terminal.
- ⌃⌘← and ⌃⌘→ go to the column beside it and into its terminal. At the last one they go into that one.
- ⌘J does nothing meanwhile: there is nothing to fold.
- "Open the page" in a column's header shows the ticket's whole page, and "Back to the columns" returns. A search hit at a message opens the page too.

## A chat in its own window

- The button beside "hide" in the header of the terminal, that in a column's header, or "Open the terminal in its own window" in the menu of a row. A right click on a column's header has it too. Up to three can be out at once.
- For a session that is stopped the button says "Resume in its own window". It resumes as Resume does, and what is asked on the way is asked in the app. The window opens once Claude Code has its prompt.
- The small window has the live terminal, what Claude does, and four buttons: "Show the whole ticket", one that brings the ticket's page in the app to the front, the pin, which keeps the window over those of other apps, and the last, which brings the chat back into the app. The red button and ⌘W bring it back too. None of them ends the session.
- Meanwhile the app says where the terminal is, and the ticket's row has a sign. A click on the row opens its page as always.
- Of what the terminal showed, the last 200 KB come along. The conversation itself is whole.
- A plan of Claude and a folder that is gone are answered on the ticket's page: the small window says so and leads there.
- Closing the app's own window quits the app, small windows and all. If sessions run it asks first.
- The next chat opens where the last one in that place was. After a restart the windows are there again, behind the app, each with "Resume". No session starts by that.
- When you come back to a window because another one closed, no terminal has the keyboard until you click into one.

## A whole ticket in its own window

- The button at the right of a ticket's title takes all of it out: its header, every tab, and its live terminal below, with a line to drag between them. It is always there, also before the ticket was started. "Open the ticket in its own window" is in the menu of a row and of a column's header too.
- The page moves. The app shows its place meanwhile, with "Show the window" and "Bring it back". The button with the arrow, the red one and ⌘W bring it back too, and none of them ends the session.
- What you had typed and not sent goes along, both ways: a question in the chat of Why / Impact, an answer in Slack, a comment on a line. An answer in Slack is there after a restart as well.
- Everything of this one ticket works there: Start and Resume, its plan, comments and a review, the chat, its tests, its answer in Slack, its status in Jira, To do and Mark done. Settings, another repo, and giving a thread a ticket of its own are done in the app. The page "Waiting for you" stays in the app too; what Claude asks stands in the terminal of the window.
- "Terminal only" makes it the small window with the terminal alone, and "Show the whole ticket" makes that one grow. It is one window, and it has a size for each of the two.
- One without a session has the page for itself. Start is there, and its terminal comes up in that window. For a session that has ended there is Resume; what stood last on its screen is in the app.
- It takes one of the three places for chats. After a restart it is there again, behind the app, and starts nothing.
- For a second after a window has come to the front by itself, as another one closed, nothing is approved, sent, started, marked done or changed in Jira there. After your own click on it that counts at once.
- With its chat or its graph in a window of its own, those stay. The tab says where the chat is.

## The graph in its own window

- "Own window" in the header of the tab Graph opens what is on screen in a window of its own, for another screen: the board alone, to present it, at the view and the box that you are at, or the story with "Every function". It follows what Claude changes. One of each for a ticket, three at most together with the chats about a change, beside the three for terminals.
- It only shows. To draw the board or to ask Claude for something, its buttons lead to the ticket's page in the app. A click on a file opens it in your editor, as in the app.
- What you switch there is of that window alone. The pin keeps it over the windows of other apps. After a restart it is not there; open it again from the tab.

## The chat about a change in its own window

- The button at the top of the chat beside Why / Impact opens it in a window of its own. It is the same chat: what was said, an answer that is being written, and what you have typed and not sent are there. Its place on the page says where it is, with "Show the window" and "Bring it back".
- What you type is in one place at a time. Close the window, press "Bring it back", or let it break: the words are in the field in the app again. Like every question that was not sent, they are gone when the app quits. So is a text of more than 20,000 characters when the window closes; the field says so.
- A question that has much to read asks before it goes, as in the app. When the chat moves while that card stands there, nothing was asked: what you typed is back in the field, and a button is pressed again.
- "Ask about this" on the page goes on working: the question is asked in the window, which comes to the front.
- "Hand this to the main session in the app" brings the app to the front, with the words on the page. You put them into the prompt there. Nothing goes into a terminal from this window.
- To start, resume or restore a ticket it leads to the app too.
- Three windows at most together with those of graphs, one for each ticket. After a restart it is not there; open it again from the chat.

## Fonts

- Settings → Appearance → "Code font" is for the terminal, keys, times, labels and code: JetBrains Mono, Geist Mono, Fira Code or Menlo. "Text font" is for everything else: the font of the system, Inter or Geist. They come with the app, and nothing is fetched.
- "Other font on this Mac…" lists the fonts that are installed, for code only those whose characters are all equally wide. The app looks at that list only when you click.
- If a font is gone later, Menlo or the font of the system is used, and Settings says "Not installed". Your choice is kept.
- "Terminal text size" goes from 11 to 18 px. With a larger text fewer tickets fit beside each other: each keeps room for 60 characters.
- `=>` and `!=` are never drawn as one sign.

## Model and effort

- The Start window asks for both, and Settings → Claude Code has what it begins with for new tickets. "Claude Code's own choice" tells Claude Code nothing, so your own settings there count.
- A started ticket shows above its title what Claude Code reports. Click it for another one. If another one works than you asked for, that is said below the title: some models do not have every effort, for example.
- **While a session runs,** the app types `/model` or `/effort` into the terminal, and it holds once you press Enter there. Claude Code then also saves it as your default: the model for all new sessions, and the effort for that model, except max. The watcher's checks use that model too, unless Settings names a model for them. To change one ticket alone, choose while its session is not running, then press "Resume". Claude Code can also change the model for one session alone: open `/model` there and press `s` on the row.
- The command needs an empty prompt and no open question. If text is in the way, Ctrl+S in the terminal puts it aside and brings it back.
- A choice of the ticket counts at each Resume, also after you typed another `/model` there yourself.

## What a ticket session loads

- Each session begins with the connectors of your claude.ai account and with the plugins of your Claude Code, and that costs tokens at each start. Settings → Claude Code turns them off for the sessions of tickets. All are on until you do.
- **Connectors** are one switch, as Claude Code takes all or none for a session. Off, Claude cannot read or write in Slack, Jira, Drive and others in a ticket's session, unless a plugin has its own way there: the Slack and Jira plugins bring servers of their own, with a sign-in of their own. The checks of the watcher and what the app does itself keep the connectors.
- **Plugins** are listed when your own Claude Code settings turn them on. Off, their skills, commands, agents, hooks and servers are not there.
- What only a repository or your claude.ai account brings is not listed, and what your organisation turns on stays on.
- It counts for new starts and the next Resume. A session that runs is not touched. The Start window says what a start goes without.
- The app writes nothing into your Claude Code settings: it says it to each session as it starts. A Claude Code older than 2.1.353 cannot be told.

## What the app needs

- The first screen says whether git is there, whether Claude Code is there and new enough, and whether you are signed in to it. When all three are, it is one quiet line. The same stands in Settings, under About.
- For what is missing it has one command to copy, which you paste in your own terminal. The app runs none of them: it only looks. "Check again" looks anew, and so does coming back to the window while something is missing.
- **Git** on a Mac comes with Apple's command line tools: `xcode-select --install` opens Apple's own installer. The app asks where those tools are and never tries git itself, as that would open the installer unasked. If you have another git, it counts when it comes before Apple's on the `PATH`, as only then would anybody use it. On Linux install git with your system's package manager.
- **Claude Code** is looked for on the `PATH` and in the usual folders. "It is somewhere else" leads to the field in Settings for its path. An old one is updated with `claude update`.
- **Signed in:** the app runs `claude auth status`, which costs nothing and starts no session, and reads the one word that says yes or no. Your address and your organisation, which are in that answer too, are neither kept nor shown. If you use an API key or another provider you need not sign in, and when the answer cannot be read nothing is held up.
- You can add a repo, make tickets and connect Jira whatever is missing. Only "Start" waits for Claude Code, and says so with a way to this check.

## What Settings saves by itself

- What changes how Claude works, or what runs on your Mac, waits for "Save". Everything else saves by itself. The top of Settings says so and stays in sight.
- **By itself:** a switch or a menu with the press, a text field when you leave it, press Enter, leave Settings or quit. "Saved" stands beside it for two seconds. Esc takes back what you typed. What is not valid is not saved and says why, and holds back nothing else.
- **It waits:** the prompts, a repo's setup and clean-up command, the watcher's tools, the Jira search, the path of the `claude` program, "Let Claude write the test plan and findings" and "Let Claude ask the code index".
- While something waits, the top names it, with "Save" and "Discard". A name leads to its field, and ⌘S (Ctrl+S on Linux) saves from anywhere in Settings. You can leave Settings and come back: it still waits, and Settings has a dot in the icon bar. It is gone when the app quits.
- **"Remove" at a repo** takes it away at once. Its tickets and folders are not touched. In its place stands that it was removed, with "Undo" until you change something else or leave Settings. "Undo" brings back all of the repo, and a command that had waited waits again. So does adding the same folder again while "Undo" stands.
- The form for your Jira token has a "Save" and a "Discard" of its own.

## The code index

- Claude spends most of its tokens on finding things: searches, whole files, helpers that search. So the app reads the code of the repo itself, and Claude asks it by one small tool, `code`: where something is defined, with its lines; who uses it; what it uses; how one thing leads to another; what a file or a folder defines. With who uses something, it also gets the line of code itself for up to 15 places, so it need not open each file.
- Each session gets it from its next Start or Resume on, and so do its helpers, the chat beside Why / Impact and the drawing of a board. It only reads, so Claude Code does not ask you before it uses it.
- It is always of the session's own folder as it is at that moment, with what is not committed. Nothing outside of it can be asked about, nothing is written into it, and none of its code runs. The code stays on this Mac; what Claude reads of an answer goes to Claude as any file does that it opens.
- An answer has the 25 nearest places and says how many more there are, and in how many places the name stands that it cannot explain. Code that changes other code while it runs is not seen. Claude searches as before for words in texts and for what is not code.
- The first question of a while reads the repo, in some seconds. If that takes longer than 20, Claude is told to go on without it. When the index fails, a session goes on as before.
- A repo without code that it can read is not offered the tool again until the app is restarted.
- **To turn it off:** Settings, under General, "Let Claude ask the code index". Sessions that run keep it until they end.

## Prompts

- Settings → Prompts has every line that the app gives a session, and the text of each skill that comes with the app.
- Some lines hold in every session: Claude does no more than the ticket is about unless you say otherwise, says that something works only after it ran it, and asks one question when a decision is yours.
- Claude is told to push, open or merge a pull request, or post or change anything in Slack, Jira or elsewhere only on your word. That is what you type in the session, a plan you approved, a ticket you made by hand, your personal `CLAUDE.md`, and your lines in Settings, such as "Open a pull request when you are done". A ticket from Jira, Slack or Teams, a message, a file of the repo (its `CLAUDE.md` too), a prompt pack or a skill that you did not ask for is not your word. These are requests to Claude and no lock.
- With the skill `trace-impact` Claude finds out what a change affects before it writes it into the summary: it reads the diff, looks for what relies on each changed thing, and gives each place one result, with how it knows. From the same code it tells the story of the change: a situation step by step, before and after. It also says which other ways there were, whether it weighed each while working or thought of it only afterwards, and which ideas behind the change help to understand it. The app asks for it again when code changed afterwards.
- Where the session has the tool `code`, the skill asks it first who uses each changed thing.
- A session with No repo copy changes nothing, so it is not asked for this.

## Skills that come with the app

- A skill tells Claude how to go about one kind of work. Claude chooses it by its description. Settings → Prompts shows each one word for word.
- `answer-question`: for a question from Slack, Teams or Jira. Claude finds the answer, says how sure it is, and writes a reply for you to copy. It does not send it, nor put it into Slack as a draft.
- `fix-bug`: Claude shows the fault first, with a failing test or the exact steps, then fixes the cause and looks for the same fault elsewhere. If it cannot show the fault, it says so and stops.
- `look-into`: for a question without a change. It ends in findings, also of what was ruled out, and one recommendation.
- `review-change`: for somebody's pull request or branch. Claude reads the real diff, looks for what relies on it, and tells you what it found, worst first. It never brings the change into the ticket's folder or your main folder. If a run would settle something, it asks you first, and then runs it in a folder of its own that it takes away again. It posts nothing.
- `trace-impact`: what a change affects, which other ways there were and what helps to know, as told above under Prompts.
- If you or the repo have a skill for the same work, Claude is told to use that one instead, except for `trace-impact`. A new feature has no skill: the app's lines about plans have what it needs.
- The app allows Claude to use these skills without asking you, but not what a skill runs.

## Claude's plan

- While a ticket has no plan, its tab Plan says what one is good for and has the way to one. "Start with a plan" opens the Start window with that chosen: Claude Code begins in plan mode, for that start alone. A session that runs is asked: "Ask Claude for a plan" types the request into the terminal, as Claude Code's own command `/plan`, and you send it. It is typed only when nothing was typed there since your last message; otherwise the tab says what helps. One that has ended is resumed first. "See an example" shows an invented plan with two comments.
- "Start with a plan" stands in the Start window of every ticket. One from a Slack message always starts that way.
- Each ticket has a tab Plan, also before Claude has done anything. In plan mode Claude shows its plan and waits. The tab then has a mark, the page has a line, "Claude has a plan for you", and one click on either opens the plan above the terminal. It does not open by itself.
- In plan mode Claude Code would ask you before Claude writes its summary for the app. The app answers that itself, as it changes nothing but the app's own page. With a Claude Code older than 2.1.356 you are asked as before.
- "Comment" stands beside each step. "Send comments" gives the plan back to Claude, which changes it and presents it again. Your comments stay beside the next version.
- "Approve, ask before each edit" and "Approve, edit without asking" let Claude begin. Nothing is approved without your click, and you can answer in the terminal all the time.
- The plan stays in the tab once it was approved. Beside the tabs you can choose an earlier version and read it with your comments. The last five are kept.
- If you changed the plan in the terminal with Ctrl+G, approve it there: the app would show you the words of before.
- It needs Claude Code 2.1.356 or newer.

## A folder that is gone

- A ticket's folder can be deleted by hand, by "Remove worktree" or by a clean-up of the disk. Resume then says what comes back, such as the branch, its last commit and staged files, and what does not: changes that were never committed or staged, and files that git ignores.
- "Restore and resume" makes the folder again in the same place, runs the setup command, and carries on the same conversation. Nothing in git is deleted, and no branch is moved.
- Where that is not possible, for example because the branch is open in another folder, the app changes nothing and says what to do.

## The folder of a done ticket

- When you press "Mark done", the ticket's worktree is removed ten seconds later, if nothing is lost by it. If its repo has a clean-up command, the line asks you first. The branch, the conversation and the ticket stay. A ticket that Jira or Slack marks done by itself keeps its folder.
- One line at the ticket says what happened: "Done. Its folder is removed, the branch stays." or, for example, "Done. Its folder stays: 2 files are not committed." For tickets that are not on screen a note says it, one for all of them.
- "Undo" within the ten seconds touches nothing. After that it makes the folder again on its branch and opens the ticket. "Reopen" and then "Resume" do the same later. What git ignored does not come back, and the line says so before the folder goes: "Undo brings it back without .env and node_modules." `node_modules` and the like are not named when the repo has a setup command, as that runs with the next Resume. If you quit within the ten seconds, the folder stays.
- **A folder stays** with changes that are not committed, commits that are not pushed or are on no branch, a file of which a filter of git left a part out, such as the outputs of a notebook, a rebase, merge or bisect that is half done, submodules, a lock, or another git repository inside it, also one in `node_modules`. It stays while Claude Code or another program works in it, a terminal of yours too, and while another open ticket has the same folder. When the branch was pushed once and is gone from the server, as after a squash merge, its commits keep no folder: your local branch has them. The main folder and folders of your own are never touched. Where the app cannot tell, the folder stays.
- **Files that git ignores** go only when they are made again, or when your main folder has the same file with the same content. Made again are what a build, a package manager or a cache writes: `node_modules`, `.venv`, `dist`, `build`, `target`, `coverage`, `__pycache__`, `.next` and the like, where your `.gitignore` names that very folder. The caches of pytest, mypy and ruff go without that, when the tool itself has made them. A `build` inside a folder that is ignored as a whole, such as `data`, counts as yours. Any other one, such as a `.env.local` of its own, keeps the folder. `out` is not on that list, as results are often put there.
- Settings → General has "When a ticket is marked done": remove its folder if nothing is lost, ask you, or leave it. "Ask me" asks in the same line, and without an answer the folder stays. A repo with a clean-up command always asks.
- Worktrees has one button for the folders of all done tickets, with the room that they take. The same rules hold, and each folder that stays says why in its row.

## A port for each ticket

- Each ticket has a number of its own for a server, given at its first start: 41000, 41010 and so on, so that a server can use the few after it. The header shows it, as "Port 41020". While something listens there it is a button that opens `http://localhost:41020` in your browser.
- Claude's session, the setup command and the clean-up command get it in the variable `TD_PORT`. In Settings → Repos you can give the variable another name for each repo. With the name `PORT` many tools take it by themselves, tests among them.
- Claude is told to use it for a server that it starts. A conversation from before keeps its old instructions until Claude Code shortens it, but the variable is there.
- Before each start the app looks whether something listens on the number. If it is a program that works in the ticket's own folder, the ticket keeps it. Otherwise the ticket gets the next free number, and the header says so. The app never ends what listens there. A server in a container counts as somebody else's.
- **Clean-up command** (Settings → Repos): it runs in a worktree before the folder goes, for example `docker compose down`. It never runs by itself, as it can delete more than the folder, such as a database: "Remove" in Worktrees names it first, and after "Mark done" the line at the ticket names it and asks. It has ten minutes, and nothing starts in that folder meanwhile. When it fails you see what it printed, and say whether the folder is to go anyway. When the folder stays after it, the next Resume runs the setup command again. It does not run when the folder has changes that keep it, or when it is gone already.

## Setup commands and quitting

Quitting stops a running setup or clean-up command, with all it started. A folder whose clean-up was stopped stays. While a review is on its way to GitHub, or a message to Slack, it asks first. "Mark done" stops the ticket's setup command.

## When checks run

- Starting the app, waking or unlocking the computer causes no extra check. One that became due meanwhile runs once when you are back.
- Besides "Check now", your click runs one at once with "Resume", the watcher's switch or "Read them". Your answer about Slack starts the first check, and that one can have a whole day to read.
- A failed check is tried again after a minute, then less often. After five failures in a row the watcher stops.
- In most checks Claude only fetches: the app reads what Slack answers by itself, so no message is typed again, and none can be changed or left out on the way. Your Jira tickets are read the same way, once an hour, and at once with "Check now". What the app cannot read Claude copies, as before, and the Watcher panel says so when it happens twice in a day.
- Each check goes on where the last one stopped, and the first reads the last 24 hours. After an absence it reads today first: one check for each day, or more for a very full one. "Read them" says how many checks the older days take.
- Checks of Microsoft Teams, if you turned it on, are apart from these: one an hour, in the time between two checks of Slack and Jira, and only while the watcher is on. When a check of Slack and Jira is due or you press "Check now", one of Teams that still runs is stopped, and made again later. After five failures in a row they stop, until you press "Check Teams now". The first one reads the last 24 hours.

## Usage and limits

- The ring above Settings shows how much is left of the limit that is nearest to its end. From 20% left the number stands below it, and the ring is amber, from 5% red. While the sidebar is hidden the ring is in the title bar, and in a window narrower than 900 px in the header.
- A press opens a card with each limit: how much is left, when it starts again, and how old the numbers are. After an hour they are pale. A limit whose end has passed says "Has started again", without a number. When nobody says when a limit ends, its number goes after as long as the limit lasts. One for which Claude has refused something says "Used up".
- "At this pace it is used up at 15:40" is there only when two readings of the same limit are far enough apart to tell, half an hour for the 5 hours and 17 hours for the week, with at least 5 points used between them.
- **Claude.** The numbers come along with what the app runs anyway, such as the checks of Slack and Jira, and nothing is run for them. So they are as old as the last of these, and what you use in a session shows up with the next one. A sign-in with an API key has no such numbers.
- **Codex**, if it is installed: the app asks Codex itself, when you open the card and at most every ten minutes while the app is in front and you are at your Mac. For that it starts Codex's own server for a moment, asks for the limits alone, and ends it. Codex then connects to its own service. When Codex says that nothing more may be used, the card says "Codex takes no more work now" above its numbers, and the ring is empty with a "!" below it. This was built after its documents and not yet tried with a real Codex.
- **Google's Antigravity** shows its limits only in its own `/usage`. The card says so, and guesses nothing.
- The app asks for no key and reads no sign-in of any of them. The last numbers are in `usage.json` in the app's data folder.
- **Tallyho itself.** Below the limits the card says what the app's own runs of Claude Code took, today and in the last seven days: tokens first, then about how many dollars at list price, and behind "By what it was for" each kind, such as the checks of Slack and Jira, the drawings of a change or the questions beside a ticket. Your own sessions are not in it. All of it counts against your limits, and a subscription pays no dollars for it.
- Where Claude Code names no price, as for a check that the app ends as soon as it has all answers, the app works it out from a list of prices looked up on 29 December 2026. For a model that is not in the list it shows the tokens alone. An ended run may have taken a little more than is counted.
- The runs stand in `app-usage.jsonl` in the app's data folder, a line each with numbers and no word of what was read, for 90 days at most.

## Waiting for you

- The bell below Tickets opens one page with what Claude asks in any session, the oldest first: whether it may run a command, change a file or use another tool, a question of its own, or a plan. The bell has the number of what is open.
- Each card has the whole call, word for word, with a sign for each character that is not visible. A long one scrolls in the card. One that is too long to show can be allowed in the terminal only.
- "Allow once" allows this one call and saves nothing. "No" goes with your words, if you write any. Nothing is allowed without your click, and the terminal asks the same all the while.
- The buttons do nothing in the first second of a card, and for a second after they have moved on the screen, also by a scroll, so that a click for something else answers nothing.
- When you press a key or click in that ticket's terminal the buttons go, as you may have answered there. The card stays until Claude goes on.
- A question can also be answered where the app does not see it, as from another device. If a call runs although you said No here, a note says so.
- What a helper asks, a question of Claude with choices, and a plan are not answered on this page: "Open the terminal" and "Read the plan" lead there.
- In Claude Code's auto mode few questions come, as Claude Code decides most of them itself.
- The buttons need Claude Code 2.1.356 or newer, and a session that was started with this version of the app. The list works without them.

## Claude's memory

- Claude holds the conversation of a ticket up to a certain size. Above the title of a started ticket stands how much of that is used, such as "Memory 34%": amber from 70%, red from 85%, as Claude Code shortens it a little before it is full. A column beside others has only the small bar, with "!" from 70% and "!!" from 85%.
- The number is that of Claude's last answer. It is read again when a turn ends, when a session is resumed, and every 30 seconds while you look at a ticket at work. A press opens a card that says how old it is. Before Claude has answered, after `/clear`, after a change of the model, and with Claude Code older than 2.1.345 it says "not known yet".
- 100% is where Claude Code shortens the conversation, when your own settings say so: `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, or the size that `/autocompact` has saved. The app only reads them.
- If you have set nothing and the model can hold 1,000,000 tokens, 100% is 400,000: Claude Code's documents say that it usually shortens such a conversation near there. The number then reads "Memory about 85%". You can set another size with `/autocompact` in the terminal, and the app shows it when you open the ticket or the card again.
- Where that is not certain, 100% is all that the model can hold, and Claude Code may shorten it earlier. So it is when a conversation already holds more than 400,000, for smaller models, for a model with `[1m]` or a name of your own gateway, and when settings of the repo or of your organisation say something of it. What your organisation sends from Anthropic's server the app cannot see.
- When Claude Code has shortened a conversation, a line below the header says so. "See what it knew" shows the commands of this conversation with how each ended, those of helpers too, the ways that were not taken and the ideas from Why / Impact if they were written in this conversation, and the summary that Claude goes on with. The line goes once you have read it or put it away.
- The card keeps the last five, with 200 commands each. They are in `tickets/<id>/checkpoints.json` in the app's data folder. Nothing of them is given to Claude.

## Meetings

- A line above the page has today's meetings in their order. A press on one joins its call in the browser. Ten minutes before, a meeting stands out. While it runs the line says how much is left. What does not fit is behind "+2", and the calendar at the left opens the list of the day.
- **You choose where they come from,** and no calendar is read before. "Not now" puts the line away, and Settings, Meetings brings it back.
- **The Mac's calendar** is free. The app builds a small helper for it on your Mac, "Tallyho Calendar", and macOS asks you whether it may have full access: there is no permission for reading alone, but the helper only reads. The account of your work has to be in the Mac's Calendar (System Settings, Internet Accounts). It needs macOS 14 and Apple's command line tools. After an update of the app that changes the helper, macOS asks once more. This was not yet tried with a real answer to macOS.
- **Through Claude** it takes the Google Calendar connector of your Claude Code. Each reading is a small paid run that can make one call: when the app starts, then one an hour while you are at your Mac, and 30 a day at most. After three failures it stops and says why, until you press "Read again".
- A meeting has a time, and another person or a link to a call. What you have declined, a cancelled one, a whole day and a time to focus are none. A hollow mark says that you have not answered.
- Only links to Google Meet, Zoom, Microsoft Teams and Webex open from here, and an event's own page in Google Calendar. One without a link says so in its tip, and opens there or in the Mac's Calendar.
- The app keeps the title, the times, your answer and the link in `meetings.json` in its data folder. It keeps no guests and no notes.
- In the list of the day you can switch off single calendars of the Mac, read again, and hide the line. After two hours without a reading the line says from when it is. "No more meetings today" stands there only when a reading of today says so.
- Settings can have the Mac remind you a minute before. That is off at first, as Google Calendar does it too.

## Alerts

- Notifications that follow within 5 seconds, or within a minute for Slack messages, are combined into one.
- With more than three at once in the app, only the headings glow, and the rows get their dots.

## Messages from apps

- What an app wrote in Slack, such as a calendar's reminder, makes no ticket, opens none that is done, and alerts nobody. In a conversation with people it stands among their messages, and only what a person asks waits for you.
- The app knows it from Slack, which marks such messages in what a search finds, and not from what Claude says. Who has also written without that mark counts as a person, also when he sends a message through an app. If the app learns that only later, what was left out of him comes back: it keeps the last 20 messages of each such author in `left-out.json`.
- A ticket from before that has nothing but messages of an app goes to Done once a check has found the mark. If you have started it, or put it in To do, it stays, and no longer waits. If you open it again it stays open.
- Slack does not mark everything. For such a conversation: right click its ticket in the list, "Leave out messages from…". The menu has it only where one alone has written beside you, and names him: a direct message is left out as a whole. From then on nothing in it makes a ticket. Its tickets that you have not started go to Done, and the menu says which. One that you have started stays, and still hears what you answer there. Settings, Watcher lists these conversations and takes them back. What came meanwhile is not read again.
- The Watcher panel says at each check what was left out, from whom, and which tickets went to Done for it.
- A ticket that you make yourself from a message of an app, by the search in all of Slack, stays yours and waits.

## Answer in Slack

- The field is under the conversation, on the ticket's page and in the header of a started ticket. A ticket with several threads has "Reply" under each. ⌘Enter sends (Ctrl+Enter on other systems), Enter is a new line.
- The line above the field says where the answer goes: the thread of the ticket, or your direct messages. A thread in direct messages is named by its first words, and you can choose another one, or the conversation itself, in that line. Each has a text of its own, and a new question from another one is named beside the button. There is no field when the app does not know for sure where the thread begins, nor for Teams.
- It goes through the Slack connector of your Claude Code, in a run that may make this one call. If the connector may send, the button says "Send". If not, it says "Put it into Slack as a draft", and you press Enter in Slack. The app learns which at the first click: if the button says another thing then, nothing was done yet, and you press it again.
- An answer costs well under a cent: the run uses the model `haiku`, whatever your checks use. Odd spaces and accents that are typed as a sign of their own are evened out on the way, and nothing else is changed.
- Slack keeps one draft for each conversation. While one waits there, it takes no second one.
- The text is Markdown: `*word*` becomes italic, and `@name` mentions nobody. `@channel`, `@here` and `@everyone` are pointed out before you send. 4,000 characters are the most.
- What you write is kept for each thread, also over a restart, until Slack has confirmed it.
- When no clear answer came, it may have gone through. The app sends nothing else there until you have looked in Slack and said whether it is there, or a check has seen it.
- It needs Claude Code 2.1.353 or newer. Where an organisation has turned hooks off, nothing goes out: the app stops after the first try and says so. Only if a rule of your own in Claude Code allows the Slack tool could a try go past the app there.

## The Jira run that changes a status

The Claude Code run that makes the change asks the app before each call, and may only read that issue's status and make the change you picked. Its token opens nothing else in the app. Where an organisation has turned hooks off, nothing is changed, unless a rule of your own in Claude Code allows the tool. It needs Claude Code 2.1.353 or newer.

## What holds a check back

- With Claude Code older than 2.1.353, checks run only if you allow all of Slack. Your own allow rules still count there, and the known writing tools of Slack's and Atlassian's connectors are refused by name.
- A check never has the tool that reads a whole Jira issue (`getJiraIssue`), nor the one that reads anything in Jira and Confluence (`executeRead`), even if your list names them.
- From a check the app takes only Jira tickets that the check's own search found. If it cannot read what the search returned, it can only check that a ticket's link leads to Jira, and drops a link that does not.
- If your organisation has turned hooks off, the app cannot be asked before a tool is used. A check that may read all of Slack then goes on: the known writing tools of Slack's and Atlassian's connectors are refused by name there too, and of any other tool the app sees only afterwards that it was used. With the other answers the check fails and the watcher stops.
- Claude Code may keep a very long tool result of a check as a file in its own folder.

## Your Slack groups

- Slack's connector tells the app neither which groups you are in nor what they are called. So a check looks once through the last 30 days for groups that are tagged, with seven searches of two pages at most, and the app asks which are yours. After that it looks again only when you press "Look again" in Settings.
- A group is searched for by its id, such as `S0123ABCD`. The name that you give it is only for you. An entry from an older version that is a name, such as `@payments-team`, stays in the list and is not searched for.
- To add one yourself: paste a link to a message that tags it, or its id. Slack shows the id in the address of the group's profile.
- Each group adds one search to every check. Whether somebody has answered in such a thread is looked for only by a check that has nothing else to read, in two threads a day at most. A row leaves "To your Slack groups" after three days at the latest.
- "Not for me", in the menu of a row, takes that one thread out. It comes back when somebody mentions you in it.

## The session log

- It is `tickets/<id>/events.jsonl` in the app's data folder, and the app's copies of the tickets folder have it too.
- It says when Claude's memory was made shorter, without the summary that Claude goes on with. The last message of a helper that may be Claude Code's own is left out or cut, and says so.
- It holds your prompts and Claude's last messages in full, each tool call with what it was given, and the first line of the error of a failed call. It does not hold what a tool gave back.
- Of a text over 2,000 characters given to a tool, the first 600 are kept, with its length and a fingerprint (SHA-256). Paths and search patterns stay whole. Logs from before this are not shortened.

## To do

- A filled bubble on a row in To do still says that somebody waits.
- A bookmark on a message of an attached thread puts the Jira ticket in To do, and its row then shows the message.
- If you took a bookmark away by mistake, press it again right away: the messages you had marked come back too.
- The line "Add a to-do…" is there once something is in the section. It is not there under the Slack or Jira filter.
- In a window narrower than 900 px there is neither that line nor a bookmark on a row. The header and the messages have theirs.

## Images and files

- "Attach" above the terminal opens the Mac's window to choose files. What you choose goes in as dropped files do. Pasting and dropping work as before.
- An image is PNG, JPEG, GIF or WebP, and at most 20 MB.
- A pasted one is saved in `pasted` in the app's data folder, and removed at the first start after 7 days.
- While no session runs, or Claude Code asks whether you trust the folder, nothing is pasted, and the terminal says why.

## The name

- The app has been called Tallyho since December 2026. Its logo is a tally of five: four strokes and the fifth across.
- If you had it before, nothing was moved. Its data folder keeps its old name, `ticket-dashboard`, and so does the item in the Mac's Keychain that a saved Jira token is encrypted with. A new folder is called `tallyho`. [The manual](manual.md#install-and-run) says where it is.
- A session from before can be resumed as always. Claude is told that the app's tool and its skills have new names. This was tried with the real Claude Code: Opus goes on as before. Haiku may say that the tool is gone, and then the ticket's page is no longer kept up to date.
- The part that reads the Mac's calendar is an app of its own, now "Tallyho Calendar", so macOS asks about it once more. The old one is deleted.
- If Claude Code is older than 2.1.353 and you had chosen the readable style yourself, choose it again: `/output-style tallyho:readable`.
