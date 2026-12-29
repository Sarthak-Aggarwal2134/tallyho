# Trying Microsoft Teams

Tallyho can read Microsoft Teams and show the messages that wait for your answer. Nobody has tried that with a real account yet. This page takes you through it. Plan an hour, most of it waiting.

**What happens with your messages.** The app starts Claude Code on your Mac, and that reads your Teams. It can read any chat you are in, and what it reads goes to Anthropic, like anything that Claude Code reads. The app saves the messages that wait for you on your Mac. It never sends anything to Teams, and never reads your mail, files or calendar. Claude Code can also keep a very long answer in a file of its own, and we do not know where. If your employer has rules about this, ask first.

## 1. What you need

- A Mac, and a work or school account with Teams. A personal account does not work.
- A Microsoft administrator who has approved Claude's Microsoft 365 connector for your organisation. If you do not know, step 2 shows it.
- An account at claude.ai that you can use with Claude Code. Each check uses some of its limit.
- One or two colleagues who send you a few messages.

## 2. Get everything ready

1. **Node.js.** Install version 24 from [nodejs.org](https://nodejs.org).
2. **Claude Code.** Open the app "Terminal". Paste this line and press Enter: `curl -fsSL https://claude.ai/install.sh | bash`. Then open a new Terminal window, type `claude`, press Enter, and sign in with your claude.ai account. Leave it with `/exit`. `claude --version` has to say 2.1.353 or more; if not, run `claude update`.
3. **Microsoft 365 in Claude.** Open [claude.ai/customize/connectors](https://claude.ai/customize/connectors), add Microsoft 365, and sign in with your work account. If Microsoft asks for an administrator, yours has to approve it first. You cannot go on without that.
4. **Look whether it is there.** Type `claude` in Terminal, then `/mcp`. "Microsoft 365" has to be in the list and connected. Leave with `/exit`.
5. **The app.** You have it as a folder of source code. Type `cd` and a space in Terminal, drag the folder into the window, and press Enter. Then type `npm ci` and press Enter. When that is done, type `npm run dev`. The window opens. Leave Terminal open, as closing it ends the app.

You need no repo and no Jira. If the app shows a tour, skip it. If it asks what it may read of your Slack, press "Not now": then it reads nothing of Slack and Jira.

## 3. Have the messages sent

Do this before you turn Teams on. Answer none of them yet. Use harmless words, such as those here.

| | Who | Where | What |
| --- | --- | --- | --- |
| A | a colleague | a chat with you alone | "Can you send me the plan?" |
| B | a colleague | a group chat of three or more | "Lunch at twelve?", without mentioning you |
| C | a colleague | another group chat | "@you does Friday work?", with a real mention |
| D | a colleague | a channel | a new post, "Ideas for the spring", without a mention, and then a reply below it: "@you what do you think?" |
| E | a colleague | the same thread as D | a reply that mentions you and is longer than 1,000 characters (paste any long text) |

## 4. Turn Teams on

Click Settings at the bottom left, and find "Microsoft Teams" at the end of the part "Watcher". Read what stands there, and turn on "Read Microsoft Teams". Then click Watcher at the left. The part "Microsoft Teams" there says what a check does. The first one begins within a few minutes and takes up to ten. Stay at your Mac meanwhile: the app does not check while you are away.

When it is over, look at the list of tickets under "Waiting on your reply". Note for each line whether it is so:

- **A** is there, with your colleague's name and the message.
- **B** is nowhere.
- **C** is there, with the name of the person who mentioned you.
- **D and E** are one ticket. It shows the first post and both replies, each under the name of who wrote it. E ends early, with "Teams gave only the beginning." and "Open in Teams" under it.
- "Open in Teams" opens the right message each time.
- Nothing else is there that does not wait for you, and nothing was sent from your account in Teams.

If the panel says that something went wrong, do what it says, press "Check Teams now" once, and go on with step 6 if that does not help.

## 5. Answer one, and mark one done

1. Answer **A** in Teams, as you always do. Open **C** in the app and press "Mark done".
2. Press "Check Teams now" in the Watcher panel, and wait until the check is over.
3. **A** has left "Waiting on your reply" and is under "Other mentions" or gone from the top of the list. **C** is under "Done" and has not come back.
4. Ask the colleague of **C** to mention you there once more, and check again. **C** waits again.

## 6. Send what came of it

Press "Copy test report" in the Watcher panel, under "Microsoft Teams". It copies a text and sends nothing. "Show what was copied" lets you read it first. It says which tools were used, how long each took and what went wrong, and holds no text, name, address, id or time of a message. Copy it before you close the app, as it is gone after that.

Send that text to the person who asked you, with your notes for A to E and step 5: "as described", or what was different. **Send no picture of the app and no line from the panel:** these can have names and messages in them.

## 7. Remove everything

1. Turn off "Read Microsoft Teams" in Settings, and close the window of the app.
2. Delete the folder of source code.
3. In the Finder choose Go → Go to Folder, enter `~/Library/Application Support`, and delete the folder `tallyho` there. It has the saved messages. If you had the app under its old name, the folder is called `ticket-dashboard`.
4. Claude Code can keep a very long answer of Teams in a file of its own, and that may be outside of the folder that you have just deleted. We do not know where, so this page cannot name a place to look.
5. If you do not want the connector any more, disconnect Microsoft 365 where you added it in step 2.
