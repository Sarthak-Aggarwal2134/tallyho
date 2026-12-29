# The guide: the list of features, the tour, "Show me", what is new

## What it does

The tour shows a new user the way of one ticket in eight steps, from the first message to done. The guide behind "?" has every feature, each with a "Show me", and a card says once what is new to somebody who has seen an older guide.

## Files

- `src/renderer/src/onboarding/features.ts`: the list (`FEATURES`) and its groups. The only place with words about features.
- `src/renderer/src/onboarding/way.ts`: the steps of the tour (`WAY`), with a last card that is no step.
- `src/renderer/src/onboarding/tourSteps.ts`: what a card needs (`Step`; a feature is one too), and what is made from the list: `TOUR_VERSION`, `newSince()`, `shouldAutoStart()`.
- `src/renderer/src/onboarding/useTour.ts`: a walk over the window (`tourStore`): the tour, or one feature. It saves what was seen.
- `src/renderer/src/onboarding/Tour.tsx`: the spotlight and the card of a walk.
- `src/renderer/src/onboarding/Guide.tsx`, `src/renderer/src/onboarding/useGuide.ts`: the guide, and the way from it into a walk and back.
- `src/renderer/src/onboarding/NewsCard.tsx`: the card under the list. `src/renderer/src/onboarding/Keys.tsx`: the keys of a feature. `src/renderer/src/styles/guide.css`: the look of all three.
- `src/renderer/src/assets/way/`: the large pictures of the tour, one for a light theme and one for a dark one, 560 x 350 px on the card and twice that in the file. `src/renderer/src/assets/tour/`: the small ones of the guide, 352 x 198 px.
- `scripts/tour-pictures.mjs` takes all pictures anew from the preview, also those of the README and the manual (`docs/screenshots/`, the recipes `doc-…`, most of them those of the tour); `scripts/tourRecipes.mjs` says how each comes about, `scripts/previewBrowser.mjs` is the window for it. The one ticket of the tour is in `src/renderer/src/preview/demoWay.ts` (`?way=open`, `asks`, `done`).

## How it works

1. An entry has a group, a title, a body, its keys, the `data-tour` of its place (`anchor`), a sentence that says how to get there (`away`), and `since`, the number of the guide that had it first.
2. A step of the tour says first what the user gets, then the one thing to press. Its place is lit when it is on screen, with what it is for in it (`holds`): an empty list is not lit. A tab or a button is only the way in (`isDoor`): the card beside it has the large picture too. Without its place, or without room beside it, the card stands in the middle with the picture. The tour is mostly seen in an empty app, so that is the usual case.
3. `TOUR_VERSION` is the highest `since`. `onboarding.tourSeen` in the settings is the number that the user has seen:

| `tourSeen` | The window shows |
| --- | --- |
| 0 | the tour, once there is a repo or a ticket |
| lower than `TOUR_VERSION` | the card "New since you last looked" with the three most useful things (`MOST_USEFUL` in `NewsCard.tsx`) and how many more there are, once, and a dot on "?". "Open the guide" opens it at those that are new |
| the same or higher | nothing by itself |

4. The tour ends with the highest number saved, also when it was skipped. For somebody who has seen an older guide the tour saves nothing, as it has only some of what is new. Opening the guide and closing it does.
5. That the card was shown is kept in `td.newsTold` of the window, not in the settings: "Not now" says nothing about having looked.
6. "Show me" closes the guide and starts a walk with one step. Its card leads back to the same line of the guide. When the place is not on screen, the card stands in the middle with its picture and `away`.
7. Below 900 px there is no rail and so no "?", no dot and no card about news: Settings → About opens the guide. No place is lit there, and an entry with `wideOnly` says that it needs a wider window.

8. The first minutes, in their order: the welcome with the set-up check (`FirstRun.tsx`: a page of its own, in the middle of the room, with the picture of the tour's first step; "Your first ticket" has the same form with the picture of Start), the first repo or a ticket by hand, the tour, the question about Slack, and the page "Your first ticket". Each says what comes next, the tour on its last card (`afterTour()`). The tour comes before the question, so that somebody knows by then what the app wants to look into Slack for. Before the first ticket there is no terminal, whatever the layout, and no question about meetings. On the welcome the picture is unseen while the check looks, and when something is missing the list of what is missing takes its place: the words and buttons never move. Below 660 px of room there is one column and no picture (`styles/setup.css`).

## What must stay true

- **A feature that the user can see has its entry in the same commit.** `tests/renderer/features.test.tsx` holds what a test can: each heading of `docs/details.md` has an entry or a reason why not, each `anchor` is in the real window, no id is there twice.
- **A new entry takes the highest `since`, or one more when somebody may have seen the guide with that number.** With the same one it is never told to them.
- **No two entries say the same,** and what goes together stands together: a heading of `docs/details.md` can share an entry with another one (`TOLD_IN` in `tests/renderer/features.test.tsx`). In a group the most useful comes first.
- **Every sentence is true of the code as it is.** No test can hold that: check it when you write it, and when you change the feature.
- **The ticket of the tour is one, and made up,** in the words and in each picture: refunds that fail for printed gift cards. 45 words a step at most, and each names something to press. `tests/renderer/tourSteps.test.ts`.
- **A lower number is never saved.** Version 1.1 shows its tour for a number under 1, so it stays quiet too. `tests/renderer/guide.test.tsx`, `tests/renderer/tourSteps.test.ts`.
- **A walk only points.** It opens, chooses, unfolds and saves nothing but `tourSeen`. It may scroll Settings, which is longer than the window, and shows a hidden sidebar over the page while it points into it ([sidebar-hidden.md](sidebar-hidden.md)). `tests/renderer/tour.test.tsx`, "never changes layout"; `tests/renderer/guide.test.tsx`.
- **The card about news comes last and is in nobody's way:** after the welcome, the tour, the question about Slack and any dialog, never in a test run, and only with the window in front and the sidebar in sight. It has a place of its own under the list, is no dialog, and takes no keyboard. `tests/renderer/guide.test.tsx`, "what is new".
- **An Enter that is held down does nothing on a card.** It came from the button that opened it, and would run through all steps and save them as seen. `tests/renderer/guide.test.tsx`.
- **The keyboard goes back to where the guide was opened,** also after a walk from it: the guide is closed first (`leaveFor()`), or the walk would remember a button that is gone. `tests/renderer/guide.test.tsx`.
- **Of Teams the guide has one entry,** which says that it is off at first and not yet tried with a real account. It is the one place outside Settings that names Teams to somebody who did not turn it on. `tests/renderer/features.test.tsx`.

## Traps

- **The effects of a child run before those of its parent.** `Dialog` gives the keyboard to its first field, so the way back to a line is an effect around the dialog (`OpenGuide()`), not in it.
- **Nothing fails when the window changes and the pictures do not.** After a change of the look run the script, and look at what `--sheet` gives. A recipe that no longer finds its place fails, and one that finds another place does not. An entry above guide 1 needs a picture too, unless a picture would show nothing that its words do not say (`tests/renderer/features.test.tsx` names those). 8 KB on average is the limit for a small one, 60 KB for a large one. The script ends with an error when an entry has no recipe.
- **A small picture takes little of the window,** mostly 400 to 640 px of it, or its words cannot be read at 352 px. A picture of a whole window of its own takes more. Where the window at 1280 makes something too wide, the recipe has a narrower window.
- **Two entries can have one place,** as the search and the list do. The spotlight then stays where it is from one to the next.

## How to check it

- `npx vitest run --project renderer tests/renderer/features.test.tsx tests/renderer/guide.test.tsx tests/renderer/tour.test.tsx tests/renderer/tourSteps.test.ts`
- `/preview.html?tour=1` for a new user, `?news=1` for somebody who has seen an older guide. In a browser `td.newsTold` stays: remove it to see the card again.
- Look at 1280x800 and at 420 px (Settings → About → "Open the guide"), dark and light, and go through it with the keyboard alone.
