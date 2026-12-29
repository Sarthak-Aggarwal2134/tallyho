# Going back to an older version

There are no releases yet: an older version is an earlier commit. Version 1.1, from before the Slack threads, is `2a3eeca`. What follows was tried with that one.

## The way there

1. Turn off "Watch Slack and Jira" in Settings, then quit the app. Version 1.1 does not know your answer about Slack and searches private channels as soon as it starts, unless the watcher is off. With it off, your checks also go on later from where they stop now, even without the copy. And version 1.1 does not notice another open copy of the app.
2. Copy the data folder, and keep the copy: it is your way back. It is called `tallyho`, or `ticket-dashboard` if you had the app under its old name, and it is in `~/Library/Application Support` on macOS and in `~/.config` on Linux.
   If yours is called `tallyho`, name the copy `ticket-dashboard` and leave it beside it: an older version looks only there. Your Jira sign-in is not readable there, so sign in once more.
3. Check out the old commit, then [install and start it](../README.md#start).

It works on the same data, and has all your tickets and sessions. Slack threads that were merged, or attached to a Jira ticket, are tickets of their own again.

A ticket whose worktree was removed keeps its folder's name and its session. Version 1.1 offers Resume for it, and then says "The working folder is gone": it cannot make the folder again, nor start such a ticket anew. Make it yourself, with `git worktree add .claude/worktrees/<ticket-key> <branch>` in the repo: then Resume works there. (This paragraph is read from its code, not tried.)

Leave the watcher off there. Its checks also find less: they look for mentions, but not for direct messages or for your own answers, and a second request in a thread that has a ticket is dropped.

## The way back

1. Quit version 1.1.
2. Move its data folder away, and put your copy in its place. If yours is called `tallyho`, moving `ticket-dashboard` away is all: the newer version goes on with the old folder as long as there are tickets or settings in it.
3. Check out the newer version, then install and start it.
4. Turn the watcher on again: the copy has it off as well.

The checks then go on from where they had stopped before you left: the last three days by themselves, and older ones when you click "Read them" in the Watcher panel. What you did in version 1.1 is missing: tickets you made, started or finished there, and settings. Branches and worktrees from that time are still in your repos. The numbers of Slack tickets (SLACK-…) and of your own (TD-…) are given out again, so Start can say that a ticket's folder "is already a worktree": remove that one in Worktrees, which keeps its branch. If that is refused for unpushed commits, rename the branch of a Slack ticket before you push it, as version 1.1 named it after the message.

**Without the copy** you keep what you did in version 1.1. If the watcher was off there, the checks go on from the same place, once you turn it on again. If it was on, they go on from version 1.1's last check, and what that did not look for is never read: direct messages, second requests and your own answers from those days. They are only in Slack.

But version 1.1 drops what it does not know from each ticket that it changes. It changes one when you start, resume or finish it, and when Jira has something new about it. The next checks read the channel threads of those tickets again, if they are still open. This is lost:

- The saved conversation of direct messages, and of tickets you marked done there.
- The epic of a Jira ticket. The next Jira list that has the ticket brings it again.
- That a ticket or a message is in To do. Version 1.1 also closes a to-do that is done in Jira.
- That you gave a thread a ticket of its own. It goes back to its Jira ticket, or to its conversation of direct messages.
- That a repo's setup command still has to run in a new worktree.
- The model and the effort you chose for a ticket.
- The branch and the last commit that the app noted for a ticket. The newer version notes them again after the ticket's next turn.
- That a ticket's folder was made again and Claude has not been told yet.
- That a ticket's worktree was removed on purpose. Until it is started again, news from Jira that it is done then only says so, and leaves it open.
- That you turned on Microsoft Teams, once you change any setting there: turn it on again in the newer version. Tickets from Teams stay. Version 1.1 shows them as tickets from Slack, and does not open their links.
- Once you change any setting there, the theme or the layout too: the switch "Keep the Mac awake while Claude works", the model and effort for new tickets, and your answer to what the checks may read of your Slack. With the watcher on, the app asks again, and no check runs before you answer.

One request can go out of sight. Of several tickets for one person's direct messages, an open one can end up hidden behind one that you marked done there. Look in Slack for what that person wrote.

A newer version keeps a setting in `settings.json` that it does not know, and tells you once. Version 1.1 does not.

## The copies the app makes

When the app starts and finds duplicate tickets to merge, it first copies the folder `tickets` to `tickets.bak-<time>`, also in the data folder, and says so. Such a copy only shows the list of that day. Everything since is missing in it, your own tickets and sessions too, so it is no way back.

Of these copies the oldest and the three newest stay. The app removes the others when a new one is complete. It touches only folders that it made itself: rename one, and it stays.
