# Theme files

A theme is one JSON file of colours. Import it in [Settings → Appearance](manual.md#look-and-themes) with "Import theme…", or put it into the folder that "Open themes folder" shows. The folder is read again every time you open that page.

```json
{
  "format": 1,
  "id": "harbor",
  "name": "Harbor",
  "type": "dark",
  "author": "Sam Doe",
  "license": "MIT",
  "source": "https://example.com/harbor-theme",
  "colors": {
    "background": "#0f1720", "backdrop": "#0b1118", "surface": "#16212c", "surfaceAlt": "#1c2a37",
    "border": "#2a3b4b", "text": "#e6edf3", "textMuted": "#9fb0c0", "accent": "#e0734a",
    "accentText": "#111111", "danger": "#ff6b6b", "warning": "#f0b429", "success": "#3fb97a", "info": "#8b7cf6"
  }
}
```

## Keys

- `id`: 1 to 48 lower-case letters, digits and dashes, starting with a letter or digit. It cannot be the id of a built-in theme.
- `type`: `light` or `dark`. It decides which slot the theme appears in.
- `author`, `license` and `source` are optional. They are shown as text; `source` is never opened.
- `colors`: the 13 above are required. These are optional:
  - `glow`: the colour of a ticket with news. The accent when missing.
  - `backdropGlow`: a glow in the corners of the backdrop. None when missing.
  - `accentSoft`, `dangerSoft`, `shadow`, `bgRaised`, `statusWorkingBg`, `statusNeedsBg`, `statusTurnBg`, `statusIdle` and `statusIdleBg`: worked out from the required ones when missing.
- `terminal` (optional): `background`, `foreground`, `cursor`, `selection` and the 16 ANSI colours, all of them. Without it the terminal's colours are worked out.
- `diagram` (optional): any of `changed`, `impacted`, `running`, `done`, `queued`, `neutral`, `edge` and `group`.

The statuses use three of the colours: working is `success`, needs you is `warning`, your turn is `info`. The repo tiles get six tints turned from `accent`. A repo's path picks its tint, so a repo keeps it.

## What is checked

A file is at most 64 KB. Colours are hex only: `#rgb`, `#rrggbb` or `#rrggbbaa`. Any other key is refused, so there is no CSS in a theme. A file that fails is listed with the reason, and not loaded.

Two things only give a warning: "Low contrast" when the theme is hard to read, and "Accent matches a status colour".

**The tiles of Slack, Teams and Jira** in the list need no field. The app takes them from the theme's own `cyan`, `magenta` and `blue` of the terminal. Where one of them has another hue, as a "blue" that is a violet, or is what a status has already, it takes the nearest shade that can be told apart.
