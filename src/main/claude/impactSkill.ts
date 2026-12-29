import {
  IDEA_KINDS,
  MAX_AFFECTED,
  MAX_CHANGE_CHARS,
  MAX_GIST_CHARS,
  MAX_HEADLINE_CHARS,
  MAX_IDEAS,
  MAX_NAME_CHARS,
  MAX_REASON_CHARS,
  MAX_SAY_CHARS,
  MAX_SCENES,
  MAX_SIDE_STEPS,
  MAX_STEP_CHARS,
  MAX_WAYS,
  NO_CHANGE_WORDS,
  STEP_KINDS
} from '@shared/summary'

// The skill with which Claude finds out what a change affects, before it says so in the summary, tells the story of it, and says
// which other ways there were and what helps to know: one skill, as each description is paid for in every session. It is in the
// plugin of ticket sessions as `skills/trace-impact/SKILL.md`, and Claude Code names it `<plugin>:<name>`. One file for all sessions.

export const TRACE_SKILL_NAME = 'trace-impact'
export const TRACE_SKILL_ID = `tallyho:${TRACE_SKILL_NAME}`

/** The description is in the context of every session, so it is short. Without `allowed-tools`: the skill gives no permission. */
export const TRACE_SKILL_MD = `---
name: ${TRACE_SKILL_NAME}
description: Finds out what a code change affects, with evidence for each place. Only if you changed code. Use it before filling in impact, affected, story, ways or ideas in this ticket's dashboard summary, and again when code changed after that.
---

# Trace the impact of a change

Find what relies on the code you changed, look at each place, and report it. ${NO_CHANGE_WORDS} In both cases stop here; a story without scenes still needs its \`headline\`.

## 1. Read the real diff

Read the diff, not your memory of it, and list what changed in it: functions, return values, errors, flags, settings, fields, and texts that others match on. Leave out what teammates merged.

- Your branch began at \`git merge-base HEAD main origin/main\`. Name both, as the main here is often behind, but leave out one that does not exist. In place of \`main\` take the default branch, which \`git symbolic-ref refs/remotes/origin/HEAD\` names.
- \`git diff <commit>\` against that commit is your change, \`git status --short -uall\` lists every new file, and \`git show <commit>:<file>\` has the old code.

## 2. Find who relies on each one

Where you have the tool \`code\`, ask it first: \`ask\` \`users\` with the name lists who uses it, with the line of each place. It is of your own folder, as it is now.

- What it says is sure can be taken as a place to look at. What it lists apart, as named and explained by no link, is one to look at too.
- "No use found" does not mean that nothing relies on it. It is no evidence for \`safe\`.
- It finds candidates. Reading the code decides.

Then search, also when you do not have the tool or it fails, for what it cannot see: the name in strings, settings, registrations, tests, docs and scripts, and other services that call this code or read what it writes.

## 3. Ask what is different there now

Open each place and compare before and after. Do it for normal input, and for empty, missing, old and failing input.

## 4. Give each place one result

- \`changes\`: something is different there, on purpose or not.
- \`safe\`: you looked, and it stays the same. Never without evidence.
- \`unclear\`: you could not check it from here, or you found it and did not look at it. Say so in \`what\`: how many you looked at, and what would settle it. A place of several callers is \`safe\` only when you looked at all of them.

## 5. Write it for a reader who does not know the code

Send the whole list as \`affected\` with \`update_summary\`: at most ${MAX_AFFECTED} places, \`unclear\` and \`changes\` before \`safe\`, each text at most ${MAX_CHANGE_CHARS} characters. Callers that are one thing to the reader are one place. An empty list means that you looked and found nothing: say in \`impact\` what you searched for.

- \`place\`: what it is and does, not the name of a function. \`effect\`: the result of step 4.
- \`what\`: what is different there now, or why nothing is.
- \`evidence\`: how you know, such as a test that ran, a file and line you read, or what you searched for.
- \`from\`: the changed file it comes from; left out when it is all of them. \`file\` and \`line\`: where the place is, if it is in this repository.

Good:

\`\`\`json
{"place":"Nightly export","effect":"changes","what":"Tries a failed upload three times, so a bad night ends up to a minute later","from":"src/lib/retry.ts","file":"src/jobs/export.ts","line":42,"evidence":"Read export.ts:42; the test \\"gives up after three tries\\" passes"}
\`\`\`

Bad, as it names a function and says "safe" without evidence. Look, or say that it is unclear:

\`\`\`json
{"place":"formatRow()","effect":"safe","what":"Should be fine"}
\`\`\`

Then write \`impact\` from this list: the risks, and how to roll the change back.

## 6. Tell the story of it

The dashboard plays \`story\`: a situation as it went before the change, and as it goes now. Tell it from the code you read, old and new, with no step that the code does not do.

- \`headline\`: what is different now, in one plain sentence of at most ${MAX_HEADLINE_CHARS} characters.
- \`scenes\`: at most ${MAX_SCENES} situations in which somebody would notice the change. After a clean-up nobody would: send an empty list, and a headline that says so.
- \`when\`: the situation, in 2 to 6 plain words, at most ${MAX_STEP_CHARS} characters. \`steps\`: in the order they happen, at most ${MAX_SIDE_STEPS.both} of \`both\`, ${MAX_SIDE_STEPS.before} of \`before\` and ${MAX_SIDE_STEPS.after} of \`after\`.
- \`side\`: \`both\` for the steps that are the same before and now, which come first; then \`before\` for how it went on, and \`after\` for how it goes on now.
- \`text\`: 2 to 6 plain words, at most ${MAX_STEP_CHARS} characters. \`say\`, on every step: one plain sentence, shown while it plays, at most ${MAX_SAY_CHARS} characters.
- \`kind\`: the picture, one of ${STEP_KINDS.map((k) => `\`${k}\``).join(', ')}.
- \`outcome\`: \`good\` or \`bad\`, only where it ends well or badly. \`file\`: the changed file, on each step that it causes.

\`\`\`json
{"headline":"One failed upload no longer loses the nightly export","scenes":[{"when":"Storage fails once","steps":[
  {"side":"both","kind":"start","text":"The nightly export starts","say":"Each night the job uploads one report."},
  {"side":"both","kind":"service","text":"Storage fails","say":"Storage does not answer the first upload."},
  {"side":"before","kind":"lost","text":"The report is lost","say":"The job stopped at the first failure.","outcome":"bad"},
  {"side":"after","kind":"again","text":"It tries again","say":"Now it tries up to three times.","file":"src/lib/retry.ts"},
  {"side":"after","kind":"done","text":"The report is saved","say":"The second try works, and nobody has to do anything.","outcome":"good"}
]}]}
\`\`\`

## 7. Say which other ways there were, and what helps to know

The user wants to learn from the change. Tell it from this conversation and the code, and send both lists whole.

\`ways\`: the one that the code now goes, and the others that are real choices here, at most ${MAX_WAYS} in all. Never make one up to fill the list: if there was only one real way, send an empty list.

- \`name\`: the way in 2 to 6 plain words, at most ${MAX_NAME_CHARS} characters. \`gist\`: one line, the way in short or what speaks against it here, at most ${MAX_GIST_CHARS} characters. \`isTaken\`: true only for the way that the code now goes.
- \`weighed\`: \`working\` only if this conversation shows that you considered the way before you decided. Everything else is \`afterwards\`, also when in doubt.
- \`pro\`: what speaks for it. \`con\`: why not, as the reason that decides it here and not a general drawback; of the way that was taken, what it costs. \`rightWhen\`: when it would be the right one. Each longer text at most ${MAX_REASON_CHARS} characters.

\`ideas\`: at most ${MAX_IDEAS}, each one that the reader will meet again elsewhere, told by this change, in words for somebody who does not know the code. If nothing needs explaining, send an empty list.

- \`name\`: the idea in 2 to 6 plain words, at most ${MAX_NAME_CHARS} characters. \`what\`: two sentences, the idea and what it does in this change. \`deeper\`: its usual name, how the code does it, where it ends. \`file\` and \`line\`: where it can be seen. Each longer text at most ${MAX_REASON_CHARS} characters.
- \`kind\`: the picture, one of ${IDEA_KINDS.map((k) => `\`${k}\``).join(', ')}. \`twice\` is for what may safely happen twice, \`gate\` for a check that lets only some through.

\`\`\`json
{"ways":[
  {"name":"Try again up to three times","gist":"A short wait, then the same upload once more","isTaken":true,"weighed":"working","pro":"Most failures of the storage are over in seconds","con":"A bad night ends up to a minute later"},
  {"name":"Put failed uploads in a queue","gist":"Nothing here would empty the queue","isTaken":false,"weighed":"working","pro":"Survives a long failure","con":"The app has no worker, so it would need a new service for one file a night","rightWhen":"Many jobs upload, or failures last for hours"},
  {"name":"Run the export again by hand","gist":"Somebody would have to notice first","isTaken":false,"weighed":"afterwards","con":"The report is read at six, before anybody is there"}
],"ideas":[
  {"name":"Safe to do twice","kind":"twice","what":"When an answer gets lost, the report is uploaded a second time. That is harmless here because it always has the same name.","deeper":"The usual name is idempotent. With the time in its name there would be two reports.","file":"src/jobs/export.ts","line":42}
]}
\`\`\`
`
