// Built-in themes. Light, Dark and Thread are our own, from the approved mockups in docs/mockups/v1.1/
// (Light and Dark: the `.m.light` and `.m.dark` blocks of visual-direction-mix.html; Thread: `.m.thread` in
// visual-direction-thread.html). Where a mockup value fails a contrast floor or matches a status colour, it is
// adjusted as little as possible; the comments name the mockup value. The twelve named themes follow, each from its
// published palette with its source and licence recorded (and THIRD_PARTY_NOTICES.md); every deviation is commented.
import type { Theme } from '../theme'

const AUTHOR = 'Tallyho'

const light: Theme = {
  format: 1,
  id: 'light',
  name: 'Light',
  type: 'light',
  author: AUTHOR,
  colors: {
    background: '#ffffff',
    // The mockup's pastel gradient (#d3dbff → #e3d6f7 → #f6dccf): its middle stop, with the warm end as the glow.
    backdrop: '#e3d6f7',
    backdropGlow: '#ff9a66',
    surface: '#f5f4f8',
    surfaceAlt: '#efeaff',
    border: '#ece9f2',
    text: '#221c33',
    // Mockup #6d6585 is 3.95:1 on the backdrop the sidebar sits on, and #635c79 falls to 4.2:1 where that glows.
    textMuted: '#5e5874',
    accent: '#221c33',
    accentText: '#ffffff',
    // The accent is near black, which does not glow on a light page: the violet of "Your turn" does.
    glow: '#6750e0',
    danger: '#b42318',
    // Mockup #e8962a (2.38:1 on white), #1d8a52 and #7d69e8 are dot colours; they are chip text too.
    warning: '#965b10',
    success: '#197b49',
    info: '#6750e0',
    statusWorkingBg: '#e2f6ea',
    shadow: '#3c285a1f'
  },
  // Light themes get a light terminal (§6b item 1); "Keep the terminal dark" swaps in Dark's.
  terminal: {
    background: '#f7f6fa',
    foreground: '#221c33',
    cursor: '#221c33',
    selection: '#dcd6ea',
    black: '#221c33',
    red: '#b42318',
    green: '#197b49',
    yellow: '#8a5a00',
    blue: '#2c5cc5',
    magenta: '#6750e0',
    cyan: '#0b6f85',
    white: '#d9d5e3',
    brightBlack: '#635c79',
    brightRed: '#d1242f',
    brightGreen: '#1f9158',
    brightYellow: '#9e6a03',
    brightBlue: '#3b6fe0',
    brightMagenta: '#8063f0',
    brightCyan: '#1286a0',
    brightWhite: '#f5f4f8'
  }
}

const dark: Theme = {
  format: 1,
  id: 'dark',
  name: 'Dark',
  type: 'dark',
  author: AUTHOR,
  colors: {
    background: '#0f0e14',
    // The mockup's indigo-to-ember gradient (#16142a → #1a1426 → #22170f): its middle stop, with an ember glow.
    backdrop: '#1a1426',
    backdropGlow: '#b4561f',
    surface: '#16161d',
    surfaceAlt: '#1c1930',
    border: '#ffffff12',
    text: '#ecebf2',
    textMuted: '#9690a8',
    // Mockup #9be2b0 is also its working colour; the accent moves toward aqua so it never reads as a status.
    accent: '#88e0d8',
    accentText: '#0b0b0e',
    danger: '#f97066',
    warning: '#f0c36a',
    success: '#9be2b0',
    info: '#b3a6ff',
    shadow: '#00000073'
  },
  terminal: {
    background: '#09080d',
    foreground: '#dcd7ea',
    cursor: '#efeaff',
    selection: '#2f2a42',
    black: '#1c1a26',
    red: '#f97066',
    green: '#9be2b0',
    yellow: '#f0c36a',
    blue: '#8ab4ff',
    magenta: '#b3a6ff',
    cyan: '#88e0d8',
    white: '#dcd7ea',
    brightBlack: '#8f87a8',
    brightRed: '#ff9a92',
    brightGreen: '#bdf0cc',
    brightYellow: '#f7d896',
    brightBlue: '#b0cbff',
    brightMagenta: '#cec6ff',
    brightCyan: '#b0ece6',
    brightWhite: '#f4f1fb'
  }
}

const thread: Theme = {
  format: 1,
  id: 'thread',
  name: 'Thread',
  type: 'dark',
  author: AUTHOR,
  colors: {
    background: '#0d0b0b',
    backdrop: '#060505',
    backdropGlow: '#ff4020',
    surface: '#131010',
    surfaceAlt: '#191211',
    border: '#ffffff12',
    text: '#f2eeec',
    textMuted: '#9b928e',
    accent: '#ff4a2b',
    // Mockup #fff is 3.35:1 on the accent; the panel's near-black is 5.86:1.
    accentText: '#0d0b0b',
    danger: '#ff6b81',
    warning: '#ffc857',
    success: '#7fe0a5',
    info: '#a99bff',
    shadow: '#000000a6'
  },
  terminal: {
    background: '#080606',
    foreground: '#d9d3d0',
    cursor: '#f2eeec',
    selection: '#3a1d18',
    black: '#1a1514',
    red: '#ff6b81',
    green: '#7fe0a5',
    yellow: '#ffc857',
    blue: '#8fb3ff',
    magenta: '#a99bff',
    cyan: '#7fd8d8',
    white: '#d9d3d0',
    brightBlack: '#8a807c',
    brightRed: '#ff94a3',
    brightGreen: '#a6ecc0',
    brightYellow: '#ffd98a',
    brightBlue: '#b3cbff',
    brightMagenta: '#c9c0ff',
    brightCyan: '#a8e8e8',
    brightWhite: '#f7f3f1'
  }
}

// The named themes. Colours come from each palette's published values (the links in `source`); terminals use the
// published 16 ANSI colours. Status colours map each palette's own green, amber and violet or blue; the accent is
// its signature highlight. Layout shades a palette does not define (backdrop, surface, surfaceAlt, border) are its
// neighbouring published shades, or a step darker or lighter of them for Nord, Solarized, Tokyo Night and GitHub.
// Only values that failed a contrast gate differ from the published ones, and each says so in the comment above it.
// High Contrast Dark and Light are our own.
const MIT = 'MIT'

const dracula: Theme = {
  format: 1,
  id: 'dracula',
  name: 'Dracula',
  type: 'dark',
  author: 'Zeno Rocha and the Dracula Theme contributors',
  license: MIT,
  source: 'https://github.com/dracula/dracula-theme',
  colors: {
    background: '#282a36',
    backdrop: '#191a21',
    surface: '#21222c',
    surfaceAlt: '#343746',
    border: '#44475a',
    text: '#f8f8f2',
    // Published #6272a4; ours #9a9ec0 (same hue): muted text must reach 4.5:1 on every surface and the backdrop.
    textMuted: '#9a9ec0',
    accent: '#ff79c6',
    accentText: '#282a36',
    // Published #ff5555; ours #ff6161 (same hue): error text must reach 4.5:1 on the background and its tinted fill.
    danger: '#ff6161',
    warning: '#ffb86c',
    success: '#50fa7b',
    info: '#bd93f9',
    // Derived default #303445: tint weakened so chip text reaches 4.5:1.
    statusIdleBg: '#2e313e',
    // Derived default #4a313b: tint weakened so chip text reaches 4.5:1.
    dangerSoft: '#352d38'
  },
  terminal: {
    background: '#282a36',
    foreground: '#f8f8f2',
    cursor: '#f8f8f2',
    selection: '#44475a',
    black: '#21222c',
    red: '#ff5555',
    green: '#50fa7b',
    yellow: '#f1fa8c',
    blue: '#bd93f9',
    magenta: '#ff79c6',
    cyan: '#8be9fd',
    white: '#f8f8f2',
    brightBlack: '#6272a4',
    brightRed: '#ff6e6e',
    brightGreen: '#69ff94',
    brightYellow: '#ffffa5',
    brightBlue: '#d6acff',
    brightMagenta: '#ff92df',
    brightCyan: '#a4ffff',
    brightWhite: '#ffffff'
  }
}

const nord: Theme = {
  format: 1,
  id: 'nord',
  name: 'Nord',
  type: 'dark',
  author: 'Sven Greb and the Nord contributors',
  license: MIT,
  source: 'https://github.com/nordtheme/nord',
  colors: {
    background: '#2e3440',
    backdrop: '#242933',
    // Our own layout shades: nord1 for surfaceAlt (published nord2 #434c5e left muted text under 4.5:1) and a step darker for surface.
    surface: '#353c4a',
    surfaceAlt: '#3b4252',
    border: '#4c566a',
    // nord4 (Nord's own UI text) rather than nord6, so muted text can sit below it with a clear gap.
    text: '#d8dee9',
    // Published nord3 #4c566a is 1.7:1 on the background; ours is a lighter nord3/nord4 grey that reaches 4.5:1 on every surface.
    textMuted: '#a9b1c3',
    accent: '#88c0d0',
    accentText: '#2e3440',
    // Published #bf616a; ours #d68f98 (same hue): error text must reach 4.5:1 on the background and its tinted fill.
    danger: '#d68f98',
    warning: '#ebcb8b',
    // Published #a3be8c; ours #acc79e (same hue): success text and marks must reach 4.5:1 on chips and 3:1 on surfaces.
    success: '#acc79e',
    // Published #b48ead; ours #ba9ab3 (same hue): info text and marks must reach 4.5:1 on chips and 3:1 on surfaces.
    info: '#ba9ab3',
    // Derived default #41414f: tint weakened so chip text reaches 4.5:1.
    statusTurnBg: '#363947',
    // Derived default #323946: tint weakened so chip text reaches 4.5:1.
    statusIdleBg: '#343a47',
    // Derived default #453b47: tint weakened so chip text reaches 4.5:1.
    dangerSoft: '#373844'
  },
  terminal: {
    background: '#2e3440',
    foreground: '#d8dee9',
    cursor: '#d8dee9',
    selection: '#434c5e',
    black: '#3b4252',
    red: '#bf616a',
    green: '#a3be8c',
    yellow: '#ebcb8b',
    blue: '#81a1c1',
    magenta: '#b48ead',
    cyan: '#88c0d0',
    white: '#e5e9f0',
    brightBlack: '#4c566a',
    brightRed: '#bf616a',
    brightGreen: '#a3be8c',
    brightYellow: '#ebcb8b',
    brightBlue: '#81a1c1',
    brightMagenta: '#b48ead',
    brightCyan: '#8fbcbb',
    brightWhite: '#eceff4'
  }
}

const solarizedLight: Theme = {
  format: 1,
  id: 'solarized-light',
  name: 'Solarized Light',
  type: 'light',
  author: 'Ethan Schoonover',
  license: MIT,
  source: 'https://github.com/altercation/solarized',
  colors: {
    background: '#fdf6e3',
    // Published base2 #eee8d5 under base01 muted text is 4.4:1 (the sidebar's ground); a step lighter reaches 4.5:1.
    backdrop: '#f3eddc',
    // Our own, lighter than base2 (#eee8d5): base01 muted text on base2 is 4.4:1, below 4.5.
    surface: '#f8f2e0',
    surfaceAlt: '#f3eddc',
    border: '#d9d2bd',
    // Published base01 #586e75 (body text); base02 #073642 so muted text (base01) can sit below it with a clear gap.
    text: '#073642',
    // Published base1 #93a1a1 is 2.5:1 on the background; a base01 step darker (#586e75 is 4.3:1 on the shell's soft fill) reaches 4.5:1 everywhere.
    textMuted: '#52666d',
    // Published base blue #268bd2 gives 3.7:1 with white text; darkened a step (same hue) to reach 4.5:1.
    accent: '#1f78b8',
    // Published #fdf6e3; ours #ffffff (same hue): label on the accent must reach 4.5:1.
    accentText: '#ffffff',
    // Published #dc322f; ours #cf2623 (same hue): error text must reach 4.5:1 on the background and its tinted fill.
    danger: '#cf2623',
    // Published #b58900; ours #856900 (same hue): warning text and marks must reach 4.5:1 on chips and 3:1 on surfaces.
    warning: '#856900',
    // Published #859900; ours #696f00 (same hue): success text and marks must reach 4.5:1 on chips and 3:1 on surfaces.
    success: '#696f00',
    // Published #6c71c4; ours #5e63bd (same hue): info text and marks must reach 4.5:1 on chips and 3:1 on surfaces.
    info: '#5e63bd',
    // Derived default #f1edcc: tint weakened so chip text reaches 4.5:1.
    statusWorkingBg: '#f4eed5',
    // Derived default #f6ebcc: tint weakened so chip text reaches 4.5:1.
    statusNeedsBg: '#f8efd5',
    // Derived default #efe9e0: tint weakened so chip text reaches 4.5:1.
    statusTurnBg: '#f4eee1',
    // Derived default #f2eedc: tint weakened so chip text reaches 4.5:1.
    statusIdleBg: '#f5efdd',
    // Derived default #fae2d1: tint weakened so chip text reaches 4.5:1.
    dangerSoft: '#fbead8'
  },
  terminal: {
    background: '#fdf6e3',
    // Published #657b83; ours #5e747c (same hue): terminal text must reach 4.5:1 on the terminal background.
    foreground: '#5e747c',
    cursor: '#586e75',
    selection: '#eee8d5',
    black: '#073642',
    red: '#dc322f',
    green: '#859900',
    yellow: '#b58900',
    blue: '#268bd2',
    magenta: '#d33682',
    cyan: '#2aa198',
    white: '#eee8d5',
    brightBlack: '#002b36',
    brightRed: '#cb4b16',
    brightGreen: '#586e75',
    brightYellow: '#657b83',
    brightBlue: '#839496',
    brightMagenta: '#6c71c4',
    brightCyan: '#93a1a1',
    brightWhite: '#fdf6e3'
  }
}

const solarizedDark: Theme = {
  format: 1,
  id: 'solarized-dark',
  name: 'Solarized Dark',
  type: 'dark',
  author: 'Ethan Schoonover',
  license: MIT,
  source: 'https://github.com/altercation/solarized',
  colors: {
    background: '#002b36',
    backdrop: '#00212b',
    surface: '#073642',
    // Our own: the lighter step of the panel; base1 muted text on the published tint (#0d4150) was 4.2:1.
    surfaceAlt: '#0a3945',
    border: '#586e75',
    text: '#eee8d5',
    textMuted: '#93a1a1',
    accent: '#268bd2',
    // Published #002b36; ours #002127 (same hue): label on the accent must reach 4.5:1.
    accentText: '#002127',
    // Published #dc322f; ours #dc706d (same hue): error text must reach 4.5:1 on the background and its tinted fill.
    danger: '#dc706d',
    // Published #b58900; ours #bb8d00 (same hue): warning text and marks must reach 4.5:1 on chips and 3:1 on surfaces.
    warning: '#bb8d00',
    // Published #859900; ours #8ba200 (same hue): success text and marks must reach 4.5:1 on chips and 3:1 on surfaces.
    success: '#8ba200',
    // Published #6c71c4; ours #888dd2 (same hue): info text and marks must reach 4.5:1 on chips and 3:1 on surfaces.
    info: '#888dd2',
    // Derived default #12414c (surface lifted by the light text); at base2 text the muted text fell to 4.4:1 on it, so it stays at base02.
    bgRaised: '#073642',
    // Derived default #133a2e: tint weakened so chip text reaches 4.5:1.
    statusWorkingBg: '#083233',
    // Derived default #19382e: tint weakened so chip text reaches 4.5:1.
    statusNeedsBg: '#0d3232',
    // Derived default #0f354a: tint weakened so chip text reaches 4.5:1.
    statusTurnBg: '#07303f',
    // Derived default #0e3641: tint weakened so chip text reaches 4.5:1.
    statusIdleBg: '#09333e',
    // Derived default #232c35: tint weakened so chip text reaches 4.5:1.
    dangerSoft: '#0d2d37'
  },
  terminal: {
    background: '#002b36',
    foreground: '#839496',
    cursor: '#93a1a1',
    selection: '#073642',
    black: '#073642',
    red: '#dc322f',
    green: '#859900',
    yellow: '#b58900',
    blue: '#268bd2',
    magenta: '#d33682',
    cyan: '#2aa198',
    white: '#eee8d5',
    brightBlack: '#002b36',
    brightRed: '#cb4b16',
    brightGreen: '#586e75',
    brightYellow: '#657b83',
    brightBlue: '#839496',
    brightMagenta: '#6c71c4',
    brightCyan: '#93a1a1',
    brightWhite: '#fdf6e3'
  }
}

const gruvboxDark: Theme = {
  format: 1,
  id: 'gruvbox-dark',
  name: 'Gruvbox Dark',
  type: 'dark',
  author: 'Pavel Pertsev (morhetz)',
  license: MIT,
  source: 'https://github.com/morhetz/gruvbox',
  colors: {
    background: '#282828',
    backdrop: '#1d2021',
    surface: '#32302f',
    surfaceAlt: '#3c3836',
    border: '#504945',
    text: '#ebdbb2',
    // Published #a89984; ours #afa08d (same hue): muted text must reach 4.5:1 on every surface and the backdrop.
    textMuted: '#afa08d',
    accent: '#fe8019',
    accentText: '#1d2021',
    // Published #fb4934; ours #fb614d (same hue): error text must reach 4.5:1 on the background and its tinted fill.
    danger: '#fb614d',
    warning: '#fabd2f',
    success: '#b8bb26',
    info: '#83a598',
    // Derived default #353a38: tint weakened so chip text reaches 4.5:1.
    statusTurnBg: '#323634',
    // Derived default #3a3835: tint weakened so chip text reaches 4.5:1.
    statusIdleBg: '#383634',
    // Derived default #4a2d2a: tint weakened so chip text reaches 4.5:1.
    dangerSoft: '#352b29'
  },
  terminal: {
    background: '#282828',
    foreground: '#ebdbb2',
    cursor: '#ebdbb2',
    selection: '#504945',
    black: '#282828',
    red: '#cc241d',
    green: '#98971a',
    yellow: '#d79921',
    blue: '#458588',
    magenta: '#b16286',
    cyan: '#689d6a',
    white: '#a89984',
    brightBlack: '#928374',
    brightRed: '#fb4934',
    brightGreen: '#b8bb26',
    brightYellow: '#fabd2f',
    brightBlue: '#83a598',
    brightMagenta: '#d3869b',
    brightCyan: '#8ec07c',
    brightWhite: '#ebdbb2'
  }
}

const catppuccinMocha: Theme = {
  format: 1,
  id: 'catppuccin-mocha',
  name: 'Catppuccin Mocha',
  type: 'dark',
  author: 'Catppuccin',
  license: MIT,
  source: 'https://github.com/catppuccin/catppuccin',
  colors: {
    background: '#1e1e2e',
    backdrop: '#11111b',
    surface: '#181825',
    surfaceAlt: '#313244',
    border: '#45475a',
    text: '#cdd6f4',
    textMuted: '#a6adc8',
    accent: '#cba6f7',
    accentText: '#1e1e2e',
    danger: '#f38ba8',
    warning: '#f9e2af',
    success: '#a6e3a1',
    info: '#89b4fa'
  },
  terminal: {
    background: '#1e1e2e',
    foreground: '#cdd6f4',
    cursor: '#f5e0dc',
    selection: '#585b70',
    black: '#45475a',
    red: '#f38ba8',
    green: '#a6e3a1',
    yellow: '#f9e2af',
    blue: '#89b4fa',
    magenta: '#f5c2e7',
    cyan: '#94e2d5',
    white: '#a6adc8',
    brightBlack: '#585b70',
    brightRed: '#f38ba8',
    brightGreen: '#a6e3a1',
    brightYellow: '#f9e2af',
    brightBlue: '#89b4fa',
    brightMagenta: '#f5c2e7',
    brightCyan: '#94e2d5',
    brightWhite: '#bac2de'
  }
}

const catppuccinLatte: Theme = {
  format: 1,
  id: 'catppuccin-latte',
  name: 'Catppuccin Latte',
  type: 'light',
  author: 'Catppuccin',
  license: MIT,
  source: 'https://github.com/catppuccin/catppuccin',
  colors: {
    background: '#eff1f5',
    // Our own layout shades, lighter than crust/mantle/surface0, so muted text can reach 4.5:1 and still sit clearly below text.
    backdrop: '#e6e9ef',
    surface: '#eaedf2',
    surfaceAlt: '#e2e5ec',
    border: '#bcc0cc',
    text: '#4c4f69',
    // Published subtext0 #6c6f85 is 4.4:1 on the background; ours is a darker step (same hue) that reaches 4.5:1 on every surface, and in the panel's shadow.
    textMuted: '#5c6080',
    accent: '#8839ef',
    accentText: '#eff1f5',
    // Published #d20f39; ours #c80f34 (same hue): error text must reach 4.5:1 on the background and its tinted fill.
    danger: '#c80f34',
    // Published #df8e1d; ours #89611d (same hue): warning text and marks must reach 4.5:1 on chips and 3:1 on surfaces.
    warning: '#89611d',
    // Published #40a02b; ours #2b761d (same hue): success text and marks must reach 4.5:1 on chips and 3:1 on surfaces.
    success: '#2b761d',
    // Published #1e66f5; ours #125af5 (same hue): info text and marks must reach 4.5:1 on chips and 3:1 on surfaces.
    info: '#125af5',
    // Derived default #dee9e1: tint weakened so chip text reaches 4.5:1.
    statusWorkingBg: '#e4ebe8',
    // Derived default #ede7df: tint weakened so chip text reaches 4.5:1.
    statusNeedsBg: '#eceae8',
    // Derived default #dae3f5: tint weakened so chip text reaches 4.5:1.
    statusTurnBg: '#e2e9f5',
    // Derived default #e2e4ea: tint weakened so chip text reaches 4.5:1.
    statusIdleBg: '#e4e6eb',
    // Derived default #ecdae2: tint weakened so chip text reaches 4.5:1.
    dangerSoft: '#ede1e8'
  },
  terminal: {
    background: '#eff1f5',
    foreground: '#4c4f69',
    cursor: '#dc8a78',
    selection: '#acb0be',
    black: '#5c5f77',
    red: '#d20f39',
    green: '#40a02b',
    yellow: '#df8e1d',
    blue: '#1e66f5',
    magenta: '#ea76cb',
    cyan: '#179299',
    white: '#acb0be',
    brightBlack: '#6c6f85',
    brightRed: '#d20f39',
    brightGreen: '#40a02b',
    brightYellow: '#df8e1d',
    brightBlue: '#1e66f5',
    brightMagenta: '#ea76cb',
    brightCyan: '#179299',
    brightWhite: '#bcc0cc'
  }
}

const tokyoNight: Theme = {
  format: 1,
  id: 'tokyo-night',
  name: 'Tokyo Night',
  type: 'dark',
  author: 'Enkia',
  license: MIT,
  source: 'https://github.com/tokyo-night/tokyo-night-vscode-theme',
  colors: {
    background: '#1a1b26',
    backdrop: '#13131a',
    surface: '#16161e',
    // Our own, darker than the published #292e42, so muted text can reach 4.5:1 and still sit clearly below text.
    surfaceAlt: '#1f2335',
    border: '#363b54',
    text: '#a9b1d6',
    // Published #787c99 is 4.2:1 on the background; ours is a lighter step (hue of the text) that reaches 4.5:1 on every surface.
    textMuted: '#7c88c1',
    accent: '#7aa2f7',
    accentText: '#16161e',
    danger: '#f7768e',
    warning: '#e0af68',
    success: '#9ece6a',
    info: '#bb9af7',
    // Derived default #272936: tint weakened so chip text reaches 4.5:1.
    statusIdleBg: '#20222e'
  },
  terminal: {
    background: '#16161e',
    // Published #787c99; ours #7a7e9b (same hue): terminal text must reach 4.5:1 on the terminal background.
    foreground: '#7a7e9b',
    cursor: '#c0caf5',
    selection: '#515c7e4d',
    black: '#363b54',
    red: '#f7768e',
    green: '#73daca',
    yellow: '#e0af68',
    blue: '#7aa2f7',
    magenta: '#bb9af7',
    cyan: '#7dcfff',
    white: '#787c99',
    brightBlack: '#363b54',
    brightRed: '#f7768e',
    brightGreen: '#73daca',
    brightYellow: '#e0af68',
    brightBlue: '#7aa2f7',
    brightMagenta: '#bb9af7',
    brightCyan: '#7dcfff',
    brightWhite: '#acb0d0'
  }
}

const githubLight: Theme = {
  format: 1,
  id: 'github-light',
  name: 'GitHub Light',
  type: 'light',
  author: 'GitHub',
  license: MIT,
  source: 'https://github.com/primer/github-vscode-theme',
  colors: {
    background: '#ffffff',
    backdrop: '#f6f8fa',
    surface: '#f6f8fa',
    surfaceAlt: '#e1e4e8',
    border: '#e1e4e8',
    text: '#24292e',
    // Published #6a737d; ours #5e6771 (same hue): muted text must reach 4.5:1 on every surface and the backdrop.
    textMuted: '#5e6771',
    accent: '#0366d6',
    accentText: '#ffffff',
    // Published #d73a49; ours #d72a39 (same hue): error text must reach 4.5:1 on the background and its tinted fill.
    danger: '#d72a39',
    // Published #b08800; ours #896e00 (same hue): warning text and marks must reach 4.5:1 on chips and 3:1 on surfaces.
    warning: '#896e00',
    // Published #22863a; ours #208238 (same hue): success text and marks must reach 4.5:1 on chips and 3:1 on surfaces.
    success: '#208238',
    info: '#6f42c1',
    // Derived default #e9f3eb: tint weakened so chip text reaches 4.5:1.
    statusWorkingBg: '#f2f8f3',
    // Derived default #f7f3e6: tint weakened so chip text reaches 4.5:1.
    statusNeedsBg: '#faf8f0',
    // Derived default #f0f1f2: tint weakened so chip text reaches 4.5:1.
    statusIdleBg: '#f4f5f6',
    // Derived default #fbebed: tint weakened so chip text reaches 4.5:1.
    dangerSoft: '#fdf3f4'
  },
  terminal: {
    background: '#ffffff',
    foreground: '#586069',
    cursor: '#005cc5',
    selection: '#0366d625',
    black: '#24292e',
    red: '#d73a49',
    green: '#28a745',
    yellow: '#dbab09',
    blue: '#0366d6',
    magenta: '#5a32a3',
    cyan: '#1b7c83',
    white: '#6a737d',
    brightBlack: '#959da5',
    brightRed: '#cb2431',
    brightGreen: '#22863a',
    brightYellow: '#b08800',
    brightBlue: '#005cc5',
    brightMagenta: '#5a32a3',
    brightCyan: '#3192aa',
    brightWhite: '#d1d5da'
  }
}

const githubDark: Theme = {
  format: 1,
  id: 'github-dark',
  name: 'GitHub Dark',
  type: 'dark',
  author: 'GitHub',
  license: MIT,
  source: 'https://github.com/primer/github-vscode-theme',
  colors: {
    background: '#24292e',
    backdrop: '#1b1f23',
    surface: '#1f2428',
    surfaceAlt: '#2f363d',
    border: '#444d56',
    text: '#e1e4e8',
    // Published #959da5; ours #969ea6 (same hue): muted text must reach 4.5:1 on every surface and the backdrop.
    textMuted: '#969ea6',
    accent: '#2188ff',
    accentText: '#1b1f23',
    danger: '#f97583',
    warning: '#ffd33d',
    success: '#34d058',
    info: '#b392f0',
    // Derived default #34393f: tint weakened so chip text reaches 4.5:1.
    statusIdleBg: '#2f353a',
    // Derived default #46353c: tint weakened so chip text reaches 4.5:1.
    dangerSoft: '#403339'
  },
  terminal: {
    background: '#24292e',
    foreground: '#d1d5da',
    cursor: '#79b8ff',
    selection: '#3392ff44',
    black: '#586069',
    red: '#ea4a5a',
    green: '#34d058',
    yellow: '#ffea7f',
    blue: '#2188ff',
    magenta: '#b392f0',
    cyan: '#39c5cf',
    white: '#d1d5da',
    brightBlack: '#959da5',
    brightRed: '#f97583',
    brightGreen: '#85e89d',
    brightYellow: '#ffea7f',
    brightBlue: '#79b8ff',
    brightMagenta: '#b392f0',
    brightCyan: '#56d4dd',
    brightWhite: '#fafbfc'
  }
}

const highContrastDark: Theme = {
  format: 1,
  id: 'high-contrast-dark',
  name: 'High Contrast Dark',
  type: 'dark',
  author: AUTHOR,
  license: MIT,
  source: AUTHOR,
  colors: {
    background: '#000000',
    backdrop: '#000000',
    surface: '#0a0a0a',
    surfaceAlt: '#1a1a1a',
    border: '#8c8c8c',
    text: '#ffffff',
    textMuted: '#c4c4c4',
    accent: '#00e5ff',
    accentText: '#000000',
    danger: '#ff6b6b',
    warning: '#ffb000',
    success: '#3ddc84',
    info: '#b9a4ff'
  },
  terminal: {
    background: '#000000',
    foreground: '#ffffff',
    cursor: '#ffffff',
    selection: '#3a3a3a',
    black: '#000000',
    red: '#ff6b6b',
    green: '#3ddc84',
    yellow: '#ffb000',
    blue: '#6cb6ff',
    magenta: '#b9a4ff',
    cyan: '#00e5ff',
    white: '#e6e6e6',
    brightBlack: '#8c8c8c',
    brightRed: '#ff9a9a',
    brightGreen: '#7dffb0',
    brightYellow: '#ffd466',
    brightBlue: '#a3d2ff',
    brightMagenta: '#d6c9ff',
    brightCyan: '#80f2ff',
    brightWhite: '#ffffff'
  }
}

const highContrastLight: Theme = {
  format: 1,
  id: 'high-contrast-light',
  name: 'High Contrast Light',
  type: 'light',
  author: AUTHOR,
  license: MIT,
  source: AUTHOR,
  colors: {
    background: '#ffffff',
    backdrop: '#ffffff',
    surface: '#f5f5f5',
    surfaceAlt: '#e6e6e6',
    border: '#595959',
    text: '#000000',
    textMuted: '#3d3d3d',
    accent: '#0033cc',
    accentText: '#ffffff',
    danger: '#b00020',
    warning: '#7a4100',
    success: '#005c2b',
    // Violet pushed toward purple so the blue accent reads as a different colour.
    info: '#7a2fb5'
  },
  terminal: {
    background: '#ffffff',
    foreground: '#000000',
    cursor: '#000000',
    selection: '#cfd8ff',
    black: '#000000',
    red: '#b00020',
    green: '#005c2b',
    yellow: '#7a4100',
    blue: '#0033cc',
    magenta: '#5b2bd0',
    cyan: '#00606b',
    white: '#595959',
    brightBlack: '#3d3d3d',
    brightRed: '#d0002a',
    brightGreen: '#007a39',
    brightYellow: '#995400',
    brightBlue: '#1a4de6',
    brightMagenta: '#7a4de6',
    brightCyan: '#007f8f',
    brightWhite: '#8c8c8c'
  }
}

/** Light, Dark and Thread first, then the named themes alphabetically by id. */
export const BUILTIN_THEMES: Theme[] = [
  light,
  dark,
  thread,
  catppuccinLatte,
  catppuccinMocha,
  dracula,
  githubDark,
  githubLight,
  gruvboxDark,
  highContrastDark,
  highContrastLight,
  nord,
  solarizedDark,
  solarizedLight,
  tokyoNight
]
