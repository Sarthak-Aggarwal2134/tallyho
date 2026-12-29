# Fonts

**Why.** The app asked for `ui-monospace`, which Chromium does not know, so the terminal and all small labels were drawn in Menlo, a font of 2009. The user wants a better one, and to choose it.

**What was chosen, and why.** JetBrains Mono is the new code font. There is no real poll among developers, so installs on Macs were counted (Homebrew, 365 days to 25 Dec 2026, all variants of a family): JetBrains Mono 205,900, Meslo 83,100, Fira Code 74,200, Hack 59,400. The text font stays Apple's own: it is made for this screen, and Inter and Geist are wider.

**Settings, Appearance.** Each pick shows at once, is saved at once and has Undo, as a theme has.
- **Code font**, for the terminal, keys, times, labels and code: JetBrains Mono (default), Geist Mono, Fira Code, Menlo, or one that is installed on this Mac.
- **Text font**, for everything else: System (default), Inter, Geist, or an installed one.
- **Terminal text size**: 11 to 18, default 13.

**Rules.**
- The fonts ship inside the app. Nothing is fetched. Each is under the SIL Open Font License, whose text ships with it.
- No ligatures: in a terminal and in a key each character is to be seen as it was typed.
- A font that is gone, or a name that is no font, falls back to Menlo or the system font, and Settings says so. The setting is kept.
- A font name from a settings file is data: only letters, digits, spaces and `. _ - +`, at most 80 characters, and it stands in quotes in CSS.
- A theme file cannot choose a font.

**Approaches.** (1) Ship four families and offer the installed ones: chosen. (2) Only name fonts that the user must install: nobody would see the better font. (3) Load them from the web: a call to the outside, and nothing without a network.

**Not now.** Size of the text outside the terminal, line height, ligatures as a switch, a font for each theme.
