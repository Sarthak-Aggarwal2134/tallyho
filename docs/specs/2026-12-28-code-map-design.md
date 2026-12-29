# The code map: a picture that needs no Claude

**Turned down by the user on 28 December 2026, before anything was built:** files and folders are not what they want to see, but the service that changed, what goes in and what comes out. The service board takes its place. What stays true of this page: without a story the tab had no picture, and why a refresh cannot always help (decision 6).

## Why

The Graph tab has two views, and on real tickets neither is a picture that somebody can take in.

- **Change** plays a story, but only once Claude has told one. On the user's own data no ticket had a story, so the tab showed a sentence, a button and a list.
- **All code** draws up to 240 functions and scales them until they fit. With 24 changed pieces and 302 around them no name can be read.

What was asked for: the graph of the code as easy to take in as the story, and a window for it alone.

## What it is

Three columns, read from left to right: **What changed**, **Who uses it directly**, **One step further**. The app draws them from git and the code graph. It asks no model and costs nothing.

- **A circle is a file or an area.** An area is a folder; the number in it is how many of its files are meant. Tests are one area of their own. "May be affected" is one, with a dashed line: files that use a class of which another part changed.
- **At most seven rows in a column** (nine in its own window). What is left is the last row, with its number, and it opens. More than seven changed files stand there by folder too.
- **Text keeps its size.** Nothing is ever scaled to fit. In a narrow column the three stand one below the other, without lines.
- **A click opens an area:** the changed files that it goes back to, its files, and where exactly in them. "Everything" leads back, and so does Esc.
- **Pointer or keyboard on a circle** brings out what it hangs together with, and dims the rest.
- **One sentence on top** says it in words: "4 files changed. 16 use them directly, 8 more are one step further."
- **It plays:** the change, who uses it, one step further, with a dot on each line and a sentence for each changed file. Once by itself, when it is first in view for this change; then only on a click. With reduced motion it is the finished picture.

## Decisions

1. The switch says **Story** and **Code map**. The setting stays `graphShows` with its values, so whoever had All code gets the map.
2. **Without a story the map stands in its place** under Story, above the button that asks Claude for one. The first sight of the tab is always a picture, as soon as something changed.
3. **The old drawing stays, one step away:** "Every function" under the map opens it with its three layouts. It is for looking something up.
4. **A window of its own for the map alone** (kind `code`): "Own window" opens what is on screen, so from the map it is that one, without the switch and with more rows. The story keeps the window that there was.
5. **The words are only as sure as the graph.** "Nobody else uses it" only where the graph knows all that changed. Else "The graph cannot tell who uses it".
6. **Refresh is offered only where it helps.** A graph is built from the main folder, so for a branch it can stay approximate whatever one does. Then it says so, quietly, and asks for nothing. What graphify prints of its own (a tip about a key for a paid service) is not shown.

## Not now

Claude's own findings on the map (they stand under the story); a map of the whole repository.

## What must stay true

- No name of a file, folder or function is ever anything but text.
- Every file that the graph found is counted somewhere, and can be reached.
- The numbers in the sentence, the circles and the opened areas agree.
- Nothing is written in the ticket's folder, and nothing is asked of a model.
