# The optimisation review

Asked for on 25 December 2026: once everything is built, one look over the whole app for fewer errors, good system prompts, a good set of skills for every use, and no waiting that the user feels. This page says what is looked at. Nothing is changed without a number or a shown fault before it.

## 1. Speed the user feels

Measured in the real app with a throwaway profile and 50, 200 and 1,000 tickets, before and after:

| Moment | Goal |
| --- | --- |
| Start of the app until the list can be used | under 1.5 s |
| Click on a ticket until its page stands | under 100 ms |
| A letter typed in the terminal or the search | under 50 ms |
| Longest stretch in which the window does not answer | under 50 ms |
| "Start" until Claude Code's prompt, without Claude Code's own share | under 1 s |
| Memory after a day with ten sessions | no steady growth |

Also: what is drawn again without need, files read or written too often, and the size of what the window loads at the start.

## 2. Fewer errors

- Every place where an error is caught: is it said, does it lose something, does it try again for ever?
- What happens without network, with a full disk, with a killed process, with damaged files, after sleep.
- Code that exists twice, files that do too much, code nobody uses. `graphify` and the pages in `docs/architecture/` show where.
- Tests that fail by chance on a busy Mac, and what the slow ones cost.

## 3. System prompts

- Each prompt the app gives Claude Code: is every sentence needed, is it clear, does it say what comes from others?
- Tried on a fixed set of invented tickets, old wording against new: is the result right, how many tokens, how long.
- The same for the checks: messages found, false finds, cost.

## 4. Skills for each use

A small set of skills that come with the app, loaded only when they fit, instead of longer prompts for everybody. A first list, to be decided with the user:

| Ticket | Skill |
| --- | --- |
| A question in Slack or Teams | find the answer in the code, draft a reply, never send it |
| A bug | show it first, find the cause, then fix it with a test |
| A feature | short plan, wait for a yes, build in steps |
| Looking into something | what was looked at, what was found, what is unsure |
| Testing | a plan of steps, and what each one showed |
| A review of someone's change | what it does, what could break, how it was checked |

Before writing any: which skills does the user already have, so that nothing is there twice or gets in their way.

## How it runs

Four short looks side by side, one for each part, each with numbers and a list by benefit and effort. Then the user picks. Then one batch for each part, with the same measurement after it.
